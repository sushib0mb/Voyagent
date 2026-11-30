import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { callModel, knownPlaces, modelClient, placeLine, prepareRegistry, runSearch, SEARCH_TOOLS, UsageTotals } from "./agent";
import { searchPlaces } from "./geo";
import { DEFAULT_LIMITS, PlanSession } from "./planSession";
import { addDays } from "./time";
import type { Draft, Intake, Place, Prior, Registry, StreamEvent } from "./types";

// the agent chooses what is worth doing, the scheduler arranges it, then the agent picks restaurants for the
// meal slots the scheduler left, using web search for quality, and real transit verifies the plan once.
// the planning tools themselves are in lib/planSession.ts, shared with agents connected over MCP

const MAX_SCHEDULES = DEFAULT_LIMITS.schedules;
const MAX_TURNS = 40;
// web searches per run. a fixed number keeps the tool list identical across trips, so the prompt cache that
// starts with it can be shared; search results are the largest thing the conversation carries
const WEB_SEARCHES = 6;
// notable sights looked up before the agent starts, so it needs fewer search turns
const NOTABLE_KEYWORDS = ["attraction", "museum"];
const NOTABLE_RADIUS_M = 6000;
const MAX_NOTABLE = 25;

const SYSTEM = `You are the planning agent inside a trip planner. You decide what is worth doing and where to eat; the app's scheduler decides days, order and times.

How to work:
1. Find sights with geocode (a named place) and search_places (a type of place near a known one). Every place you use must come from these tools' results or the known places in the request; refer to it by its id. Never invent places or ids. Searches do not depend on each other, so make several geocode and search_places calls in the same turn rather than one per turn.
2. Call schedule_trip with a shortlist of the hotel and the sights and activities, without restaurants. The scheduler groups nearby places into days, orders them, fits opening hours and the traveler's pace, and reports the days, what it dropped, problems, free time and the meal slots: when and where each lunch and dinner falls, with restaurants near that spot that are open then. It uses estimated travel times, so it is quick and free; call it up to ${MAX_SCHEDULES} times.
3. Improve the shortlist from the report (add sights where a day has free time or ends early, replace dropped places, fix impossible pins) and schedule again if needed.
4. Choose a restaurant for every meal slot with choose_meals, all slots in one call where you can. Quality matters: use web_search to find well-reviewed places near the slots, one search per area rather than per meal (at most ${WEB_SEARCHES} searches), for example "best lunch near Museum of Fine Arts Boston". The pick must be near its slot: take one of the listed candidates, or geocode a well-reviewed place you found by name and use its id. choose_meals rejects places too far from the slot or closed at that time; pick again for those. Vary cuisines across the trip, keep the budget in mind, and say in the note why the place is worth it.
5. Call finalize_trip, which checks the plan against real transit timetables, re-arranges it with the real travel times if needed and makes small automatic fixes. Then reply with 2-3 plain sentences for the traveler describing the final plan, including anything dropped or that the data could not confirm.

Shortlist rules:
- Offer enough for the pace plus a few spares: relaxed 2-3, normal 3-5, packed 5-7 sights per full day. Priority "must" for the traveler's must-sees and the destination's highlights, "nice" for the rest; the scheduler drops nice ones first.
- A restaurant goes in the shortlist only when it is a destination worth a trip by itself; mark it with meal and priority "must". Every other meal is chosen in step 4.
- duration_min is a realistic visit length. cost_per_person and local_costs are your estimates in the trip currency; 0 for free places.
- Pin only real intent: day for a date the traveler asked for or a place only worth visiting then, time for things like a late opening, sunset or a morning market, start_after only for a fixed start the traveler must make, such as a booked tour. together and apart record traveler requests to keep places on one day or on different days. Do not pin to arrange the days yourself; the scheduler does that.
- Mix the traveler's interests with the destination's best-known sights; do not repeat one kind of place all trip.
- Write everything in English. When a place's name is in another script, set name_en to its common English name or a romanization, for example "Ueno Seiyoken".
- ARR and DEP are the airports; the app adds airport transfers. Never put airports in the shortlist.
- If no hotel is given, pick a well-connected central place from your results as the base.`;

const groups = { type: "array", items: { type: "array", items: { type: "string" } } };

// built once: the same bytes on every request and every trip, so the cached prefix is reused
const TOOLS: Anthropic.Beta.BetaToolUnion[] = [
    ...SEARCH_TOOLS(),
    // reviews and best-of lists for restaurant quality, which the map data does not have
    { type: "web_search_20260209", name: "web_search", max_uses: WEB_SEARCHES },
    {
        name: "schedule_trip",
        description:
            "Arrange a shortlist of sights into days with estimated times. Returns each day, what was dropped and why, problems, free time, and the meal slots with nearby open restaurants. Quick and free; call again with an improved shortlist.",
        input_schema: {
            type: "object",
            properties: {
                hotel_place_id: { type: "string" },
                local_costs: {
                    type: "object",
                    properties: {
                        transit_fare: { type: "number", description: "one ride, one person" },
                        taxi_base: { type: "number" },
                        taxi_per_km: { type: "number" },
                        fuel_per_km: { type: "number" },
                        parking_per_stop: { type: "number" },
                    },
                    required: ["transit_fare", "taxi_base", "taxi_per_km", "fuel_per_km", "parking_per_stop"],
                },
                items: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: {
                            place_id: { type: "string" },
                            priority: { type: "string", enum: ["must", "nice"] },
                            duration_min: { type: "number" },
                            cost_per_person: { type: "number" },
                            meal: { type: "string", enum: ["lunch", "dinner"], description: "only for a destination restaurant worth a trip by itself" },
                            name_en: { type: "string", description: "English name or romanization when the place name is in another script" },
                            note: { type: "string", description: "short note in English" },
                            day: { type: "string", description: "optional YYYY-MM-DD pin, only for real intent" },
                            time: { type: "string", enum: ["morning", "afternoon", "evening"], description: "optional part-of-day pin" },
                            start_after: { type: "string", description: "optional fixed start HH:MM the traveler must make, e.g. a booked tour" },
                        },
                        required: ["place_id", "priority", "duration_min", "cost_per_person"],
                    },
                },
                together: { ...groups, description: "groups of place ids the traveler wants on the same day" },
                apart: { ...groups, description: "groups of place ids the traveler wants on different days" },
                summary: { type: "string", description: "one line on the plan's idea" },
            },
            required: ["hotel_place_id", "local_costs", "items", "summary"],
        },
        eager_input_streaming: true,
    },
    {
        name: "choose_meals",
        description:
            "Pick a restaurant for meal slots from the latest schedule, by slot name such as '2027-01-15 lunch'. Each pick must be near its slot and open then; rejected picks come back with the reason. Returns the updated schedule.",
        input_schema: {
            type: "object",
            properties: {
                choices: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: {
                            slot: { type: "string", description: "slot name from the schedule report" },
                            place_id: { type: "string", description: "a listed candidate, or a place you found with geocode or search_places" },
                            cost_per_person: { type: "number" },
                            name_en: { type: "string" },
                            note: { type: "string", description: "why it is worth it, e.g. what reviews praise" },
                        },
                        required: ["slot", "place_id", "cost_per_person"],
                    },
                },
            },
            required: ["choices"],
        },
        eager_input_streaming: true,
    },
    {
        name: "finalize_trip",
        description: "Check the latest schedule against real transit timetables, re-arrange it with real travel times and make small automatic fixes if needed, and return the final plan with any remaining problems.",
        input_schema: { type: "object", properties: {} },
    },
];

// well-known sights around the destination from the map data (places with a wikipedia or wikidata link),
// so the agent can shortlist the obvious highlights without spending turns finding them
async function notableNearby(center: Place, registry: Registry, log: (m: string) => void): Promise<Place[]> {
    log("looking up notable sights nearby");
    const found = new Map<string, Place>();
    for (const keyword of NOTABLE_KEYWORDS) {
        const hits = await searchPlaces(center, keyword, NOTABLE_RADIUS_M).catch(() => []);
        for (const p of hits) if (p.notable && !found.has(p.id)) found.set(p.id, p);
    }
    const list = [...found.values()].slice(0, MAX_NOTABLE);
    for (const p of list) registry[p.id] ??= p;
    return list;
}

// the previous plan in a form the agent can rebuild a shortlist from
function describePrior(draft: Draft, registry: Registry) {
    return draft.days
        .map((d) => `${d.date}: ${d.stops.map((s) => `${s.place_id} ${s.name_en ?? registry[s.place_id]?.name ?? ""}${s.meal ? ` (${s.meal})` : ""} ${s.duration_min} min`).join("; ")}`)
        .join("\n");
}

export async function runPlanner(intake: Intake, emit: (e: StreamEvent) => void, prior?: Prior, signal?: AbortSignal, userKey?: string) {
    const log = (msg: string) => emit({ type: "log", msg });
    const client = modelClient(userKey);
    const registry: Registry = prior ? { ...prior.registry } : await prepareRegistry(intake, log);
    const lastDate = addDays(intake.startDate, intake.nights);
    const usage = new UsageTotals();
    const session = new PlanSession(intake, registry, { log, signal, previous: prior?.draft });

    let userText = `Trip request (dates ${intake.startDate} to ${lastDate}, ${intake.nights} nights):\n${JSON.stringify(intake, null, 2)}\n\nKnown places (id | name | kind | area | lat,lon | hours):\n${knownPlaces(registry, prior?.draft)}`;
    if (prior) {
        userText += `\n\nCurrent plan:\n${describePrior(prior.draft, registry)}\n\nThe traveler asks for this change: ${prior.instruction}\nBuild a shortlist from the current plan's sights and keep them unless the request changes them; the scheduler keeps places on their current days where it can. Keep the current restaurants with choose_meals unless the request is about food or a meal slot moved.`;
    } else {
        const center = Object.values(registry)[0];
        const notable = center ? await notableNearby(center, registry, log) : [];
        if (notable.length) userText += `\n\nNotable sights near ${intake.destination} from the map data; use their ids directly, no need to search for them again:\n${notable.map(placeLine).join("\n")}`;
        userText += "\n\nPlan the trip.";
    }
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: userText }];

    let reply = "";

    try {
        for (let turn = 0; turn < MAX_TURNS; turn++) {
            const message = await callModel(client, SYSTEM, TOOLS, messages, signal);
            usage.add(message.usage);
            const u = message.usage;
            const searches = u.server_tool_use?.web_search_requests ?? 0;
            log(`tokens: ${u.input_tokens} in, ${u.cache_read_input_tokens ?? 0} cached, ${u.cache_creation_input_tokens ?? 0} cache write, ${u.output_tokens} out${searches ? `, ${searches} web searches` : ""}`);
            if (message.stop_reason === "refusal") throw new Error("the model declined this request");
            messages.push({ role: "assistant", content: message.content });
            for (const b of message.content) {
                if (b.type === "server_tool_use" && b.name === "web_search") log(`web search "${(b.input as { query?: string }).query ?? ""}"`);
                if (b.type !== "text" || !b.text.trim()) continue;
                log(`agent: ${b.text.trim()}`);
                reply = b.text.trim();
            }
            // a long web search turn pauses; sending the conversation back as it is lets it resume
            if (message.stop_reason === "pause_turn") continue;
            const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
            if (calls.length === 0 || message.stop_reason === "end_turn") break;
            if (message.stop_reason === "max_tokens") throw new Error("the model's output was cut off");

            const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
            for (const call of calls) {
                let out: { text: string; error: boolean };
                try {
                    const searched = await runSearch(call, registry, log);
                    if (searched) out = searched;
                    else if (call.name === "schedule_trip") out = await session.scheduleTrip(call.input);
                    else if (call.name === "choose_meals") out = await session.chooseMeals(call.input);
                    else if (call.name === "finalize_trip") {
                        out = await session.finalizeTrip();
                        if (!out.error) out = { text: `${out.text}\n\nNow reply with 2-3 sentences for the traveler about this final plan.`, error: false };
                    } else out = { text: `unknown tool ${call.name}`, error: true };
                } catch (e) {
                    // a cancelled run stops here instead of telling the model about it
                    if (signal?.aborted) throw e;
                    const msg = e instanceof z.ZodError ? `invalid input: ${e.message}` : e instanceof Error ? e.message : String(e);
                    log(`${call.name} failed: ${msg}`);
                    out = { text: msg, error: true };
                }
                results.push({ type: "tool_result", tool_use_id: call.id, content: out.text, is_error: out.error });
            }
            messages.push({ role: "user", content: results });
        }
    } finally {
        log(usage.summary());
    }

    // the agent may stop without finalizing, the last schedule is still checked before it is shown
    const final = await session.result();
    if (!final) throw new Error("the agent never scheduled a plan");
    for (const a of final.adjustments) log(a);
    const summary = (session.finalizes > 0 && reply) || session.list?.summary || "";
    emit({ type: "result", draft: { ...final.draft, summary }, evaluation: final.evaluation, registry });
}
