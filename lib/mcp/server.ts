import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { placeLine, prepareRegistry } from "../agent";
import { ApiError } from "../auth";
import { evaluatePlan } from "../checker";
import { geocode, searchPlaces } from "../geo";
import { checkLimiter } from "../limits";
import { ItemSchema, MealsSchema, notableNearby, PlanSession, ShortlistSchema, type SessionSnapshot } from "../planSession";
import type { Store, Trip, TripInput } from "../store";
import { addDays, minToHhmm } from "../time";
import type { Draft, DraftStop, Evaluation, Intake, Registry } from "../types";

// Voyagent's MCP server: the user's own agent (Claude Desktop, Claude Code, Codex, ...) plans and edits the
// user's trips with the same tools the built-in planner uses. the agent decides and pays for its own model;
// this code arranges, checks against real data and saves. one server is built per request, for one user

// an outside agent may take more rounds than the built-in one: its model calls are not on this server's bill
const AGENT_LIMITS = { schedules: 10, mealRounds: 10, finalizes: 3 };

export const INSTRUCTIONS = `Voyagent plans trips that work in the real world. You pick the places; Voyagent arranges them into days, checks every leg against real transit timetables, opening hours, flights and the budget, repairs what it can, and saves the trip on the user's Voyagent website, where they see your changes live.

To plan a new trip: create_trip, then find_place / search_places for sights, schedule_trip with a shortlist (repeat to improve it), choose_meals for the meal slots it reports, and finalize_trip to run the real check and save. To change a saved trip: get_trip, then remove_stop, move_to_day, add_stop (each re-checks and saves), or plan again from schedule_trip. Use place ids from the tools' results only; never invent places. The prompt "plan_trip" has the full workflow.`;

const WORKFLOW = `How to plan with Voyagent's tools:
1. create_trip with the traveler's request. It returns the trip id, the known places (hotel, airports) and notable sights near the destination.
2. Find sights with find_place (a named place) and search_places (a type of place near a known one). Every place must come from these results; refer to it by its id.
3. schedule_trip with a shortlist of the hotel and the sights and activities, without restaurants. Voyagent groups nearby places into days, orders them, fits opening hours and the pace, and reports the days, what it dropped, problems, free time and the meal slots with nearby open restaurants. It is quick and uses estimated travel times; improve the shortlist from the report and schedule again if needed.
4. choose_meals for every meal slot, all in one call where you can. If you can search the web, look for well-reviewed places near the slots; a place you find by name must be looked up with find_place first. Picks too far from the slot or closed then are rejected; pick again for those.
5. finalize_trip: checks against real transit timetables (this takes one to three minutes), re-arranges with real travel times if needed, and saves the trip. Then tell the traveler the plan in a few sentences, including anything dropped or unconfirmed.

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

const tripId = z.string().describe("the trip's id, from list_trips or create_trip");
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
        return `${what}; checked and saved as version ${saved.version}.\n\n${describePlan(draft, evaluation, registry)}\n\n${describeIssues(evaluation)}`;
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
                if (!trips.length) return reply("no saved trips yet; create one with create_trip");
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
        "create_trip",
        {
            title: "Create a trip",
            description:
                "Start a new trip from the traveler's request. Looks up the destination, hotel and airports, lists notable sights nearby, and saves an empty trip to plan with the other tools. Times are local HH:MM.",
            inputSchema: {
                destination: z.string().min(1).max(200),
                start_date: date,
                nights: z.number().int().min(0).max(30),
                hotel: z.string().max(300).optional().describe("hotel name or address; if none, pick a central base later"),
                arrival_airport: z.string().max(200).optional().describe("airport name or code"),
                arrival_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
                departure_airport: z.string().max(200).optional(),
                departure_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
                adults: z.number().int().min(1).max(20).default(2),
                kids: z.number().int().min(0).max(20).default(0),
                budget: z.number().min(0).describe("total for the trip, excluding flights and hotel"),
                currency: z.string().min(3).max(3).default("USD"),
                get_around: z.enum(["transit", "car", "mix"]).default("transit"),
                max_walk_min: z.number().min(0).max(120).default(15),
                car_daily_rate: z.number().min(0).default(0),
                pace: z.enum(["relaxed", "normal", "packed"]).default("normal"),
                interests: z.string().max(2000).default(""),
                title: z.string().min(1).max(200).optional(),
            },
        },
        run(async (a: {
            destination: string; start_date: string; nights: number; hotel?: string; arrival_airport?: string; arrival_time?: string;
            departure_airport?: string; departure_time?: string; adults: number; kids: number; budget: number; currency: string;
            get_around: Intake["getAround"]; max_walk_min: number; car_daily_rate: number; pace: Intake["pace"]; interests: string; title?: string;
        }, signal) => {
            const intake: Intake = {
                destination: a.destination,
                startDate: a.start_date,
                nights: a.nights,
                arrivalAirport: a.arrival_airport ?? "",
                arrivalTime: a.arrival_airport ? (a.arrival_time ?? "12:00") : "",
                departureAirport: a.departure_airport ?? "",
                departureTime: a.departure_airport ? (a.departure_time ?? "18:00") : "",
                hotel: a.hotel ?? "",
                adults: a.adults,
                kids: a.kids,
                budget: a.budget,
                currency: a.currency.toUpperCase(),
                getAround: a.get_around,
                maxWalkMin: a.max_walk_min,
                carDailyRate: a.car_daily_rate,
                pace: a.pace,
                interests: a.interests,
            };
            const { registry, notable } = await slow(async () => {
                const registry = await prepareRegistry(intake, () => {});
                signal.throwIfAborted();
                const center = Object.values(registry)[0];
                return { registry, notable: center ? await notableNearby(center, registry, () => {}) : [] };
            });
            const saved = await store().create(userId, asInput({ title: a.title, intake, ...emptyPlan(intake), registry }));
            const known = Object.values(registry).filter((p) => !notable.includes(p));
            return [
                `created trip ${saved.id}`,
                `known places (id | name | kind | area | lat,lon | hours):\n${known.map(placeLine).join("\n")}`,
                notable.length ? `notable sights nearby; use their ids directly:\n${notable.map(placeLine).join("\n")}` : "no notable sights found nearby; use search_places",
                "next: find sights with find_place and search_places, then schedule_trip",
            ].join("\n\n");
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
                "Arrange a shortlist of the hotel and sights into days with estimated travel times. Returns each day, what was dropped and why, problems, free time, and the meal slots with nearby open restaurants. Quick; call again with an improved shortlist. Nothing is saved to the plan until finalize_trip.",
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
            return `saved as version ${saved.version}; the traveler sees it on the website now.\n\n${out.text}\n\nstop indexes for editing:\n${describePlan(draft, final.evaluation, registry)}`;
        }),
    );

    // ---- editing a saved plan ----

    server.registerTool(
        "remove_stop",
        {
            title: "Remove a stop",
            description: "Remove one stop from a day of the saved plan, then re-check the trip with real transit and save it.",
            inputSchema: { trip_id: tripId, day: date, index: stopIndex },
            annotations: { destructiveHint: true },
        },
        run(async ({ trip_id, day, index }: { trip_id: string; day: string; index: number }, signal) => {
            const { trip, registry } = await load(trip_id);
            const stop = stopAt(trip.draft, day, index);
            const draft: Draft = { ...trip.draft, days: trip.draft.days.map((d) => (d.date === day ? { ...d, stops: d.stops.filter((_, i) => i !== index) } : d)) };
            return saveEdit(trip, registry, draft, signal, `removed ${stop.name_en ?? registry[stop.place_id]?.name ?? stop.place_id} from ${day}`);
        }),
    );

    server.registerTool(
        "move_to_day",
        {
            title: "Move a stop to another day",
            description: "Move one stop of the saved plan to another day, at a position in that day (default: the end), then re-check and save. Times follow from the order; a fixed start_after is kept.",
            inputSchema: { trip_id: tripId, day: date, index: stopIndex, to_day: date, position: z.number().int().min(0).optional().describe("index in the new day; default the end") },
        },
        run(async ({ trip_id, day, index, to_day, position }: { trip_id: string; day: string; index: number; to_day: string; position?: number }, signal) => {
            const { trip, registry } = await load(trip_id);
            const stop = stopAt(trip.draft, day, index);
            if (!trip.draft.days.some((d) => d.date === to_day)) throw new ApiError(400, `the trip has no day ${to_day}`);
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
            return saveEdit(trip, registry, draft, signal, `moved ${stop.name_en ?? registry[stop.place_id]?.name ?? stop.place_id} from ${day} to ${to_day}`);
        }),
    );

    server.registerTool(
        "add_stop",
        {
            title: "Add a stop",
            description: "Add a place (an id from find_place or search_places) to a day of the saved plan, then re-check and save.",
            inputSchema: {
                trip_id: tripId,
                day: date,
                place_id: z.string(),
                duration_min: z.number().min(5).max(600),
                cost_per_person: z.number().min(0),
                position: z.number().int().min(0).optional().describe("index in the day; default the end"),
                meal: z.enum(["lunch", "dinner"]).optional(),
                start_after: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("a fixed start HH:MM the traveler must make, e.g. a booked tour"),
                name_en: z.string().max(200).optional(),
                note: z.string().max(500).optional(),
            },
        },
        run(async (a: { trip_id: string; day: string; place_id: string; duration_min: number; cost_per_person: number; position?: number; meal?: "lunch" | "dinner"; start_after?: string; name_en?: string; note?: string }, signal) => {
            const { trip, registry } = await load(a.trip_id);
            const place = registry[a.place_id];
            if (!place) throw new ApiError(400, `unknown place id ${a.place_id}; find it with find_place or search_places first`);
            if (!trip.draft.days.some((d) => d.date === a.day)) throw new ApiError(400, `the trip has no day ${a.day}`);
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

    // ---- the workflow as a prompt ----

    server.registerPrompt(
        "plan_trip",
        {
            title: "Plan a trip with Voyagent",
            description: "The workflow for planning a trip with Voyagent's tools, followed by the traveler's request.",
            argsSchema: { request: z.string().describe("the trip: where, when, who, budget, interests") },
        },
        ({ request }) => ({ messages: [{ role: "user", content: { type: "text", text: `${WORKFLOW}\n\nThe traveler's request:\n${request}` } }] }),
    );

    return server;
}
