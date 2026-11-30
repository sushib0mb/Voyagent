import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { callModel, checkCredentials, knownPlaces, placeLine, prepareRegistry, runSearch, SEARCH_TOOLS, UsageTotals } from "./agent";
import { haversineKm, searchPlaces } from "./geo";
import { fitOpen } from "./hours";
import { mealMisfit, schedule, type Gap, type MealSlotInfo, type ScheduleResult } from "./scheduler";
import { nearbyRestaurants } from "./meals";
import { DINNER, LUNCH } from "./rules";
import { addDays, minToHhmm } from "./time";
import { buildTrip, type Built } from "./trip";
import type { DaySetting, Draft, Intake, MealPick, Place, Prior, Registry, Shortlist, ShortlistItem, StreamEvent, TripState } from "./types";

// the agent chooses what is worth doing, the scheduler arranges it, then the agent picks restaurants for the
// meal slots the scheduler left, using web search for quality, and real transit verifies the plan once

const MAX_SCHEDULES = 4;
const MAX_MEAL_ROUNDS = 3;
const MAX_FINALIZES = 2;
const MAX_EDITS = 4;
const MAX_TURNS = 40;
// web searches per run. a fixed number keeps the tool list identical across trips, so the prompt cache that
// starts with it can be shared; search results are the largest thing the conversation carries
const WEB_SEARCHES = 6;
// nearby open restaurants listed per meal slot
const CANDIDATES_PER_SLOT = 6;
// notable sights looked up before the agent starts, so it needs fewer search turns
const NOTABLE_KEYWORDS = ["attraction", "museum"];
const NOTABLE_RADIUS_M = 6000;
const MAX_NOTABLE = 25;
// sights suggested for free time the shortlist left: the longest gaps, places within this distance that are
// open then and not offered already
const MAX_GAPS_LOOKED_UP = 3;
const GAP_SUGGESTIONS = 4;
const GAP_RADIUS_M = 1500;
const GAP_KEYWORDS = ["attraction", "museum", "park"];
const NOT_A_SIGHT = /amenity=(restaurant|cafe|pub|bar|fast_food|food_court)|highway=|railway=|public_transport=|boundary=/;

const SYSTEM = `You are the planning agent inside a trip planner. You decide what is worth doing and where to eat; the app's scheduler decides days, order and times.

How to work:
1. Find sights with geocode (a named place) and search_places (a type of place near a known one). Every place you use must come from these tools' results or the known places in the request; refer to it by its id. Never invent places or ids. Searches do not depend on each other, so make several geocode and search_places calls in the same turn rather than one per turn.
2. Call schedule_trip with a shortlist of the hotel and the sights and activities, without restaurants. The scheduler groups nearby places into days, orders them, fits opening hours and the traveler's pace, fills idle time with your spare sights nearest the day's other stops, and reports the days, what it dropped, problems, free time still left with sights nearby that are open then, and the meal slots: when and where each lunch and dinner falls, with restaurants near that spot that are open then. It uses estimated travel times, so it is quick and free; call it up to ${MAX_SCHEDULES} times.
3. Improve the shortlist from the report (add sights near the free time, replace dropped places, fix impossible pins) and schedule again if needed. While the report says the shortlist is too short and free time is left, choose_meals and finalize_trip are refused; leave time free only when the traveler asked for it.
4. Choose a restaurant for every meal slot with choose_meals, all slots in one call where you can. Quality matters: use web_search to find well-reviewed places near the slots, one search per area rather than per meal (at most ${WEB_SEARCHES} searches), for example "best lunch near Museum of Fine Arts Boston". The pick must be near its slot: take one of the listed candidates, or geocode a well-reviewed place you found by name and use its id. choose_meals rejects places too far from the slot or closed at that time; pick again for those. Vary cuisines across the trip, keep the budget in mind, and say in the note why the place is worth it.
5. Call finalize_trip, which checks the plan against real transit timetables, re-arranges it with the real travel times if needed and makes small automatic fixes. Then reply with 2-3 plain sentences for the traveler describing the final plan, including anything dropped or that the data could not confirm.

Shortlist rules:
- Offer more than fits: visit lengths plus about 20 minutes of travel each should add up to about 1.2 times the sightseeing time the days have, roughly relaxed 3-4, normal 4-6, packed 6-8 sights per full day; the report says when it is short. Priority "must" for the traveler's must-sees and the destination's highlights, "nice" for the rest; nice ones are the spares the scheduler fills free time with or leaves out.
- A restaurant goes in the shortlist only when it is a destination worth a trip by itself; mark it with meal and priority "must". Every other meal is chosen in step 4.
- duration_min is a realistic visit length. cost_per_person and local_costs are your estimates in the trip currency; 0 for free places.
- Pin only real intent: day for a date the traveler asked for or a place only worth visiting then, time for things like a late opening, sunset or a morning market, start_after only for a fixed start the traveler must make, such as a booked tour. together and apart record traveler requests to keep places on one day or on different days. Do not pin to arrange the days yourself; the scheduler does that.
- Mix the traveler's interests with the destination's best-known sights; do not repeat one kind of place all trip.
- Write everything in English. When a place's name is in another script, set name_en to its common English name or a romanization, for example "Ueno Seiyoken".
- ARR and DEP are the airports; the app adds airport transfers. Never put airports in the shortlist.
- If no hotel is given, pick a well-connected central place from your results as the base.

Revisions (the request shows the current trip):
- Change the trip with edit_trip instead of rebuilding it: add, remove or update only what the request needs; everything else stays, and places keep their days where they can.
- Requests about days are pins: a sight the traveler wants on a day gets day, one they want kept off some days gets not_days, and for "swap day 2 and 3" each sight of those days is pinned to its new date. This is the one case where you arrange days yourself.
- Requests about a day itself are day_settings: a late start (start), an early end (end, back at the hotel by then, with no dinner out if that is before dinner time) or a slower or busier pace.
- Chosen restaurants follow their sights to their new day. Use drop_meals only when the traveler wants a meal changed; then choose_meals for the open slots and finalize_trip.`;

const ItemSchema = z.object({
    place_id: z.string(),
    priority: z.enum(["must", "nice"]),
    duration_min: z.number().min(5).max(600),
    cost_per_person: z.number().min(0),
    meal: z.enum(["lunch", "dinner"]).optional(),
    name_en: z.string().optional(),
    note: z.string().optional(),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    time: z.enum(["morning", "afternoon", "evening"]).optional(),
    start_after: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    not_days: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
});
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const HHMM = z.string().regex(/^\d{2}:\d{2}$/);
const EditSchema = z.object({
    add: z.array(ItemSchema).optional(),
    remove: z.array(z.string()).optional(),
    // an empty day, time or start_after clears that pin
    update: z
        .array(
            z.object({
                place_id: z.string(),
                priority: z.enum(["must", "nice"]).optional(),
                duration_min: z.number().min(5).max(600).optional(),
                day: z.union([DATE, z.literal("")]).optional(),
                time: z.enum(["morning", "afternoon", "evening", ""]).optional(),
                start_after: z.union([HHMM, z.literal("")]).optional(),
                not_days: z.array(DATE).optional(),
                note: z.string().optional(),
            }),
        )
        .optional(),
    day_settings: z.array(z.object({ date: DATE, start: HHMM.optional(), end: HHMM.optional(), pace: z.enum(["relaxed", "normal", "packed"]).optional() })).optional(),
    drop_meals: z.array(z.string()).optional(),
});
const ShortlistSchema = z.object({
    hotel_place_id: z.string(),
    local_costs: z.object({
        transit_fare: z.number().min(0),
        taxi_base: z.number().min(0),
        taxi_per_km: z.number().min(0),
        fuel_per_km: z.number().min(0),
        parking_per_stop: z.number().min(0),
    }),
    items: z.array(ItemSchema).min(1),
    together: z.array(z.array(z.string()).min(2)).optional(),
    apart: z.array(z.array(z.string()).min(2)).optional(),
    summary: z.string(),
});
const MealsSchema = z.object({
    choices: z
        .array(
            z.object({
                slot: z.string(),
                place_id: z.string(),
                cost_per_person: z.number().min(0),
                name_en: z.string().optional(),
                note: z.string().optional(),
            }),
        )
        .min(1),
});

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
const TOOLS: Anthropic.Beta.BetaToolUnion[] = [
    ...SEARCH_TOOLS,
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
            "Change the current trip for the traveler's request and schedule it again. Everything not mentioned stays as it is and places keep their days where they can. Returns the new schedule with its meal slots.",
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

const mealLength = (slot: MealSlotInfo) => (slot.kind === "lunch" ? LUNCH.length : DINNER.length);

// restaurants near each open meal slot that are open then, added to the registry so the agent can pick them by id
async function mealCandidates(result: ScheduleResult, registry: Registry, log: (m: string) => void) {
    const lines: string[] = [];
    for (const slot of result.slots) {
        const where = slot.from.id === slot.to.id ? slot.from.name : `${slot.from.name}, then ${slot.to.name}`;
        if (slot.chosen) {
            lines.push(`[${slot.key}] ~${minToHhmm(slot.at)} near ${where}: ${slot.chosen}`);
            continue;
        }
        log(`finding restaurants for ${slot.key}`);
        const near = (await nearbyRestaurants(slot)).slice(0, CANDIDATES_PER_SLOT);
        for (const p of near) registry[p.id] ??= p;
        lines.push(`[${slot.key}] ~${minToHhmm(slot.at)}, ${mealLength(slot)} min, near ${where}; nearby and open:`);
        lines.push(...(near.length ? near.map((p) => `    ${placeLine(p)} | ${Math.round(haversineKm(slot.center, p) * 1000)} m`) : ["    none listed; find one with web_search and geocode"]));
    }
    return `meal slots, choose with choose_meals:\n${lines.join("\n")}`;
}

export interface GapIdeas {
    gap: Gap;
    places: Place[];
}

// sights near the free time a schedule left, open then and not on the shortlist yet, added to the registry so
// they can be used by id; the longest gaps first
export async function gapSuggestions(result: ScheduleResult, list: Shortlist, registry: Registry, log: (m: string) => void = () => {}): Promise<GapIdeas[]> {
    const offered = new Set(list.items.map((i) => i.place_id));
    const out: GapIdeas[] = [];
    for (const gap of [...result.gaps].sort((a, b) => b.minutes - a.minutes).slice(0, MAX_GAPS_LOOKED_UP)) {
        log(`looking for sights near ${gap.afterName} for free time on ${gap.date}`);
        const found = new Map<string, Place>();
        for (const keyword of GAP_KEYWORDS) {
            for (const p of await searchPlaces(gap.after, keyword, GAP_RADIUS_M).catch(() => [] as Place[])) {
                if (offered.has(p.id) || found.has(p.id) || NOT_A_SIGHT.test(p.kind)) continue;
                if (fitOpen(p.openingHours, gap.date, gap.at, 45, gap.at + gap.minutes) === null) continue;
                found.set(p.id, p);
            }
        }
        const places = [...found.values()].sort((a, b) => Number(!!b.notable) - Number(!!a.notable) || haversineKm(gap.after, a) - haversineKm(gap.after, b)).slice(0, GAP_SUGGESTIONS);
        for (const p of places) registry[p.id] ??= p;
        out.push({ gap, places });
    }
    return out;
}

function describeGaps(ideas: GapIdeas[]) {
    if (!ideas.length) return "";
    const lines = ["free time still open, with sights nearby that are open then (add by id, extras as nice):"];
    for (const { gap, places } of ideas) {
        lines.push(`[${gap.date} from ${minToHhmm(gap.at)}] about ${Math.round(gap.minutes / 30) / 2} h after ${gap.afterName}:`);
        lines.push(...(places.length ? places.map((p) => `    ${placeLine(p)} | ${Math.round(haversineKm(gap.after, p) * 1000)} m`) : ["    none found nearby; search around it or move a sight here"]));
    }
    return `${lines.join("\n")}\n\n`;
}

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

// what the agent reads after the real check: problems, then each day as it will be shown
function describeFinal(v: Built, registry: Registry) {
    const lines: string[] = [];
    const errors = v.evaluation.issues.filter((i) => i.level === "error");
    const warnings = v.evaluation.issues.filter((i) => i.level === "warning");
    lines.push(`errors: ${errors.length}`, ...errors.map((e) => `  [${e.code}] ${e.day ?? ""} ${e.message}`));
    lines.push(`warnings: ${warnings.length}`, ...warnings.map((w) => `  [${w.code}] ${w.day ?? ""} ${w.message}`));
    if (v.adjustments.length) lines.push("automatic fixes and notes:", ...v.adjustments.map((a) => `  ${a}`));
    for (const d of v.evaluation.days) {
        const last = d.legs[d.legs.length - 1];
        const stops = d.stops.map((s) => `${minToHhmm(s.startMin)} ${s.name}${s.meal ? ` (${s.meal})` : ""}`).join(", ");
        lines.push(`${d.date}: ${stops || "no stops"}${last ? `; ends ${minToHhmm(last.arriveMin)} at ${registry[last.toId]?.name ?? last.toId}` : ""}`);
    }
    const t = v.evaluation.totals;
    lines.push(`total ${Math.round(t.total)} of budget ${t.budget}`);
    return lines.join("\n");
}

// what the current trip is made of, for a revision: every sight with its priority and pins, the days' own settings
// and the chosen restaurants
function describeState(state: TripState, registry: Registry) {
    const name = (id: string, en?: string) => en ?? registry[id]?.name ?? id;
    const pins = (i: ShortlistItem) =>
        [i.day && `day ${i.day}`, i.time && `time ${i.time}`, i.start_after && `start_after ${i.start_after}`, i.not_days?.length && `not_days ${i.not_days.join(",")}`].filter(Boolean).join(", ");
    const lines = [`hotel_place_id ${state.list.hotel_place_id}`, "sights:"];
    for (const i of state.list.items) lines.push(`  ${i.place_id} ${name(i.place_id, i.name_en)} | ${i.priority}${i.meal ? ` ${i.meal} restaurant` : ""} | ${i.duration_min} min${pins(i) ? ` | ${pins(i)}` : ""}`);
    if (state.list.days?.length) lines.push("day settings:", ...state.list.days.map((d) => `  ${d.date}${d.start ? ` start ${d.start}` : ""}${d.end ? ` end ${d.end}` : ""}${d.pace ? ` pace ${d.pace}` : ""}`));
    lines.push("chosen restaurants:", ...state.meals.map((m) => `  ${m.date} ${m.kind}: ${name(m.place_id, m.name_en)}${m.auto ? " (picked by the app)" : ""}`));
    return lines.join("\n");
}

// a change request applied to the trip; what is not mentioned stays
function applyEdit(list: Shortlist, picks: MealPick[], rejected: string[], edit: z.infer<typeof EditSchema>, registry: Registry) {
    const problems: string[] = [];
    let items = list.items.filter((i) => !edit.remove?.includes(i.place_id));
    for (const a of edit.add ?? []) {
        if (!registry[a.place_id]) problems.push(`unknown place id ${a.place_id}; geocode it first`);
        else if (items.some((i) => i.place_id === a.place_id && i.meal === a.meal)) problems.push(`${a.place_id} is already in the trip; use update`);
        else items.push(a as ShortlistItem);
    }
    for (const u of edit.update ?? []) {
        const at = items.findIndex((i) => i.place_id === u.place_id && !i.meal);
        if (at < 0) {
            problems.push(`${u.place_id} is not a sight in the trip; use add`);
            continue;
        }
        const next: ShortlistItem = { ...items[at] };
        if (u.priority) next.priority = u.priority;
        if (u.duration_min) next.duration_min = u.duration_min;
        if (u.note !== undefined) next.note = u.note;
        if (u.not_days) next.not_days = u.not_days;
        if (u.day !== undefined) next.day = u.day || undefined;
        if (u.time !== undefined) next.time = u.time || undefined;
        if (u.start_after !== undefined) next.start_after = u.start_after || undefined;
        items = items.map((i, k) => (k === at ? next : i));
    }
    let days: DaySetting[] = list.days ?? [];
    for (const d of edit.day_settings ?? []) days = [...days.filter((x) => x.date !== d.date), d];
    let meals = picks;
    for (const key of edit.drop_meals ?? []) {
        const gone = meals.filter((m) => `${m.date} ${m.kind}` === key);
        if (!gone.length) problems.push(`no chosen restaurant for ${key}`);
        rejected.push(...gone.map((m) => m.place_id));
        meals = meals.filter((m) => !gone.includes(m));
    }
    return { list: { ...list, items, days }, meals, problems };
}

// the previous plan in a form the agent can rebuild a shortlist from
function describePrior(draft: Draft, registry: Registry) {
    return draft.days
        .map((d) => `${d.date}: ${d.stops.map((s) => `${s.place_id} ${s.name_en ?? registry[s.place_id]?.name ?? ""}${s.meal ? ` (${s.meal})` : ""} ${s.duration_min} min`).join("; ")}`)
        .join("\n");
}

export async function runPlanner(intake: Intake, emit: (e: StreamEvent) => void, prior?: Prior, signal?: AbortSignal) {
    const log = (msg: string) => emit({ type: "log", msg });
    checkCredentials();
    const registry: Registry = prior ? { ...prior.registry } : await prepareRegistry(intake, log);
    const lastDate = addDays(intake.startDate, intake.nights);
    const usage = new UsageTotals();

    let userText = `Trip request (dates ${intake.startDate} to ${lastDate}, ${intake.nights} nights):\n${JSON.stringify(intake, null, 2)}\n\nKnown places (id | name | kind | area | lat,lon | hours):\n${knownPlaces(registry, prior?.draft)}`;
    if (prior?.state) {
        userText += `\n\nCurrent trip:\n${describeState(prior.state, registry)}\n\nCurrent days:\n${describePrior(prior.draft, registry)}\n\nThe traveler asks for this change: ${prior.instruction}\nChange the trip with edit_trip, then choose_meals for any open meal slot and finalize_trip.`;
    } else if (prior) {
        userText += `\n\nCurrent plan:\n${describePrior(prior.draft, registry)}\n\nThe traveler asks for this change: ${prior.instruction}\nBuild a shortlist from the current plan's sights and keep them unless the request changes them; the scheduler keeps places on their current days where it can. Keep the current restaurants with choose_meals unless the request is about food or a meal slot moved.`;
    } else {
        const center = Object.values(registry)[0];
        const notable = center ? await notableNearby(center, registry, log) : [];
        if (notable.length) userText += `\n\nNotable sights near ${intake.destination} from the map data; use their ids directly, no need to search for them again:\n${notable.map(placeLine).join("\n")}`;
        userText += "\n\nPlan the trip.";
    }
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: userText }];

    // the trip being built: a revision starts from the plan's own state
    let list: Shortlist | undefined = prior?.state?.list;
    let scheduled: ScheduleResult | undefined;
    let final: Built | undefined;
    // chosen restaurants, each following the places it was chosen between
    let picks: MealPick[] = prior?.state?.meals ?? [];
    const rejectedMeals: string[] = [...(prior?.state?.rejected ?? [])];
    const state = (): TripState => ({ list: list!, meals: picks, rejected: rejectedMeals });
    let schedules = 0;
    let edits = 0;
    let mealRounds = 0;
    let finalizes = 0;
    let reply = "";

    const rescheduled = async () => {
        scheduled = await schedule(intake, list!, registry, { previous: scheduled?.draft ?? prior?.draft, meals: picks });
        // picks that no longer fit anywhere are reported as problems and chosen again
        picks = scheduled.meals;
        log(`scheduled: ${scheduled.dropped.length} dropped, ${scheduled.problems.length} problems`);
        const ideas = await gapSuggestions(scheduled, list!, registry, log);
        return `${scheduled.report}\n\n${describeGaps(ideas)}${await mealCandidates(scheduled, registry, log)}`;
    };
    // the hard minimum: a short shortlist that leaves free time must grow before meals and the final check,
    // until the schedule_trip calls run out
    const tooThin = () => !prior && !!scheduled && scheduled.pool.short && scheduled.gaps.length > 0 && schedules < MAX_SCHEDULES;
    const THIN =
        "The shortlist is too short for the trip and leaves free time (see the first problem and the free time list in the last schedule report). Add sights near the free time, extras as nice, and call schedule_trip again.";

    try {
        for (let turn = 0; turn < MAX_TURNS; turn++) {
            const message = await callModel(SYSTEM, TOOLS, messages, signal);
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
                    else if (call.name === "schedule_trip") {
                        if (schedules >= MAX_SCHEDULES) out = { text: "No more schedule_trip calls are allowed. Choose meals, then call finalize_trip.", error: true };
                        else {
                            list = ShortlistSchema.parse(call.input) as Shortlist;
                            schedules++;
                            log(`scheduling ${list.items.length} places (round ${schedules})`);
                            out = { text: `${await rescheduled()}\n\nschedule_trip calls left: ${MAX_SCHEDULES - schedules}`, error: false };
                        }
                    } else if (call.name === "edit_trip") {
                        if (!list) out = { text: "There is no trip to edit yet; call schedule_trip.", error: true };
                        else if (edits >= MAX_EDITS) out = { text: "No more edit_trip calls are allowed. Choose meals, then call finalize_trip.", error: true };
                        else {
                            edits++;
                            const changed = applyEdit(list, picks, rejectedMeals, EditSchema.parse(call.input), registry);
                            list = changed.list;
                            picks = changed.meals;
                            log(`editing the trip (round ${edits})`);
                            const report = await rescheduled();
                            out = { text: `${changed.problems.length ? `not applied:\n${changed.problems.map((p) => `  ${p}`).join("\n")}\n\n` : ""}${report}\n\nedit_trip calls left: ${MAX_EDITS - edits}`, error: false };
                        }
                    } else if (call.name === "choose_meals") {
                        if (!scheduled || !list) out = { text: "Call schedule_trip first.", error: true };
                        else if (tooThin()) out = { text: THIN, error: true };
                        else if (mealRounds >= MAX_MEAL_ROUNDS) out = { text: "No more choose_meals calls are allowed. Call finalize_trip now.", error: true };
                        else {
                            mealRounds++;
                            const input = MealsSchema.parse(call.input);
                            const rejected: string[] = [];
                            const slots = new Map(scheduled.slots.map((s) => [s.key, s]));
                            for (const c of input.choices) {
                                const slot = slots.get(c.slot);
                                const p = registry[c.place_id];
                                // only picks for slots that still exist count; an old pick for a slot that moved away
                                // must not block the same restaurant elsewhere
                                const usedElsewhere = picks.some((m) => `${m.date} ${m.kind}` !== c.slot && m.place_id === c.place_id);
                                const misfit = slot && p ? mealMisfit(slot, p) : null;
                                if (!slot) rejected.push(`${c.slot}: no such meal slot in the latest schedule`);
                                else if (!p) rejected.push(`${c.slot}: unknown place id ${c.place_id}; geocode it first`);
                                else if (misfit) rejected.push(`${c.slot}: ${misfit}`);
                                else if (usedElsewhere) rejected.push(`${c.slot}: ${p.name} is already used for another meal`);
                                else {
                                    picks = picks.filter((m) => `${m.date} ${m.kind}` !== c.slot);
                                    picks.push({ kind: slot.kind, place_id: c.place_id, cost_per_person: c.cost_per_person, name_en: c.name_en, note: c.note, date: slot.date, after: slot.from.id, before: slot.to.id });
                                }
                            }
                            log(`meals chosen: ${input.choices.length - rejected.length} of ${input.choices.length}`);
                            const report = await rescheduled();
                            out = { text: `${rejected.length ? `rejected:\n${rejected.map((r) => `  ${r}`).join("\n")}\n\n` : ""}${report}\n\nchoose_meals calls left: ${MAX_MEAL_ROUNDS - mealRounds}`, error: false };
                        }
                    } else if (call.name === "finalize_trip") {
                        if (!scheduled || !list) out = { text: "Call schedule_trip first.", error: true };
                        else if (tooThin()) out = { text: THIN, error: true };
                        else if (finalizes >= MAX_FINALIZES) out = { text: "No more finalize_trip calls are allowed. Write your summary for the traveler now.", error: true };
                        else {
                            finalizes++;
                            log("checking the schedule with real transit");
                            // meals the agent left open get a nearby restaurant, then the real check
                            final = await buildTrip(intake, state(), registry, { previous: scheduled.draft, fillMeals: true, log, signal });
                            out = { text: `${describeFinal(final, registry)}\n\nNow reply with 2-3 sentences for the traveler about this final plan.`, error: false };
                        }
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
    if (!final && scheduled && list) {
        log("checking the last schedule with real transit");
        final = await buildTrip(intake, state(), registry, { previous: scheduled.draft, fillMeals: true, log, signal });
    }
    if (!final) throw new Error("the agent never scheduled a plan");
    for (const a of final.adjustments) log(a);
    const summary = (finalizes > 0 && reply) || list?.summary || "";
    emit({ type: "result", draft: { ...final.draft, summary }, evaluation: final.evaluation, registry, state: final.state });
}
