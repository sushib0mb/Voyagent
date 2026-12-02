import { z } from "zod";
import { placeLine } from "./agent";
import { haversineKm, searchPlaces } from "./geo";
import { fitOpen } from "./hours";
import { nearbyRestaurants } from "./meals";
import { DINNER, LUNCH } from "./rules";
import { mealMisfit, schedule, type Gap, type MealSlotInfo, type ScheduleResult, type TravelFeedback } from "./scheduler";
import { minToHhmm } from "./time";
import { buildTrip, checkSchedule, fromSaved, toSaved, type Built } from "./trip";
import type { DaySetting, Draft, Evaluation, Intake, MealPick, Place, Registry, SavedTimes, Shortlist, ShortlistItem, TripState } from "./types";

// the planning tools behind both agents: the built-in Claude planner (lib/planner.ts) and a user's own agent over
// MCP. one session holds the work in progress for one trip: the trip state (shortlist, chosen restaurants, day
// settings), the latest schedule and the final checked plan. the agent decides; this code arranges and checks

// nearby open restaurants listed per meal slot; the agent can also geocode a place it found with web search
const CANDIDATES_PER_SLOT = 5;
// sights suggested for the free time a schedule leaves: the longest gaps, a few places each, within a walk
const MAX_GAPS_LOOKED_UP = 3;
const GAP_SUGGESTIONS = 4;
const GAP_RADIUS_M = 1500;
const GAP_KEYWORDS = ["attraction", "museum", "park"];
const NOT_A_SIGHT = /amenity=(restaurant|cafe|pub|bar|fast_food|food_court)|highway=|railway=|public_transport=|boundary=/;

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const HHMM = z.string().regex(/^\d{2}:\d{2}$/);

export const ItemSchema = z.object({
    place_id: z.string(),
    priority: z.enum(["must", "nice"]),
    duration_min: z.number().min(5).max(600),
    cost_per_person: z.number().min(0),
    meal: z.enum(["lunch", "dinner"]).optional(),
    name_en: z.string().optional(),
    note: z.string().optional(),
    day: DATE.optional(),
    time: z.enum(["morning", "afternoon", "evening"]).optional(),
    start_after: HHMM.optional(),
    not_days: z.array(DATE).optional(),
});
export const ShortlistSchema = z.object({
    hotel_place_id: z.string(),
    local_costs: z.object({
        transit_fare: z.number().min(0),
        taxi_base: z.number().min(0),
        taxi_per_km: z.number().min(0),
        fuel_per_km: z.number().min(0),
        parking_per_stop: z.number().min(0),
        // a typical mid-range hotel night for the whole party, counted when the traveler gave no nightly price
        lodging_night: z.number().min(0).optional(),
    }),
    items: z.array(ItemSchema).min(1),
    together: z.array(z.array(z.string()).min(2)).optional(),
    apart: z.array(z.array(z.string()).min(2)).optional(),
    summary: z.string(),
});
export const MealsSchema = z.object({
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
// a change to the trip: what is not mentioned stays
export const EditSchema = z.object({
    add: z.array(ItemSchema).optional(),
    remove: z.array(z.string()).optional(),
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
    // the traveler asked for the time this change frees to stay free, so the session stops asking for more sights
    keep_free_time: z.boolean().optional(),
});

// what a tool call returns to the agent
export interface ToolOut {
    text: string;
    error: boolean;
}

// how many times each tool may run in one session; they cap the agent's turns, and so its cost
export interface SessionLimits {
    schedules: number;
    edits: number;
    mealRounds: number;
    finalizes: number;
}
export const DEFAULT_LIMITS: SessionLimits = { schedules: 4, edits: 4, mealRounds: 3, finalizes: 2 };

export interface SessionOptions {
    log?: (m: string) => void;
    signal?: AbortSignal;
    limits?: Partial<SessionLimits>;
    // the plan being changed, if any: the scheduler keeps places on their current days where it can
    previous?: Draft;
    // what that plan was built from, so edit_trip can change it instead of rebuilding the trip
    state?: TripState;
    // refuse meals and the final check while a short shortlist leaves free time. on for the built-in planner; an
    // outside agent over MCP only sees the free time and the sights near it in the report
    requireFull?: boolean;
}

const mealLength = (slot: MealSlotInfo) => (slot.kind === "lunch" ? LUNCH.length : DINNER.length);
const slotKey = (m: MealPick) => `${m.date} ${m.kind}`;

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
        lines.push(...(near.length ? near.map((p) => `    ${placeLine(p, false)} | ${Math.round(haversineKm(slot.center, p) * 1000)} m`) : ["    none listed; find one with web_search and geocode"]));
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
        lines.push(...(places.length ? places.map((p) => `    ${placeLine(p, false)} | ${Math.round(haversineKm(gap.after, p) * 1000)} m`) : ["    none found nearby; search around it or move a sight here"]));
    }
    return `${lines.join("\n")}\n\n`;
}

// what the agent reads after the real check: problems, then each day as it will be shown
export function describeFinal(v: Built, registry: Registry) {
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
    lines.push(`total ${Math.round(t.total)} of budget ${t.budget} (the whole trip: flights ${Math.round(t.flights ?? 0)}, the stay ${Math.round(t.lodging ?? 0)}, meals ${Math.round(t.food ?? 0)})`);
    return lines.join("\n");
}

// what the current trip is made of, for a revision: every sight with its priority and pins, the days' own settings
// and the chosen restaurants
export function describeState(state: TripState, registry: Registry) {
    const name = (id: string, en?: string) => en ?? registry[id]?.name ?? id;
    const pins = (i: ShortlistItem) =>
        [i.day && `day ${i.day}`, i.time && `time ${i.time}`, i.start_after && `start_after ${i.start_after}`, i.not_days?.length && `not_days ${i.not_days.join(",")}`].filter(Boolean).join(", ");
    const lines = [`hotel_place_id ${state.list.hotel_place_id}`, "sights:"];
    for (const i of state.list.items) lines.push(`  ${i.place_id} ${name(i.place_id, i.name_en)} | ${i.priority}${i.meal ? ` ${i.meal} restaurant` : ""} | ${i.duration_min} min${pins(i) ? ` | ${pins(i)}` : ""}`);
    if (state.list.days?.length) lines.push("day settings:", ...state.list.days.map((d) => `  ${d.date}${d.start ? ` start ${d.start}` : ""}${d.end ? ` end ${d.end}` : ""}${d.pace ? ` pace ${d.pace}` : ""}`));
    lines.push("chosen restaurants:", ...state.meals.map((m) => `  ${slotKey(m)}: ${name(m.place_id, m.name_en)}${m.auto ? " (picked by the app)" : ""}`));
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
        const gone = meals.filter((m) => slotKey(m) === key);
        if (!gone.length) problems.push(`no chosen restaurant for ${key}`);
        rejected.push(...gone.map((m) => m.place_id));
        meals = meals.filter((m) => !gone.includes(m));
    }
    return { list: { ...list, items, days }, meals, problems };
}

// at most this many problems from the real check before meals are listed for the agent
const MAX_CHECK_LINES = 12;

// what the real check before meals found, for the agent to fix in the shortlist before choosing restaurants
function describeCheck(ev: Evaluation, rearranged: boolean) {
    const issues = ev.issues.filter((i) => i.code !== "timetable_borrowed").sort((a, b) => Number(b.level === "error") - Number(a.level === "error"));
    const errors = issues.filter((i) => i.level === "error").length;
    const lines = [`real transit check: ${errors} errors, ${issues.length - errors} warnings${rearranged ? "; the days above were arranged again with the real travel times" : ""}`];
    lines.push(...issues.slice(0, MAX_CHECK_LINES).map((i) => `  [${i.level} ${i.code}] ${i.day ?? ""} ${i.message}`));
    if (issues.length > MAX_CHECK_LINES) lines.push(`  and ${issues.length - MAX_CHECK_LINES} more`);
    if (errors) lines.push("Fix errors in the shortlist (closer places, shorter visits, fewer stops on that day) and schedule again if you can; finalize_trip also repairs what it can.");
    return `${lines.join("\n")}\n\n`;
}

const THIN =
    "The shortlist is too short for the trip and leaves free time (see the first problem and the free time list in the last schedule report). Add sights near the free time, extras as nice, with edit_trip (or schedule_trip with the whole shortlist).";

const THIN_REVISION =
    "This change leaves free time the trip has too few sights to fill (see the first problem and the free time list in the last report). Add sights near the free time with edit_trip, extras as nice, as you would when planning. Only if the traveler asked for that time to stay free, call edit_trip with keep_free_time.";

// a session's state as plain json, kept on the trip between an outside agent's tool calls. the final checked
// plan is not part of it: once finalized, the plan itself is saved on the trip and the work is cleared
export interface SessionSnapshot {
    list?: Shortlist;
    scheduled?: ScheduleResult;
    meals: MealPick[];
    rejected?: string[];
    schedules: number;
    edits?: number;
    mealRounds: number;
    finalizes: number;
    // the real travel times the latest schedule was arranged with
    feedback?: SavedTimes;
}

export class PlanSession {
    list?: Shortlist;
    scheduled?: ScheduleResult;
    final?: Built;
    // chosen restaurants, each following the sights it was chosen between across later schedule rounds
    meals: MealPick[] = [];
    // restaurants the traveler turned down, never picked again
    rejected: string[] = [];
    // the real travel times the latest schedule was arranged with; later rounds use the same ones
    feedback?: TravelFeedback;
    schedules = 0;
    edits = 0;
    mealRounds = 0;
    finalizes = 0;
    private readonly limits: SessionLimits;
    private readonly log: (m: string) => void;

    constructor(
        readonly intake: Intake,
        readonly registry: Registry,
        private readonly options: SessionOptions = {},
    ) {
        this.limits = { ...DEFAULT_LIMITS, ...options.limits };
        this.log = options.log ?? (() => {});
        // a revision starts from the plan's own state
        if (options.state) {
            this.list = options.state.list;
            this.meals = options.state.meals;
            this.rejected = [...(options.state.rejected ?? [])];
            this.feedback = fromSaved(options.state.times);
        }
    }

    state(): TripState {
        return { list: this.list!, meals: this.meals, rejected: this.rejected, times: toSaved(this.feedback), ...(this.options.state?.asks ? { asks: this.options.state.asks } : {}) };
    }

    snapshot(): SessionSnapshot {
        return { list: this.list, scheduled: this.scheduled, meals: this.meals, rejected: this.rejected, feedback: toSaved(this.feedback), schedules: this.schedules, edits: this.edits, mealRounds: this.mealRounds, finalizes: this.finalizes };
    }

    static restore(intake: Intake, registry: Registry, saved: SessionSnapshot | null | undefined, options: SessionOptions = {}): PlanSession {
        const session = new PlanSession(intake, registry, options);
        if (!saved) return session;
        session.list = saved.list ?? session.list;
        session.scheduled = saved.scheduled;
        // work saved before restaurants followed their sights kept [slot, item] pairs; those picks are dropped
        session.meals = (saved.meals ?? []).filter((m): m is MealPick => !Array.isArray(m));
        session.rejected = saved.rejected ?? session.rejected;
        if (saved.feedback) session.feedback = fromSaved(saved.feedback);
        session.schedules = saved.schedules ?? 0;
        session.edits = saved.edits ?? 0;
        session.mealRounds = saved.mealRounds ?? 0;
        session.finalizes = saved.finalizes ?? 0;
        return session;
    }

    // the latest schedule report, as the agent read it
    report = "";

    // why meals cannot be chosen now, or null when they can
    mealsBlocked(): string | null {
        if (!this.scheduled || !this.list) return "Call schedule_trip first.";
        if (this.tooThin()) return this.thin();
        if (this.mealRounds >= this.limits.mealRounds) return "No more choose_meals calls are allowed. Call finalize_trip now.";
        return null;
    }

    // a short shortlist that leaves free time must grow before meals and the final check, until the calls run
    // out. revisions too: shortening or removing stops frees time that new sights should fill, unless the
    // traveler asked for it to stay free (edit_trip's keep_free_time)
    private keepFree = false;

    private tooThin() {
        if (!this.options.requireFull || this.keepFree || !this.scheduled || !this.scheduled.pool.short || !this.scheduled.gaps.length) return false;
        // only while the tool the agent is using has calls left, so a run is never stuck
        return this.edits > 0 ? this.edits < this.limits.edits : this.schedules < this.limits.schedules;
    }

    private thin() {
        return this.options.previous ? THIN_REVISION : THIN;
    }

    // arranges the trip with the real times known so far. with `real`, a shortlist big enough for the trip is then
    // checked against real transit before the agent chooses restaurants, so a re-arrangement after the meals,
    // which would move them and waste the agent's picks, is rarely needed
    private async reschedule(real = false) {
        this.scheduled = await schedule(this.intake, this.list!, this.registry, { previous: this.scheduled?.draft ?? this.options.previous, meals: this.meals, feedback: this.feedback });
        // picks that no longer fit anywhere are reported as problems and chosen again
        this.meals = this.scheduled.meals;
        this.log(`scheduled: ${this.scheduled.dropped.length} dropped, ${this.scheduled.problems.length} problems`);
        let checked = "";
        if (real && !this.tooThin()) {
            this.log("checking the days with real transit before meals");
            const c = await checkSchedule(this.intake, this.list!, this.registry, this.scheduled, { meals: this.meals, feedback: this.feedback, log: this.log, signal: this.options.signal });
            this.scheduled = c.result;
            this.meals = c.result.meals;
            this.feedback = c.feedback;
            checked = describeCheck(c.evaluation, c.rearranged);
        }
        const ideas = await gapSuggestions(this.scheduled, this.list!, this.registry, this.log);
        // restaurants are listed only once meals can be chosen: while the trip is too thin they would be looked up
        // and sent for nothing, then listed again after the next round
        const meals = this.tooThin() ? "meal slots: listed once the sights fill the days" : await mealCandidates(this.scheduled, this.registry, this.log);
        this.report = `${this.scheduled.report}\n\n${checked}${describeGaps(ideas)}${meals}`;
        return this.report;
    }

    // arrange a shortlist into days, then check it with real transit once it is big enough; invalid input throws a ZodError
    async scheduleTrip(input: unknown): Promise<ToolOut> {
        if (this.schedules >= this.limits.schedules) return { text: "No more schedule_trip calls are allowed. Choose meals, then call finalize_trip.", error: true };
        this.list = ShortlistSchema.parse(input) as Shortlist;
        this.schedules++;
        this.log(`scheduling ${this.list.items.length} places (round ${this.schedules})`);
        return { text: `${await this.reschedule(true)}\n\nschedule_trip calls left: ${this.limits.schedules - this.schedules}`, error: false };
    }

    // change the trip in place: add, remove or update sights, set a day's start, end or pace, drop restaurants
    async editTrip(input: unknown): Promise<ToolOut> {
        if (!this.list) return { text: "There is no trip to edit yet; call schedule_trip.", error: true };
        if (this.edits >= this.limits.edits) return { text: "No more edit_trip calls are allowed. Choose meals, then call finalize_trip.", error: true };
        this.edits++;
        const edit = EditSchema.parse(input);
        if (edit.keep_free_time) this.keepFree = true;
        const changed = applyEdit(this.list, this.meals, this.rejected, edit, this.registry);
        this.list = changed.list;
        this.meals = changed.meals;
        this.log(`editing the trip (round ${this.edits})`);
        const report = await this.reschedule(true);
        const problems = changed.problems.length ? `not applied:\n${changed.problems.map((p) => `  ${p}`).join("\n")}\n\n` : "";
        return { text: `${problems}${report}\n\nedit_trip calls left: ${this.limits.edits - this.edits}`, error: false };
    }

    // restaurants for meal slots of the latest schedule; picks too far away, closed or already used are rejected
    async chooseMeals(input: unknown): Promise<ToolOut> {
        const scheduled = this.scheduled;
        if (!scheduled || !this.list) return { text: "Call schedule_trip first.", error: true };
        if (this.tooThin()) return { text: this.thin(), error: true };
        if (this.mealRounds >= this.limits.mealRounds) return { text: "No more choose_meals calls are allowed. Call finalize_trip now.", error: true };
        this.mealRounds++;
        const { choices } = MealsSchema.parse(input);
        const rejected: string[] = [];
        const slots = new Map(scheduled.slots.map((s) => [s.key, s]));
        for (const c of choices) {
            const slot = slots.get(c.slot);
            const p = this.registry[c.place_id];
            const usedElsewhere = this.meals.some((m) => slotKey(m) !== c.slot && m.place_id === c.place_id);
            const misfit = slot && p ? mealMisfit(slot, p) : null;
            if (!slot) rejected.push(`${c.slot}: no such meal slot in the latest schedule`);
            else if (!p) rejected.push(`${c.slot}: unknown place id ${c.place_id}; geocode it first`);
            else if (misfit) rejected.push(`${c.slot}: ${misfit}`);
            else if (usedElsewhere) rejected.push(`${c.slot}: ${p.name} is already used for another meal`);
            else {
                // the pick is tied to the sights around it, so it follows them if they move to another day
                this.meals = this.meals.filter((m) => slotKey(m) !== c.slot);
                this.meals.push({ kind: slot.kind, place_id: c.place_id, cost_per_person: c.cost_per_person, name_en: c.name_en, note: c.note, date: slot.date, after: slot.from.id, before: slot.to.id });
            }
        }
        this.log(`meals chosen: ${choices.length - rejected.length} of ${choices.length}`);
        const report = await this.reschedule();
        return { text: `${rejected.length ? `rejected:\n${rejected.map((r) => `  ${r}`).join("\n")}\n\n` : ""}${report}\n\nchoose_meals calls left: ${this.limits.mealRounds - this.mealRounds}`, error: false };
    }

    // the real check against transit timetables, with one reschedule on real travel times and small fixes
    async finalizeTrip(): Promise<ToolOut> {
        if (!this.scheduled || !this.list) return { text: "Call schedule_trip first.", error: true };
        if (this.tooThin()) return { text: this.thin(), error: true };
        if (this.finalizes >= this.limits.finalizes) return { text: "No more finalize_trip calls are allowed. Write your summary for the traveler now.", error: true };
        this.finalizes++;
        this.log("checking the schedule with real transit");
        this.final = await this.build();
        return { text: describeFinal(this.final, this.registry), error: false };
    }

    // the checked plan: the finalized one, or else the latest schedule checked now; undefined if nothing was scheduled
    async result(): Promise<Built | undefined> {
        if (this.final || !this.scheduled || !this.list) return this.final;
        this.log("checking the last schedule with real transit");
        this.final = await this.build();
        return this.final;
    }

    // meals left open get a nearby restaurant, then the real check
    private build() {
        return buildTrip(this.intake, this.state(), this.registry, { previous: this.scheduled!.draft, fillMeals: true, feedback: this.feedback, log: this.log, signal: this.options.signal });
    }
}
