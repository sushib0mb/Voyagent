import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { callModel, knownPlaces, MEALS_MODEL, modelClient, prepareRegistry, runSearch, SEARCH_TOOLS, UsageTotals } from "./agent";
import { chooseRestaurants } from "./mealAgent";
import { DEFAULT_LIMITS, describeState, PlanSession, type ToolOut } from "./planSession";
import { withAsk } from "./profile";
import { cityLegs, isMultiCity } from "./cities";
import { addDays } from "./time";
import type { Draft, Intake, Prior, Registry, StreamEvent } from "./types";

// the agent chooses what is worth doing, the scheduler arranges it, then the agent picks restaurants for the
// meal slots the scheduler left, using web search for quality, and real transit verifies the plan once.
// the planning tools themselves are in lib/planSession.ts, shared with agents connected over MCP

const MAX_SCHEDULES = DEFAULT_LIMITS.schedules;
// a plan takes about 8-10 turns: two or three of searches, the schedule rounds, meals, the final check and the
// reply. the tool limits stop it well before this; it only ends a run that keeps searching
const MAX_TURNS = 24;
// web searches per run. a fixed number keeps the tool list identical across trips, so the prompt cache that
// starts with it can be shared; search results are the largest thing the conversation carries (each one is
// written to the cache and read again on every later turn, plus a fee per search), so a few areas' worth
export const WEB_SEARCHES = 4;

const PROMPT = `You are the planning agent inside a trip planner. You decide what is worth doing and where to eat; the app's scheduler decides days, order and times.

How to work:
1. Find every sight yourself; the app gives you only the hotel and the airports. Start from the destination's essentials you know (its most famous museums, landmarks, parks, markets and neighbourhoods) plus the traveler's interests, and look each one up by name with geocode; use search_places for a type of place near a known one. Every place you use must come from these tools' results or the known places in the request; refer to it by its id. Never invent places or ids. Searches do not depend on each other, so make several geocode and search_places calls in the same turn rather than one per turn.
2. Call schedule_trip with a shortlist of the hotel and the sights and activities, without restaurants. The scheduler groups nearby places into days, orders them, fits opening hours and the traveler's pace, fills idle time with your spare sights nearest the day's other stops, and reports the days, what it dropped, problems, free time still left with sights nearby that are open then, and the meal slots: when and where each lunch and dinner falls, with restaurants near that spot that are open then. Once the shortlist is big enough for the trip, it also checks the days against real transit timetables and opening hours, re-arranges them once with the real travel times if something fails, and lists what the real check still found; the meal slots it reports are then where real transit puts them. Call it up to ${MAX_SCHEDULES} times.
3. Improve the shortlist from the report (add sights near the free time, replace dropped places, fix impossible pins and what the real check found). Make those changes with edit_trip, sending only what changes (add, remove, update); call schedule_trip again only to start the shortlist over. While the report says the shortlist is too short and free time is left, choose_meals and finalize_trip are refused; leave time free only when the traveler asked for it.
4. Choose a restaurant for every meal slot with choose_meals, all slots in one call where you can. Quality matters: use web_search to find well-reviewed places near the slots, one search per area rather than per meal (at most ${WEB_SEARCHES} searches), for example "best lunch near Museum of Fine Arts Boston". The pick must be near its slot: take one of the listed candidates, or geocode a well-reviewed place you found by name and use its id. choose_meals rejects places too far from the slot or closed at that time; pick again for those. Vary cuisines across the trip, keep prices reasonable for the traveler (meals count toward the budget, which is the whole trip), and say in the note why the place is worth it.
5. Call finalize_trip, which checks the plan again with the restaurants in it, re-arranges it with the real travel times if needed and makes small automatic fixes. Then reply with 2-3 plain sentences for the traveler describing the final plan, including anything dropped or that the data could not confirm.

Shortlist rules:
- Offer more than fits: visit lengths plus about 20 minutes of travel each should add up to about 1.2 times the sightseeing time the days have, roughly relaxed 3-4, normal 4-6, packed 6-8 sights per full day; the report says when it is short. Priority "must" for the traveler's must-sees and the destination's highlights, "nice" for the rest; nice ones are the spares the scheduler fills free time with or leaves out.
- A restaurant goes in the shortlist only when it is a destination worth a trip by itself; mark it with meal and priority "must". Every other meal is chosen in step 4.
- duration_min is a realistic visit length. cost_per_person and local_costs are your estimates in the trip currency; 0 for free places. The budget is the whole trip (flights, the stay, food, sights and getting around), so price meals realistically too.
- Pin only real intent: day for a date the traveler asked for or a place only worth visiting then, time for things like a late opening, sunset or a morning market, start_after only for a fixed start the traveler must make, such as a booked tour. together and apart record traveler requests to keep places on one day or on different days. Do not pin to arrange the days yourself; the scheduler does that.
- Mix the traveler's interests with the destination's best-known sights; do not repeat one kind of place all trip.
- Write everything in English. When a place's name is in another script, set name_en to its common English name or a romanization, for example "Ueno Seiyoken".
- ARR and DEP are the airports; the app adds airport transfers. Never put airports in the shortlist.
- If no hotel is given, pick a well-connected central place from your results as the base.

Revisions (the request shows the current trip):
- Change the trip with edit_trip. Keep what the traveler likes and did not ask to change, but plan as you would a new trip around the change: it is not a minimal patch.
- Time a change frees (shorter visits, removed stops, a day left lighter) is yours to fill: add sights near the free time, extras as nice, in the same edit_trip where you can foresee it, otherwise in the next one. While the report says the trip has too few sights and free time is left, choose_meals and finalize_trip are refused. Set keep_free_time only when the traveler asked for the time to stay free.
- A broad request ("more food markets", "less museums", "make day 3 better", "we are tired, slow down") is a replan of the days it touches: find new places with geocode and search_places, swap and add sights freely, and keep the rest.
- Requests about days are pins: a sight the traveler wants on a day gets day, one they want kept off some days gets not_days, and for "swap day 2 and 3" each sight of those days is pinned to its new date. This is the one case where you arrange days yourself.
- Requests about a day itself are day_settings: a late start (start), an early end (end, back at the hotel by then, with no dinner out if that is before dinner time) or a slower or busier pace.
- Chosen restaurants follow their sights to their new day. Use drop_meals only when the traveler wants a meal changed; then choose_meals for the open slots and finalize_trip.`;

// step 4 when restaurants are handed to the cheaper helper (PLANNER_MEALS_MODEL, lib/mealAgent.ts)
const DELEGATED_STEP_4 =
    "4. When the report lists the meal slots, call choose_restaurants: a helper finds well-reviewed restaurants near every open slot with web search, and each pick is checked against its slot like any other. Put in wishes anything the traveler said about food. It returns the updated schedule; slots it could not fill are filled by the app with a nearby restaurant.\n";

// the system prompt, with restaurants picked by the planner itself or by the helper
export function promptFor(delegate: boolean) {
    if (!delegate) return PROMPT;
    const step4 = PROMPT.slice(PROMPT.indexOf("4. Choose a restaurant"), PROMPT.indexOf("5. Call finalize_trip"));
    return PROMPT.replace(step4, DELEGATED_STEP_4).replaceAll("choose_meals", "choose_restaurants");
}

const groups = { type: "array", items: { type: "array", items: { type: "string" } } };
const dates = { type: "array", items: { type: "string" } };

const ITEM_PROPS = {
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
    not_days: { ...dates, description: "optional YYYY-MM-DD dates this place must not go on" },
};

// built once: the same bytes on every request and every trip, so the cached prefix is reused
const ALL_TOOLS: Anthropic.Beta.BetaToolUnion[] = [
    ...SEARCH_TOOLS,
    // reviews and best-of lists for restaurant quality, which the map data does not have
    { type: "web_search_20260209", name: "web_search", max_uses: WEB_SEARCHES },
    {
        name: "schedule_trip",
        description:
            "Arrange a shortlist of sights into days. Once the shortlist is big enough it is also checked against real transit and re-arranged with real times if needed. Returns each day, what was dropped and why, problems, the real check, free time, and the meal slots with nearby open restaurants. Improve it with edit_trip; call schedule_trip again only to start the shortlist over.",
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
                        lodging_night: { type: "number", description: "a typical mid-range hotel night for the whole party; counted only when the traveler gave no nightly price" },
                    },
                    required: ["transit_fare", "taxi_base", "taxi_per_km", "fuel_per_km", "parking_per_stop", "lodging_night"],
                },
                items: { type: "array", items: { type: "object", properties: ITEM_PROPS, required: ["place_id", "priority", "duration_min", "cost_per_person"] } },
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
        name: "edit_trip",
        description:
            "Change the current trip for the traveler's request and schedule it again: add, remove or update sights, a day's settings, restaurants. What you do not change stays and places keep their days where they can. Returns the new schedule with its free time, nearby sights to fill it, and its meal slots.",
        input_schema: {
            type: "object",
            properties: {
                add: { type: "array", items: { type: "object", properties: ITEM_PROPS, required: ["place_id", "priority", "duration_min", "cost_per_person"] } },
                remove: { type: "array", items: { type: "string" }, description: "place ids to take out of the trip" },
                update: {
                    type: "array",
                    description: "changes to sights already in the trip; an empty string for day, time or start_after clears that pin",
                    items: {
                        type: "object",
                        properties: {
                            place_id: { type: "string" },
                            priority: { type: "string", enum: ["must", "nice"] },
                            duration_min: { type: "number" },
                            day: { type: "string" },
                            time: { type: "string", enum: ["morning", "afternoon", "evening", ""] },
                            start_after: { type: "string" },
                            not_days: dates,
                            note: { type: "string" },
                        },
                        required: ["place_id"],
                    },
                },
                day_settings: {
                    type: "array",
                    description: "a day's own shape: start HH:MM, end HH:MM (back at the hotel by then), pace",
                    items: {
                        type: "object",
                        properties: { date: { type: "string" }, start: { type: "string" }, end: { type: "string" }, pace: { type: "string", enum: ["relaxed", "normal", "packed"] } },
                        required: ["date"],
                    },
                },
                drop_meals: { type: "array", items: { type: "string" }, description: "meal slots such as '2027-01-16 lunch' whose restaurant the traveler wants changed" },
                keep_free_time: { type: "boolean", description: "true only when the traveler asked for the time this change frees to stay free" },
            },
        },
        eager_input_streaming: true,
    },
    {
        name: "finalize_trip",
        description: "Check the latest schedule against real transit timetables, re-arrange it with real travel times and make small automatic fixes if needed, and return the final plan with any remaining problems.",
        input_schema: { type: "object", properties: {} },
    },
];

const CHOOSE_RESTAURANTS: Anthropic.Beta.BetaTool = {
    name: "choose_restaurants",
    description: "Hand the latest schedule's open meal slots to a helper that picks well-reviewed restaurants near them with web search. Returns the updated schedule.",
    input_schema: { type: "object", properties: { wishes: { type: "string", description: "what the traveler said about food, if anything" } } },
};

// the planner's tools: with the helper, web search and choose_meals are its job instead
export function toolsFor(delegate: boolean): Anthropic.Beta.BetaToolUnion[] {
    if (!delegate) return ALL_TOOLS;
    const name = (t: Anthropic.Beta.BetaToolUnion) => ("name" in t ? t.name : "");
    const own = ALL_TOOLS.filter((t) => name(t) !== "web_search" && name(t) !== "choose_meals");
    const at = own.findIndex((t) => name(t) === "finalize_trip");
    return [...own.slice(0, at), CHOOSE_RESTAURANTS, ...own.slice(at)];
}

// fixed for the server's lifetime, so every run shares one cached prefix
export const SYSTEM = promptFor(!!MEALS_MODEL);
export const TOOLS = toolsFor(!!MEALS_MODEL);

// the previous plan in a form the agent can rebuild a shortlist from
function describePrior(draft: Draft, registry: Registry) {
    return draft.days
        .map((d) => `${d.date}: ${d.stops.map((s) => `${s.place_id} ${s.name_en ?? registry[s.place_id]?.name ?? ""}${s.meal ? ` (${s.meal})` : ""} ${s.duration_min} min`).join("; ")}`)
        .join("\n");
}

// a trip of several cities: which days are where, and how to find each city's sights
function citiesNote(intake: Intake) {
    if (!isMultiCity(intake)) return "";
    const legs = cityLegs(intake)
        .map((l) => `${l.destination} ${l.startDate} to ${l.endDate}${l.index ? ` (centre CITY${l.index}, hotel HOTEL${l.index})` : ""}`)
        .join("; ");
    return `\n\nSeveral cities: ${legs}. A moving day has the morning in one city and the evening in the next. Find each later city's sights with geocode near_place_id CITY<k>, and put every city's sights in one shortlist with enough for each city's own days; each sight is planned in its nearest city; a city visited more than once shares its sights between its stays by nights, a part of town each (set a sight's day to put it in one stay). hotel_place_id is the first city's hotel; the later cities' hotels are fixed.`;
}

// the request and the places known so far, the start of the first message
export function firstMessage(intake: Intake, registry: Registry, plan?: Draft) {
    const lastDate = addDays(intake.startDate, intake.nights);
    return `Trip request (dates ${intake.startDate} to ${lastDate}, ${intake.nights} nights):\n${JSON.stringify(intake)}${citiesNote(intake)}\n\nKnown places (id | name | kind | area | lat,lon | hours):\n${knownPlaces(registry, plan)}`;
}

// `profile`: what the traveler's earlier trips show (lib/profile.ts profileText), background for a new trip
export async function runPlanner(intake: Intake, emit: (e: StreamEvent) => void, prior?: Prior, signal?: AbortSignal, userKey?: string, profile = "") {
    const log = (msg: string) => emit({ type: "log", msg });
    const client = modelClient(userKey);
    const registry: Registry = prior ? { ...prior.registry } : await prepareRegistry(intake, log);
    const usage = new UsageTotals();
    const mealUsage = new UsageTotals();
    // a revision starts from the plan's own state, saved with it; plans from before that are rebuilt from their days
    const state = prior?.state ?? prior?.draft.state;
    const session = new PlanSession(intake, registry, { log, signal, previous: prior?.draft, state, requireFull: true });

    let userText = firstMessage(intake, registry, prior?.draft);
    if (prior && state) {
        userText += `\n\nCurrent trip:\n${describeState(state, registry)}\n\nCurrent days:\n${describePrior(prior.draft, registry)}\n\nThe traveler asks for this change: ${prior.instruction}\nChange the trip with edit_trip, filling any time the change frees with new sights, then choose_meals for any open meal slot and finalize_trip.`;
    } else if (prior) {
        userText += `\n\nCurrent plan:\n${describePrior(prior.draft, registry)}\n\nThe traveler asks for this change: ${prior.instruction}\nBuild a shortlist from the current plan's sights and keep them unless the request changes them; the scheduler keeps places on their current days where it can. Keep the current restaurants with choose_meals unless the request is about food or a meal slot moved.`;
    } else {
        if (profile) {
            userText += `\n\n${profile}`;
            log("using what your earlier trips show (Profile page, What Voyagent knows about you)");
        }
        userText += "\n\nPlan the trip.";
    }
    if (MEALS_MODEL) userText = userText.replaceAll("choose_meals", "choose_restaurants");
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
                let out: ToolOut;
                try {
                    const searched = await runSearch(call, registry, log);
                    if (searched) out = searched;
                    else if (call.name === "schedule_trip") out = await session.scheduleTrip(call.input);
                    else if (call.name === "edit_trip") out = await session.editTrip(call.input);
                    else if (call.name === "choose_meals") out = await session.chooseMeals(call.input);
                    else if (call.name === "choose_restaurants" && MEALS_MODEL) out = await chooseRestaurants(client, session, call.input, MEALS_MODEL, mealUsage, log, signal);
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
        if (mealUsage.turns) log(mealUsage.summary(MEALS_MODEL, "restaurant helper"));
    }

    // the agent may stop without finalizing, the last schedule is still checked before it is shown
    const final = await session.result();
    if (!final) throw new Error("the agent never scheduled a plan");
    for (const a of final.adjustments) log(a);
    const summary = (session.finalizes > 0 && reply) || session.list?.summary || "";
    // a typed change is the traveler's own words: kept with the trip for the traveler profile (lib/profile.ts)
    const kept = prior ? withAsk(final.state, prior.instruction, "web", new Date().toISOString().slice(0, 10)) : final.state;
    emit({ type: "result", draft: { ...final.draft, summary, state: kept }, evaluation: final.evaluation, registry, state: kept });
}
