import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { placeLine, prepareRegistry } from "../agent";
import { ApiError } from "../auth";
import { planChanges } from "../changes";
import { evaluatePlan } from "../checker";
import { geocode, searchPlaces } from "../geo";
import { hotelOptions } from "../hotelSearch";
import { answerShape, elicitSchema, fromFields, fromForm, missingQuestions, QUESTIONS, questionLine, toIntake } from "../intakeQuestions";
import { bookingLink, hotelChosen, hotelMinutes, withHotel } from "../hotels";
import { checkLimiter } from "../limits";
import { fitBudget, leaveOut, spending } from "../money";
import { ItemSchema, MealsSchema, PlanSession, ShortlistSchema, type SessionSnapshot } from "../planSession";
import type { Store, Trip, TripInput } from "../store";
import { addDays, minToHhmm } from "../time";
import { buildTrip } from "../trip";
import { shortlistFromDraft } from "../scheduler";
import type { DaySetting, Draft, DraftStop, Evaluation, Intake, Registry, ShortlistItem, TripState } from "../types";

// Voyagent's MCP server: the user's own agent (Claude Desktop, Claude Code, Codex, ...) plans and edits the
// user's trips with the same tools the built-in planner uses. the agent decides and pays for its own model;
// this code arranges, checks against real data and saves. one server is built per request, for one user

// an outside agent may take more rounds than the built-in one: its model calls are not on this server's bill
const AGENT_LIMITS = { schedules: 10, mealRounds: 10, finalizes: 3 };

export const INSTRUCTIONS = `Voyagent plans trips that work in the real world. You pick the places; Voyagent arranges them into days, checks every leg against real transit timetables, opening hours, flights and the budget, repairs what it can, and saves the trip on the user's Voyagent website, where they see your changes live.

To start a trip, call start_trip with what the traveler already told you; it asks the rest of the website's questions (by a form when your client supports elicitation, otherwise it returns them for you to ask) and refuses to start until they are answered. Never guess an answer. Then find_place / search_places for sights, schedule_trip with a shortlist (repeat to improve it), choose_meals for the meal slots it reports, and finalize_trip to run the real check and save.

To change a saved trip: get_trip, then remove_stop, move_to_day, add_stop, set_day (late start, early end, pace of one day), budget_options and fit_budget, hotel_options and choose_hotel. Each one re-arranges the days with real transit, with no AI on Voyagent's side, saves, and reports what moved and any problems. Use place ids from the tools' results only; never invent places. The prompt "plan_trip" has the full workflow.`;

const WORKFLOW = `How to plan with Voyagent's tools:
1. start_trip with every answer the traveler already gave. Voyagent needs the same answers as its website form: destination, first day and nights, flights (airports and times, or none), the hotel or whether they want help choosing one, adults and kids, budget and currency, how they get around and the longest walk (and the car's daily rate with a car), the pace and their interests. Missing answers are asked by a form when your client supports it; otherwise start_trip lists the questions with their choices and suggestions: ask the traveler all of them in one message, then call start_trip again with everything. Never fill in an answer the traveler did not give; a suggestion is only a suggestion. Once started it returns the trip id and the known places (hotel, airports).
2. Find every sight yourself: start from the destination's essentials you know (its most famous museums, landmarks, parks, markets and neighbourhoods) plus the traveler's interests, and look each up with find_place; use search_places for a type of place near a known one. Every place must come from these results; refer to it by its id.
3. schedule_trip with a shortlist of the hotel and the sights and activities, without restaurants. Voyagent groups nearby places into days, orders them, fits opening hours and the pace, and reports the days, what it dropped, problems, free time and the meal slots with nearby open restaurants. It then checks the days against real transit timetables (this can take a minute or two), re-arranges them once with real travel times if something fails, and lists what the real check still found. Improve the shortlist from the report and schedule again if needed.
4. choose_meals for every meal slot, all in one call where you can. If you can search the web, look for well-reviewed places near the slots; a place you find by name must be looked up with find_place first. Picks too far from the slot or closed then are rejected; pick again for those.
5. finalize_trip: checks again with the restaurants in it (this takes one to three minutes), re-arranges with real travel times if needed, and saves the trip. Then tell the traveler the plan in a few sentences, including anything dropped or unconfirmed.
6. If the traveler has no hotel and wanted help choosing, call hotel_options, show the three hotels with their average transit time (the price is not checked: give the booking link), and choose_hotel with their pick.

Changing a saved trip afterwards costs Voyagent no AI: remove_stop, move_to_day, add_stop, set_day, fit_budget and choose_hotel each re-arrange the days with real transit and save. Read the "changes" they return and tell the traveler what moved.

Shortlist rules:
- Offer enough for the pace plus a few spares: relaxed 2-3, normal 3-5, packed 5-7 sights per full day. Priority "must" for the traveler's must-sees and the destination's highlights, "nice" for the rest; the scheduler drops nice ones first.
- A restaurant goes in the shortlist only when it is a destination worth a trip by itself; mark it with meal and priority "must". Every other meal is chosen in step 4.
- duration_min is a realistic visit length. cost_per_person and local_costs are estimates in the trip currency; 0 for free places.
- Pin only real intent: day for a date the traveler asked for, time for things like a late opening or sunset, start_after only for a fixed start such as a booked tour. together and apart record traveler requests. Do not pin to arrange the days yourself.
- ARR and DEP are the airports; Voyagent adds airport transfers. Never put airports in the shortlist.
- Write in English; set name_en when a place's name is in another script.`;

// ---- what is kept on the trip between calls ---------------------------------------------------------------

// places found while planning, not yet part of the saved plan, and the planning session so far
interface Work {
    places: Registry;
    session: SessionSnapshot | null;
}

function readWork(raw: unknown): Work {
    const w = (raw ?? {}) as Partial<Work>;
    return { places: w.places && typeof w.places === "object" ? w.places : {}, session: w.session ?? null };
}

const hasPlan = (trip: Trip) => trip.draft.days.length > 0;

function emptyPlan(intake: Intake): { draft: Draft; evaluation: Evaluation } {
    return {
        draft: { hotel_place_id: "", local_costs: { transit_fare: 0, taxi_base: 0, taxi_per_km: 0, fuel_per_km: 0, parking_per_stop: 0 }, days: [], summary: "" },
        evaluation: { days: [], issues: [], totals: { activities: 0, transport: 0, car: 0, total: 0, budget: intake.budget }, timezone: "", transitCalls: 0 },
    };
}

// ---- text for the agent -----------------------------------------------------------------------------------

function describeRequest(intake: Intake) {
    const travelers = `${intake.adults} adult${intake.adults === 1 ? "" : "s"}${intake.kids ? `, ${intake.kids} kid${intake.kids === 1 ? "" : "s"}` : ""}`;
    const lines = [
        `${intake.destination}, ${intake.startDate} to ${addDays(intake.startDate, intake.nights)} (${intake.nights} nights), ${travelers}`,
        `budget ${intake.budget} ${intake.currency}, getting around by ${intake.getAround}, max walk ${intake.maxWalkMin} min, pace ${intake.pace}`,
    ];
    if (intake.hotel) lines.push(`hotel: ${intake.hotel}`);
    else lines.push(`hotel: none chosen yet${intake.hotelHelp ? "; the traveler wants help choosing (hotel_options, then choose_hotel)" : ""}`);
    if (intake.arrivalAirport) lines.push(`arrives ${intake.arrivalAirport} ${intake.arrivalTime}`);
    if (intake.departureAirport) lines.push(`departs ${intake.departureAirport} ${intake.departureTime}`);
    if (intake.interests) lines.push(`interests: ${intake.interests}`);
    return lines.join("\n");
}

function describeIssues(ev: Evaluation) {
    const errors = ev.issues.filter((i) => i.level === "error");
    const warnings = ev.issues.filter((i) => i.level === "warning");
    return [
        `errors: ${errors.length}`,
        ...errors.map((e) => `  [${e.code}]${e.day ? ` ${e.day}` : ""} ${e.message}`),
        `warnings: ${warnings.length}`,
        ...warnings.map((w) => `  [${w.code}]${w.day ? ` ${w.day}` : ""} ${w.message}`),
    ].join("\n");
}

// the plan as checked: each stop with its index in the day (what the edit tools take), times and place id
function describePlan(draft: Draft, ev: Evaluation, registry: Registry) {
    const lines: string[] = [];
    for (const day of draft.days) {
        const timed = ev.days.find((d) => d.date === day.date);
        lines.push(`${day.date}${day.reason ? ` (${day.reason})` : ""}:`);
        if (!day.stops.length) lines.push("  no stops");
        day.stops.forEach((s, index) => {
            const t = timed?.stops.find((x) => x.index === index);
            const when = t ? `${minToHhmm(t.startMin)}-${minToHhmm(t.endMin)}` : "--:--";
            const name = s.name_en ?? registry[s.place_id]?.name ?? s.place_id;
            lines.push(`  [${index}] ${when} ${name}${s.meal ? ` (${s.meal})` : ""} | ${s.place_id}${t?.hours === "closed" ? " | CLOSED then" : ""}`);
        });
    }
    const t = ev.totals;
    lines.push(`total ${Math.round(t.total)} of budget ${t.budget} (activities ${Math.round(t.activities)}, transport ${Math.round(t.transport)}, car ${Math.round(t.car)})`);
    return lines.join("\n");
}

function describeTrip(trip: Trip, work: Work) {
    const lines = [`trip ${trip.id}: ${trip.title} (version ${trip.version}, saved ${trip.updatedAt})`, describeRequest(trip.intake)];
    if (hasPlan(trip)) {
        lines.push("", `plan: ${trip.draft.summary}`, describePlan(trip.draft, trip.evaluation, trip.registry), "", describeIssues(trip.evaluation));
    } else lines.push("", "no plan saved yet");
    const s = work.session;
    if (s?.list) {
        lines.push("", `planning in progress, not saved: a shortlist of ${s.list.items.length} places, scheduled ${s.schedules} times, ${s.meals.length} meals chosen. finalize_trip checks and saves it.`);
    }
    return lines.join("\n");
}

// a form's answers checked one by one against start_trip's own schema: a bad one stays open and is asked again
function valid(answers: Partial<Intake>): Partial<Intake> {
    const out: Record<string, unknown> = {};
    for (const q of QUESTIONS) {
        const v = answers[q.key];
        if (v !== undefined && answerShape[q.field].safeParse(v).success) out[q.key] = v;
    }
    return out as Partial<Intake>;
}

// ---- the server -------------------------------------------------------------------------------------------

// a plan in the app's own types as the store's input, whose json schemas only check the top level
const asInput = (plan: { title?: string; intake: Intake; draft: Draft; evaluation: Evaluation; registry: Registry }) => plan as unknown as TripInput;

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };
const reply = (text: string, isError = false): Text => ({ content: [{ type: "text", text }], ...(isError ? { isError } : {}) });

function failure(e: unknown): Text {
    if (e instanceof z.ZodError) return reply(`invalid input: ${e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`, true);
    if (e instanceof ApiError) return reply(e.message, true);
    // anything unexpected is logged here; the agent gets the message, which never carries secrets
    console.error("mcp tool:", e);
    return reply(e instanceof Error ? e.message : String(e), true);
}

const tripId = z.string().describe("the trip's id, from list_trips or start_trip");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD");
const stopIndex = z.number().int().min(0).describe("the stop's [index] in its day, from get_trip");

export function createMcpServer(userId: string, store: () => Store): McpServer {
    const server = new McpServer({ name: "voyagent", version: "1.0.0" }, { instructions: INSTRUCTIONS });

    const run =
        <A>(fn: (args: A, signal: AbortSignal) => Promise<string>) =>
        async (args: A, extra: { signal: AbortSignal }): Promise<Text> => {
            try {
                return reply(await fn(args, extra.signal));
            } catch (e) {
                return failure(e);
            }
        };

    // slow work against the map and transit apis holds one of the user's check slots, like the website's checks
    async function slow<T>(fn: () => Promise<T>): Promise<T> {
        const slot = checkLimiter.acquire(userId);
        if (!slot.ok) throw new ApiError(429, `${slot.reason}; try again in ${slot.retryAfterS} s`);
        try {
            return await fn();
        } finally {
            slot.release();
        }
    }

    async function load(id: string) {
        const trip = await store().get(userId, id);
        const work = readWork(await store().getWork(userId, id));
        return { trip, work, registry: { ...trip.registry, ...work.places } as Registry };
    }

    // places in the registry that the saved trip does not have yet
    const added = (registry: Registry, trip: Trip): Registry => Object.fromEntries(Object.entries(registry).filter(([id]) => !trip.registry[id]));

    // re-checks an edited plan and saves it over the version just loaded
    async function saveEdit(trip: Trip, registry: Registry, draft: Draft, signal: AbortSignal, what: string) {
        // a stop moved by hand no longer matches the state the plan was built from; a later rebuild starts from the days
        draft = { ...draft, state: undefined };
        const evaluation = await slow(() => evaluatePlan(trip.intake, draft, registry, { signal }));
        const saved = await store().update(userId, trip.id, trip.version, asInput({ title: trip.title, intake: trip.intake, draft, evaluation, registry }));
        return summary(trip, draft, evaluation, registry, saved.version, what);
    }

    // the free rebuild, the same path as the website's edits (/api/revise): the days are arranged again from the
    // edited state with real transit, open meals get a nearby restaurant, no model is called. saved over the
    // version just loaded, so a change made elsewhere in the meantime gets a 409 instead of being overwritten
    async function rebuild(trip: Trip, registry: Registry, state: TripState, signal: AbortSignal, what: string, intake: Intake = trip.intake) {
        const built = await slow(() => buildTrip(intake, state, registry, { previous: trip.draft, fillMeals: true, signal }));
        const saved = await store().update(userId, trip.id, trip.version, asInput({ title: trip.title, intake, draft: built.draft, evaluation: built.evaluation, registry }));
        return summary(trip, built.draft, built.evaluation, registry, saved.version, what, built.adjustments);
    }

    // what an agent reads after a change: what moved, what the app fixed by itself, the plan and the check's problems
    function summary(trip: Trip, draft: Draft, evaluation: Evaluation, registry: Registry, version: number, what: string, adjustments: string[] = []) {
        const moved = planChanges(trip.draft, draft, registry);
        const errors = evaluation.issues.filter((i) => i.level === "error").length;
        return [
            `${what}; checked with real transit and saved as version ${version} (the traveler's open page updates by itself).`,
            `changes:\n${moved.length ? moved.map((m) => `  ${m}`).join("\n") : "  no stop moved"}`,
            ...(adjustments.length ? [`fixed by the app:\n${adjustments.map((a) => `  ${a}`).join("\n")}`] : []),
            errors ? `the check still finds ${errors} error${errors === 1 ? "" : "s"}; see below` : "the check finds no errors",
            describePlan(draft, evaluation, registry),
            describeIssues(evaluation),
        ].join("\n\n");
    }

    // a stop of the saved plan, by day and index
    function stopAt(draft: Draft, day: string, index: number): DraftStop {
        const d = draft.days.find((x) => x.date === day);
        if (!d) throw new ApiError(400, `the trip has no day ${day}; days are ${draft.days.map((x) => x.date).join(", ")}`);
        const stop = d.stops[index];
        if (!stop) throw new ApiError(400, `${day} has no stop [${index}]; it has ${d.stops.length} stops, see get_trip`);
        return stop;
    }

    // ---- trips ----

    server.registerTool(
        "list_trips",
        { title: "List trips", description: "The user's saved trips, newest first: id, title, dates and version.", annotations: { readOnlyHint: true } },
        async () => {
            try {
                const trips = await store().list(userId);
                if (!trips.length) return reply("no saved trips yet; start one with start_trip");
                return reply(trips.map((t) => `${t.id} | ${t.title} | ${t.startDate}, ${t.nights} nights | version ${t.version}`).join("\n"));
            } catch (e) {
                return failure(e);
            }
        },
    );

    server.registerTool(
        "get_trip",
        {
            title: "Get a trip",
            description: "One trip: the traveler's request, each day's stops with [index], times and place ids, problems found by the last check, totals against the budget, and any planning in progress.",
            inputSchema: { trip_id: tripId },
            annotations: { readOnlyHint: true },
        },
        run(async ({ trip_id }: { trip_id: string }) => {
            const { trip, work } = await load(trip_id);
            return describeTrip(trip, work);
        }),
    );

    // ---- planning ----

    server.registerTool(
        "start_trip",
        {
            title: "Start a trip",
            description:
                "Start a new trip once the traveler has answered the same questions as Voyagent's website form. Pass every answer you have, by field; leave out what the traveler has not said. If your client supports elicitation, Voyagent asks the missing ones in a form. Otherwise nothing is created: the reply lists the open questions with their choices and suggestions, for you to ask the traveler, then call start_trip again with all the answers. Once complete, it looks up the destination, hotel and airports and saves an empty trip to plan. Times are local HH:MM; an empty string is a real answer where the question says so (no flight, no hotel yet).",
            inputSchema: { ...answerShape, title: z.string().min(1).max(200).optional().describe("a name for the trip; default the destination") },
        },
        run(async (args: Record<string, unknown> & { title?: string }, signal) => {
            let answers = fromFields(args);
            // a client with elicitation asks its user directly: up to three rounds, since an answer can open a
            // question (a flight's time, a car's rate, help with the hotel)
            if (missingQuestions(answers).length && server.server.getClientCapabilities()?.elicitation) {
                for (let round = 0; round < 3 && missingQuestions(answers).length; round++) {
                    const form = elicitSchema(missingQuestions(answers), answers);
                    const r = await server.server.elicitInput({ message: round ? "A few more questions for your trip:" : "Voyagent needs a few answers to plan your trip:", requestedSchema: form }, { signal });
                    if (r.action !== "accept" || !r.content) break;
                    answers = { ...answers, ...valid(fromForm(r.content, form)) };
                }
            }
            const open = missingQuestions(answers);
            const intake = toIntake(answers);
            if (open.length || !intake) {
                return [
                    `not started yet: ${open.length} question${open.length === 1 ? "" : "s"} still open. Ask the traveler all of these in one message (offer the suggestions, do not answer for them), then call start_trip again with every answer, including the ones given before:`,
                    ...open.map(questionLine),
                    QUESTIONS.some((q) => q.when && answers[q.key] === undefined) ? "some answers open another question (a flight's landing time, a rental car's daily rate, help choosing a hotel); start_trip asks for those next time if they apply." : "",
                ]
                    .filter(Boolean)
                    .join("\n");
            }
            const registry = await slow(() => prepareRegistry(intake, () => {}));
            signal.throwIfAborted();
            const saved = await store().create(userId, asInput({ title: args.title, intake, ...emptyPlan(intake), registry }));
            const known = Object.values(registry);
            return [
                `created trip ${saved.id}`,
                describeRequest(intake),
                `known places (id | name | kind | area | lat,lon | hours):\n${known.map(placeLine).join("\n")}`,
                intake.hotel ? "" : "no hotel: pick a well-connected central place from your results as hotel_place_id for now" + (intake.hotelHelp ? "; after finalize_trip, offer hotel_options." : "."),
                "next: find sights with find_place and search_places, then schedule_trip",
            ]
                .filter(Boolean)
                .join("\n\n");
        }),
    );

    server.registerTool(
        "find_place",
        {
            title: "Find a place by name",
            description: "Look up a named place (a sight, restaurant, hotel or address) near the trip's destination. Returns real places with ids for the other tools.",
            inputSchema: { trip_id: tripId, query: z.string().min(1).max(200) },
            annotations: { readOnlyHint: false, openWorldHint: true },
        },
        run(async ({ trip_id, query }: { trip_id: string; query: string }) => {
            const { trip, work, registry } = await load(trip_id);
            const hits = await slow(() => geocode(query, Object.values(trip.registry)[0]));
            for (const h of hits) registry[h.id] = h;
            await store().saveWork(userId, trip_id, { ...work, places: added(registry, trip) });
            return hits.length ? `id | name | kind | area | lat,lon | hours\n${hits.map(placeLine).join("\n")}` : "no results";
        }),
    );

    server.registerTool(
        "search_places",
        {
            title: "Search places by type",
            description: "List real places matching one keyword around a known place, nearest first, with opening hours when known. Use plain type words like museum, temple, park, market, viewpoint, restaurant, cafe, ramen.",
            inputSchema: {
                trip_id: tripId,
                near_place_id: z.string().describe("id of a place from an earlier result"),
                keyword: z.string().min(2).max(60),
                radius_m: z.number().min(200).max(25000).describe("search radius in meters"),
            },
            annotations: { readOnlyHint: false, openWorldHint: true },
        },
        run(async ({ trip_id, near_place_id, keyword, radius_m }: { trip_id: string; near_place_id: string; keyword: string; radius_m: number }) => {
            const { trip, work, registry } = await load(trip_id);
            const near = registry[near_place_id];
            if (!near) throw new ApiError(400, `unknown place id ${near_place_id}`);
            const hits = await slow(() => searchPlaces(near, keyword, radius_m));
            for (const h of hits) registry[h.id] = h;
            await store().saveWork(userId, trip_id, { ...work, places: added(registry, trip) });
            return hits.length ? `id | name | kind | area | lat,lon | hours\n${hits.map(placeLine).join("\n")}` : "no results; try another word, or find_place by name";
        }),
    );

    // a planning step on the trip's session, saved back as work in progress
    async function step(trip_id: string, signal: AbortSignal, fn: (s: PlanSession) => Promise<{ text: string; error: boolean }>) {
        const { trip, work, registry } = await load(trip_id);
        const session = PlanSession.restore(trip.intake, registry, work.session, { signal, limits: AGENT_LIMITS, previous: hasPlan(trip) ? trip.draft : undefined, state: hasPlan(trip) ? trip.draft.state : undefined });
        const out = await slow(() => fn(session));
        await store().saveWork(userId, trip_id, { places: added(registry, trip), session: session.snapshot() });
        if (out.error) throw new ApiError(400, out.text);
        return out.text;
    }

    server.registerTool(
        "schedule_trip",
        {
            title: "Schedule a shortlist",
            description:
                "Arrange a shortlist of the hotel and sights into days, then check them against real transit timetables and re-arrange once with real travel times if something fails (a minute or two). Returns each day, what was dropped and why, problems, the real check, free time, and the meal slots with nearby open restaurants. Call again with an improved shortlist. Nothing is saved to the plan until finalize_trip.",
            inputSchema: ShortlistSchema.extend({ trip_id: tripId, items: z.array(ItemSchema).min(1) }).shape,
        },
        run(async ({ trip_id, ...list }: z.infer<typeof ShortlistSchema> & { trip_id: string }, signal) => step(trip_id, signal, (s) => s.scheduleTrip(list))),
    );

    server.registerTool(
        "choose_meals",
        {
            title: "Choose restaurants",
            description: "Pick a restaurant for meal slots of the latest schedule, by slot name such as '2027-01-15 lunch'. Each pick must be near its slot and open then; rejected picks come back with the reason.",
            inputSchema: MealsSchema.extend({ trip_id: tripId }).shape,
        },
        run(async ({ trip_id, ...meals }: z.infer<typeof MealsSchema> & { trip_id: string }, signal) => step(trip_id, signal, (s) => s.chooseMeals(meals))),
    );

    server.registerTool(
        "finalize_trip",
        {
            title: "Check and save the plan",
            description:
                "Check the latest schedule against real transit timetables, re-arrange it with the real travel times and make small fixes if needed, and save it as the trip's plan (replacing any earlier plan). Takes one to three minutes.",
            inputSchema: { trip_id: tripId, summary: z.string().max(1000).optional().describe("2-3 sentences for the traveler about the plan") },
        },
        run(async ({ trip_id, summary }: { trip_id: string; summary?: string }, signal) => {
            const { trip, work, registry } = await load(trip_id);
            const session = PlanSession.restore(trip.intake, registry, work.session, { signal, limits: AGENT_LIMITS, previous: hasPlan(trip) ? trip.draft : undefined, state: hasPlan(trip) ? trip.draft.state : undefined });
            // an empty meal slot stays a placeholder stop at the sight, which the real check then flags
            const open = session.scheduled?.slots.filter((s) => !s.chosen) ?? [];
            if (open.length) throw new ApiError(400, `${open.length} meal slots have no restaurant yet (${open.map((s) => s.key).join(", ")}); pick them with choose_meals first`);
            const out = await slow(() => session.finalizeTrip());
            if (out.error || !session.final) throw new ApiError(400, out.text);
            const final = session.final;
            const draft = { ...final.draft, summary: summary?.trim() || session.list?.summary || "" };
            // the check takes minutes: save over whatever version is current now, the agent's plan replaces it
            const latest = await store().get(userId, trip_id);
            const saved = await store().update(userId, trip_id, latest.version, asInput({ title: latest.title, intake: latest.intake, draft, evaluation: final.evaluation, registry }));
            await store().saveWork(userId, trip_id, null);
            const stay = !hotelChosen(latest.intake) && latest.intake.hotelHelp ? "\n\nthe traveler wants help choosing where to stay: call hotel_options, show them the three options, then choose_hotel with their pick." : "";
            return `saved as version ${saved.version}; the traveler sees it on the website now.\n\n${out.text}\n\nstop indexes for editing:\n${describePlan(draft, final.evaluation, registry)}${stay}`;
        }),
    );

    // ---- editing a saved plan ----
    // a plan built from a state (every plan Voyagent made since scheduler v2) is edited by changing the state and
    // arranging the days again, as the website does; one an agent edited stop by stop before has no state, and
    // is patched in place and checked

    function savedPlan(trip: Trip) {
        if (!hasPlan(trip)) throw new ApiError(400, "this trip has no saved plan yet; plan it with schedule_trip and finalize_trip");
        return trip.draft;
    }

    const nameOf = (stop: DraftStop, registry: Registry) => stop.name_en ?? registry[stop.place_id]?.name ?? stop.place_id;

    server.registerTool(
        "remove_stop",
        {
            title: "Remove a stop",
            description:
                "Remove one stop from the saved plan. A sight leaves the trip and the days are arranged again (the others keep their days where they can); a restaurant is replaced by another one nearby. Re-checked with real transit and saved; returns what moved.",
            inputSchema: { trip_id: tripId, day: date, index: stopIndex },
            annotations: { destructiveHint: true },
        },
        run(async ({ trip_id, day, index }: { trip_id: string; day: string; index: number }, signal) => {
            const { trip, registry } = await load(trip_id);
            const stop = stopAt(savedPlan(trip), day, index);
            const state = trip.draft.state;
            if (!state) {
                const draft: Draft = { ...trip.draft, days: trip.draft.days.map((d) => (d.date === day ? { ...d, stops: d.stops.filter((_, i) => i !== index) } : d)) };
                return saveEdit(trip, registry, draft, signal, `removed ${nameOf(stop, registry)} from ${day}`);
            }
            const { list, meals, rejected = [] } = state;
            const next: TripState = stop.meal
                ? { ...state, meals: meals.filter((m) => !(m.date === day && m.kind === stop.meal)), rejected: [...rejected, stop.place_id] }
                : { ...state, list: { ...list, items: list.items.filter((i) => i.meal || i.place_id !== stop.place_id) } };
            return rebuild(trip, registry, next, signal, stop.meal ? `replaced ${nameOf(stop, registry)} (${stop.meal} on ${day})` : `removed ${nameOf(stop, registry)}`);
        }),
    );

    server.registerTool(
        "move_to_day",
        {
            title: "Move a stop to another day",
            description:
                "Move one sight of the saved plan to another day. The days are arranged again with the sight pinned to that day (the scheduler picks its time and order; position only applies to a plan edited stop by stop). Restaurants follow their sights: to change one, use remove_stop. Re-checked and saved; returns what moved.",
            inputSchema: { trip_id: tripId, day: date, index: stopIndex, to_day: date, position: z.number().int().min(0).optional().describe("index in the new day, only for a plan without a state; default the end") },
        },
        run(async ({ trip_id, day, index, to_day, position }: { trip_id: string; day: string; index: number; to_day: string; position?: number }, signal) => {
            const { trip, registry } = await load(trip_id);
            const stop = stopAt(savedPlan(trip), day, index);
            if (!trip.draft.days.some((d) => d.date === to_day)) throw new ApiError(400, `the trip has no day ${to_day}`);
            const state = trip.draft.state;
            if (!state) {
                const days = trip.draft.days.map((d) => (d.date === day ? { ...d, stops: d.stops.filter((_, i) => i !== index) } : d));
                const draft: Draft = {
                    ...trip.draft,
                    days: days.map((d) => {
                        if (d.date !== to_day) return d;
                        const stops = [...d.stops];
                        stops.splice(Math.min(position ?? stops.length, stops.length), 0, stop);
                        return { ...d, stops };
                    }),
                };
                return saveEdit(trip, registry, draft, signal, `moved ${nameOf(stop, registry)} from ${day} to ${to_day}`);
            }
            if (stop.meal) throw new ApiError(400, `${nameOf(stop, registry)} is a restaurant; restaurants follow the sights around them. Move a sight, or remove_stop it to get another restaurant nearby`);
            const pin = (i: ShortlistItem): ShortlistItem => ({ ...i, day: to_day, not_days: i.not_days?.filter((d) => d !== to_day) });
            const known = state.list.items.some((i) => !i.meal && i.place_id === stop.place_id);
            const items = known
                ? state.list.items.map((i) => (!i.meal && i.place_id === stop.place_id ? pin(i) : i))
                : [...state.list.items, pin({ place_id: stop.place_id, priority: "must", duration_min: stop.duration_min, cost_per_person: stop.cost_per_person, name_en: stop.name_en, note: stop.note })];
            return rebuild(trip, registry, { ...state, list: { ...state.list, items } }, signal, `pinned ${nameOf(stop, registry)} to ${to_day}`);
        }),
    );

    server.registerTool(
        "add_stop",
        {
            title: "Add a stop",
            description:
                "Add a place (an id from find_place or search_places) to the saved plan on a day. The days are arranged again with it pinned to that day; a place already in the trip just moves there. Re-checked and saved; returns what moved.",
            inputSchema: {
                trip_id: tripId,
                day: date,
                place_id: z.string(),
                duration_min: z.number().min(5).max(600),
                cost_per_person: z.number().min(0),
                position: z.number().int().min(0).optional().describe("index in the day, only for a plan without a state; default the end"),
                meal: z.enum(["lunch", "dinner"]).optional().describe("only for a restaurant worth a trip by itself"),
                start_after: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("a fixed start HH:MM the traveler must make, e.g. a booked tour"),
                name_en: z.string().max(200).optional(),
                note: z.string().max(500).optional(),
            },
        },
        run(async (a: { trip_id: string; day: string; place_id: string; duration_min: number; cost_per_person: number; position?: number; meal?: "lunch" | "dinner"; start_after?: string; name_en?: string; note?: string }, signal) => {
            const { trip, registry } = await load(a.trip_id);
            savedPlan(trip);
            const place = registry[a.place_id];
            if (!place) throw new ApiError(400, `unknown place id ${a.place_id}; find it with find_place or search_places first`);
            if (!trip.draft.days.some((d) => d.date === a.day)) throw new ApiError(400, `the trip has no day ${a.day}`);
            const state = trip.draft.state;
            if (!state) {
                const stop: DraftStop = { place_id: a.place_id, duration_min: a.duration_min, cost_per_person: a.cost_per_person, meal: a.meal, name_en: a.name_en, note: a.note, ...(a.start_after ? { start_after: a.start_after, start_kind: "fixed" as const } : {}) };
                const draft: Draft = {
                    ...trip.draft,
                    days: trip.draft.days.map((d) => {
                        if (d.date !== a.day) return d;
                        const stops = [...d.stops];
                        stops.splice(Math.min(a.position ?? stops.length, stops.length), 0, stop);
                        return { ...d, stops };
                    }),
                };
                return saveEdit(trip, registry, draft, signal, `added ${a.name_en ?? place.name} to ${a.day}`);
            }
            const item: ShortlistItem = { place_id: a.place_id, priority: "must", duration_min: a.duration_min, cost_per_person: a.cost_per_person, meal: a.meal, name_en: a.name_en, note: a.note, day: a.day, start_after: a.start_after };
            const same = (i: ShortlistItem) => i.place_id === a.place_id && !!i.meal === !!a.meal;
            const items = [...state.list.items.filter((i) => !same(i)), item];
            return rebuild(trip, registry, { ...state, list: { ...state.list, items } }, signal, `added ${a.name_en ?? place.name} on ${a.day}`);
        }),
    );

    // the state to change for a whole-trip edit: the plan's own, or one made from its days (restaurants are then
    // picked again nearby)
    function stateFor(trip: Trip, registry: Registry): { state: TripState; note: string } {
        if (trip.draft.state) return { state: trip.draft.state, note: "" };
        return { state: { list: shortlistFromDraft(trip.draft, registry), meals: [] }, note: " (this plan had been edited stop by stop, so its restaurants were picked again nearby)" };
    }

    server.registerTool(
        "set_day",
        {
            title: "Change one day",
            description:
                "Change how one day runs: a late start (start), an early end (end: back at the hotel by then, no dinner out if that is before dinner time), or its own pace. Leave a field out to keep it; clear removes the day's own settings. The days are arranged again with real transit and saved; returns what moved.",
            inputSchema: {
                trip_id: tripId,
                day: date,
                start: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("earliest start HH:MM"),
                end: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("back at the hotel by HH:MM"),
                pace: z.enum(["relaxed", "normal", "packed"]).optional(),
                clear: z.boolean().optional().describe("go back to the trip's own pace and hours for this day"),
            },
        },
        run(async (a: { trip_id: string; day: string; start?: string; end?: string; pace?: DaySetting["pace"]; clear?: boolean }, signal) => {
            const { trip, registry } = await load(a.trip_id);
            savedPlan(trip);
            if (!trip.draft.days.some((d) => d.date === a.day)) throw new ApiError(400, `the trip has no day ${a.day}; days are ${trip.draft.days.map((d) => d.date).join(", ")}`);
            if (!a.clear && !a.start && !a.end && !a.pace) throw new ApiError(400, "nothing to change: give start, end, pace or clear");
            if (a.start && a.end && a.start >= a.end) throw new ApiError(400, "the day must start before it ends");
            const { state, note } = stateFor(trip, registry);
            const others = (state.list.days ?? []).filter((d) => d.date !== a.day);
            const was = state.list.days?.find((d) => d.date === a.day);
            const setting: DaySetting = a.clear ? { date: a.day } : { ...was, date: a.day, ...(a.start ? { start: a.start } : {}), ...(a.end ? { end: a.end } : {}), ...(a.pace ? { pace: a.pace } : {}) };
            const days = Object.keys(setting).length > 1 ? [...others, setting] : others;
            const what = a.clear ? `${a.day} back to the trip's own pace and hours` : `${a.day}: ${[setting.start && `starts ${setting.start}`, setting.end && `ends ${setting.end}`, setting.pace && `${setting.pace} pace`].filter(Boolean).join(", ")}`;
            return rebuild(trip, registry, { ...state, list: { ...state.list, days } }, signal, what + note);
        }),
    );

    // ---- staying within the budget ----

    async function budgetFit(trip: Trip, registry: Registry) {
        const expenses = await store().listExpenses(userId, trip.id);
        const money = spending(trip.intake, trip.evaluation, expenses);
        return { money, fit: fitBudget(trip.draft, trip.evaluation, registry, money) };
    }

    server.registerTool(
        "budget_options",
        {
            title: "What to leave out for the budget",
            description:
                "Whether the trip is heading over its budget (what was spent so far plus the plan for the rest; the budget covers sights, tickets and local transport, not meals, hotel or flights), and if so, the paid sights still ahead that could be left out: optional ones suggested costliest first, must-sees listed for the traveler to decide. Changes nothing; fit_budget applies a choice.",
            inputSchema: { trip_id: tripId },
            annotations: { readOnlyHint: true },
        },
        run(async ({ trip_id }: { trip_id: string }) => {
            const { trip, registry } = await load(trip_id);
            savedPlan(trip);
            const { money, fit } = await budgetFit(trip, registry);
            const c = money.currency;
            const head = `budget ${money.budget} ${c}; spent so far ${money.spentBudget.toFixed(2)} ${c}; projected ${money.projected.toFixed(2)} ${c}`;
            if (!fit) return `${head}\n${money.over > 0 ? "over budget, but there is nothing left to leave out (the trip is over, or no paid sights remain)" : "within the budget: nothing to leave out"}`;
            const picked = new Set(fit.suggested);
            return [
                `${head}; over by ${money.over.toFixed(2)} ${c}`,
                `paid sights from ${fit.from} on (place_id | name | day | cost | must-see | suggested):`,
                ...fit.options.map((o) => `  ${o.placeId} | ${o.name} | ${o.date} | ${o.cost.toFixed(2)} ${c} | ${o.must ? "must-see" : "optional"} | ${picked.has(o.placeId) ? "suggested" : ""}`),
                `leaving out the suggested ones saves ${fit.saves.toFixed(2)} ${c}${fit.short > 0 ? `, still ${fit.short.toFixed(2)} ${c} over: only the traveler can drop a must-see` : " and fits the budget"}.`,
                "ask the traveler, then fit_budget with their choice.",
            ].join("\n");
        }),
    );

    server.registerTool(
        "fit_budget",
        {
            title: "Leave sights out to fit the budget",
            description:
                "Leave the chosen paid sights out of the rest of the trip (ids from budget_options; default the suggested ones) and arrange the remaining days again with real transit. Days already lived and restaurants stay. Saved; returns what moved and the new total.",
            inputSchema: { trip_id: tripId, place_ids: z.array(z.string()).min(1).optional().describe("sights to leave out; default budget_options' suggestion") },
            annotations: { destructiveHint: true },
        },
        run(async ({ trip_id, place_ids }: { trip_id: string; place_ids?: string[] }, signal) => {
            const { trip, registry } = await load(trip_id);
            savedPlan(trip);
            const { fit } = await budgetFit(trip, registry);
            if (!fit) throw new ApiError(400, "the trip is not heading over its budget, or nothing is left to leave out; see budget_options");
            const ids = place_ids ?? fit.suggested;
            const unknown = ids.filter((id) => !fit.options.some((o) => o.placeId === id));
            if (unknown.length) throw new ApiError(400, `not a paid sight still ahead: ${unknown.join(", ")}; see budget_options`);
            if (!ids.length) throw new ApiError(400, "nothing suggested: every paid sight left is a must-see; pass place_ids the traveler chose");
            const names = ids.map((id) => fit.options.find((o) => o.placeId === id)!.name).join(", ");
            const out = leaveOut(trip.draft, trip.evaluation, fit.from, ids);
            if ("state" in out) return rebuild(trip, registry, out.state, signal, `left out ${names} to fit the budget`);
            return saveEdit(trip, registry, out.draft, signal, `left out ${names} to fit the budget`);
        }),
    );

    server.registerTool(
        "check_trip",
        {
            title: "Check a trip",
            description: "Re-check the saved plan against real transit timetables, opening hours, flights and the budget, without changing it. Takes up to a minute.",
            inputSchema: { trip_id: tripId },
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        run(async ({ trip_id }: { trip_id: string }, signal) => {
            const { trip, registry } = await load(trip_id);
            if (!hasPlan(trip)) throw new ApiError(400, "this trip has no saved plan yet; plan it with schedule_trip and finalize_trip");
            const evaluation = await slow(() => evaluatePlan(trip.intake, trip.draft, registry, { signal }));
            return `${describePlan(trip.draft, evaluation, registry)}\n\n${describeIssues(evaluation)}`;
        }),
    );

    // ---- where to stay ----

    server.registerTool(
        "hotel_options",
        {
            title: "Suggest hotels",
            description:
                "Three hotels near the saved plan's sights, from the map data, each with its average transit minutes to the trip's sights (real Transitous timetables for a weekday morning), plus the current base for comparison. Prices are not in the map data: give the traveler the booking link and say the price is not checked. Then choose_hotel with the traveler's pick. Takes up to a minute.",
            inputSchema: { trip_id: tripId },
            annotations: { readOnlyHint: false, openWorldHint: true },
        },
        run(async ({ trip_id }: { trip_id: string }, signal) => {
            const { trip, work, registry } = await load(trip_id);
            if (!hasPlan(trip)) throw new ApiError(400, "this trip has no saved plan yet; plan it first, the hotels are measured against its sights");
            const found = await slow(() => hotelOptions(trip.intake, trip.draft, registry, { signal }));
            for (const o of found.options) registry[o.place.id] = o.place;
            await store().saveWork(userId, trip_id, { ...work, places: added(registry, trip) });
            const unit = found.mode === "drive" ? "by car (estimate)" : "by transit";
            const lines = [
                hotelChosen(trip.intake) ? `the traveler already named a hotel: ${trip.intake.hotel}. choose_hotel replaces it.` : "no hotel chosen yet.",
                found.base ? `current base: ${found.base.place.name}, ${hotelMinutes(found.base)} on average ${unit} to ${found.stops} sights` : "",
                found.options.length
                    ? "options (id | name | area | average to the sights | booking search, price not checked):"
                    : "no hotels found in the map data near the sights; find one by name with find_place and pass its id to choose_hotel",
                ...found.options.map((o, i) => `${i + 1}. ${o.place.id} | ${o.place.name} | ${o.place.area ?? ""} | ${hotelMinutes(o)} ${unit} | ${bookingLink(o.place, trip.intake)}`),
                found.options.some((o) => o.estimated) ? "a ~ means part of the average is an estimate where transit had no answer." : "",
            ];
            return lines.filter(Boolean).join("\n");
        }),
    );

    server.registerTool(
        "choose_hotel",
        {
            title: "Choose where to stay",
            description:
                "Make a place the trip's hotel (an id from hotel_options, find_place or search_places). The days are arranged around it again with real transit (no AI) and saved. Returns what moved and any problems the check found.",
            inputSchema: { trip_id: tripId, place_id: z.string().describe("the hotel's id") },
        },
        run(async ({ trip_id, place_id }: { trip_id: string; place_id: string }, signal) => {
            const { trip, registry } = await load(trip_id);
            if (!hasPlan(trip)) throw new ApiError(400, "this trip has no saved plan yet; plan it first, or give the hotel to start_trip");
            const place = registry[place_id];
            if (!place) throw new ApiError(400, `unknown place id ${place_id}; use an id from hotel_options or find_place`);
            const next = withHotel({ intake: trip.intake, draft: trip.draft, registry }, place);
            if (next.state) return rebuild(trip, next.registry, next.state, signal, `the trip now stays at ${place.name}`, next.intake);
            // a plan an agent edited stop by stop has no state: keep its days, swap the base and check them again
            const evaluation = await slow(() => evaluatePlan(next.intake, next.draft, next.registry, { signal }));
            const saved = await store().update(userId, trip.id, trip.version, asInput({ title: trip.title, intake: next.intake, draft: next.draft, evaluation, registry: next.registry }));
            return summary(trip, next.draft, evaluation, next.registry, saved.version, `the trip now stays at ${place.name}`);
        }),
    );

    // ---- the workflow as a prompt ----

    server.registerPrompt(
        "plan_trip",
        {
            title: "Plan a trip with Voyagent",
            description: "The workflow for planning a trip with Voyagent's tools: first the website's questions (start_trip), then the plan. Followed by what the traveler said so far.",
            argsSchema: { request: z.string().optional().describe("what the traveler said so far, if anything: where, when, who, budget, interests") },
        },
        ({ request }) => ({
            messages: [
                {
                    role: "user",
                    content: {
                        type: "text",
                        text: `${WORKFLOW}\n\nThe questions start_trip needs answered:\n${QUESTIONS.map(questionLine).join("\n")}\n\nWhat the traveler said so far:\n${request?.trim() || "nothing yet: start by asking them the questions above in one message"}`,
                    },
                },
            ],
        }),
    );

    return server;
}
