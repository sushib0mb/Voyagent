import { z } from "zod";
import { placeLine } from "./agent";
import { haversineKm, searchPlaces } from "./geo";
import { DINNER, LUNCH } from "./rules";
import { mealMisfit, schedule, type MealSlotInfo, type ScheduleResult } from "./scheduler";
import { minToHhmm } from "./time";
import type { Draft, Intake, Place, Registry, Shortlist, ShortlistItem } from "./types";
import { verify, type Verified } from "./verify";

// the planning tools behind both agents: the built-in Claude planner (lib/planner.ts) and, later, a user's own
// agent over MCP. one session holds the work in progress for one trip: the shortlist, the latest schedule, the
// restaurants picked per meal slot and the final checked plan. the agent decides; this code arranges and checks

// nearby open restaurants listed per meal slot, and how far around the slot to look
const CANDIDATES_PER_SLOT = 6;
const CANDIDATE_RADIUS_M = 700;
// notable sights looked up when a trip starts, so the agent needs fewer search turns
const NOTABLE_KEYWORDS = ["attraction", "museum"];
const NOTABLE_RADIUS_M = 6000;
const MAX_NOTABLE = 25;

export const ItemSchema = z.object({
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
});
export const ShortlistSchema = z.object({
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

// what a tool call returns to the agent
export interface ToolOut {
    text: string;
    error: boolean;
}

// how many times each tool may run in one session; they cap the agent's turns, and so its cost
export interface SessionLimits {
    schedules: number;
    mealRounds: number;
    finalizes: number;
}
export const DEFAULT_LIMITS: SessionLimits = { schedules: 4, mealRounds: 3, finalizes: 2 };

export interface SessionOptions {
    log?: (m: string) => void;
    signal?: AbortSignal;
    limits?: Partial<SessionLimits>;
    // the plan being changed, if any: the scheduler keeps places on their current days where it can
    previous?: Draft;
}

const mealLength = (slot: MealSlotInfo) => (slot.kind === "lunch" ? LUNCH.length : DINNER.length);
const RESTAURANT = /amenity=(restaurant|cafe|pub|food_court)/;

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
        const hits = await searchPlaces(slot.center, "restaurant", CANDIDATE_RADIUS_M).catch(() => []);
        const near = hits
            .filter((p) => RESTAURANT.test(p.kind) || (slot.kind === "lunch" && p.kind === "amenity=fast_food"))
            .filter((p) => mealMisfit(slot, p) === null)
            .slice(0, CANDIDATES_PER_SLOT);
        for (const p of near) registry[p.id] ??= p;
        lines.push(`[${slot.key}] ~${minToHhmm(slot.at)}, ${mealLength(slot)} min, near ${where}; nearby and open:`);
        lines.push(...(near.length ? near.map((p) => `    ${placeLine(p)} | ${Math.round(haversineKm(slot.center, p) * 1000)} m`) : ["    none listed; find one with web_search and geocode"]));
    }
    return `meal slots, choose with choose_meals:\n${lines.join("\n")}`;
}

// well-known sights around the destination from the map data (places with a wikipedia or wikidata link),
// so the agent can shortlist the obvious highlights without spending turns finding them
export async function notableNearby(center: Place, registry: Registry, log: (m: string) => void): Promise<Place[]> {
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
export function describeFinal(v: Verified, registry: Registry) {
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

// a session's state as plain json, kept on the trip between an outside agent's tool calls. the final checked
// plan is not part of it: once finalized, the plan itself is saved on the trip and the work is cleared
export interface SessionSnapshot {
    list?: Shortlist;
    scheduled?: ScheduleResult;
    meals: [string, ShortlistItem][];
    schedules: number;
    mealRounds: number;
    finalizes: number;
}

export class PlanSession {
    list?: Shortlist;
    scheduled?: ScheduleResult;
    final?: Verified;
    // restaurants chosen per meal slot, kept across later schedule rounds
    readonly meals = new Map<string, ShortlistItem>();
    schedules = 0;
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
    }

    snapshot(): SessionSnapshot {
        return { list: this.list, scheduled: this.scheduled, meals: [...this.meals], schedules: this.schedules, mealRounds: this.mealRounds, finalizes: this.finalizes };
    }

    static restore(intake: Intake, registry: Registry, saved: SessionSnapshot | null | undefined, options: SessionOptions = {}): PlanSession {
        const session = new PlanSession(intake, registry, options);
        if (!saved) return session;
        session.list = saved.list;
        session.scheduled = saved.scheduled;
        for (const [key, meal] of saved.meals ?? []) session.meals.set(key, meal);
        session.schedules = saved.schedules ?? 0;
        session.mealRounds = saved.mealRounds ?? 0;
        session.finalizes = saved.finalizes ?? 0;
        return session;
    }

    private async reschedule() {
        this.scheduled = await schedule(this.intake, this.list!, this.registry, { previous: this.scheduled?.draft ?? this.options.previous, fixedMeals: this.meals });
        this.log(`scheduled: ${this.scheduled.dropped.length} dropped, ${this.scheduled.problems.length} problems`);
        return `${this.scheduled.report}\n\n${await mealCandidates(this.scheduled, this.registry, this.log)}`;
    }

    // arrange a shortlist into days with estimated travel times; invalid input throws a ZodError
    async scheduleTrip(input: unknown): Promise<ToolOut> {
        if (this.schedules >= this.limits.schedules) return { text: "No more schedule_trip calls are allowed. Choose meals, then call finalize_trip.", error: true };
        this.list = ShortlistSchema.parse(input) as Shortlist;
        this.schedules++;
        this.log(`scheduling ${this.list.items.length} places (round ${this.schedules})`);
        return { text: `${await this.reschedule()}\n\nschedule_trip calls left: ${this.limits.schedules - this.schedules}`, error: false };
    }

    // restaurants for meal slots of the latest schedule; picks too far away, closed or already used are rejected
    async chooseMeals(input: unknown): Promise<ToolOut> {
        const scheduled = this.scheduled;
        if (!scheduled || !this.list) return { text: "Call schedule_trip first.", error: true };
        if (this.mealRounds >= this.limits.mealRounds) return { text: "No more choose_meals calls are allowed. Call finalize_trip now.", error: true };
        this.mealRounds++;
        const { choices } = MealsSchema.parse(input);
        const rejected: string[] = [];
        const slots = new Map(scheduled.slots.map((s) => [s.key, s]));
        for (const c of choices) {
            const slot = slots.get(c.slot);
            const p = this.registry[c.place_id];
            // only picks for slots that still exist count; an old pick for a slot that moved away
            // must not block the same restaurant elsewhere
            const usedElsewhere = [...this.meals].some(([key, m]) => key !== c.slot && slots.has(key) && m.place_id === c.place_id);
            const misfit = slot && p ? mealMisfit(slot, p) : null;
            if (!slot) rejected.push(`${c.slot}: no such meal slot in the latest schedule`);
            else if (!p) rejected.push(`${c.slot}: unknown place id ${c.place_id}; geocode it first`);
            else if (misfit) rejected.push(`${c.slot}: ${misfit}`);
            else if (usedElsewhere) rejected.push(`${c.slot}: ${p.name} is already used for another meal`);
            else this.meals.set(c.slot, { place_id: c.place_id, priority: "nice", duration_min: mealLength(slot), cost_per_person: c.cost_per_person, meal: slot.kind, name_en: c.name_en, note: c.note });
        }
        this.log(`meals chosen: ${choices.length - rejected.length} of ${choices.length}`);
        const report = await this.reschedule();
        return { text: `${rejected.length ? `rejected:\n${rejected.map((r) => `  ${r}`).join("\n")}\n\n` : ""}${report}\n\nchoose_meals calls left: ${this.limits.mealRounds - this.mealRounds}`, error: false };
    }

    // the real check against transit timetables, with one reschedule on real travel times and small fixes
    async finalizeTrip(): Promise<ToolOut> {
        if (!this.scheduled || !this.list) return { text: "Call schedule_trip first.", error: true };
        if (this.finalizes >= this.limits.finalizes) return { text: "No more finalize_trip calls are allowed. Write your summary for the traveler now.", error: true };
        this.finalizes++;
        this.log("checking the schedule with real transit");
        this.final = await this.verifyLatest();
        return { text: describeFinal(this.final, this.registry), error: false };
    }

    // the checked plan: the finalized one, or else the latest schedule checked now; undefined if nothing was scheduled
    async result(): Promise<Verified | undefined> {
        if (this.final || !this.scheduled || !this.list) return this.final;
        this.log("checking the last schedule with real transit");
        this.final = await this.verifyLatest();
        return this.final;
    }

    private verifyLatest() {
        return verify(this.intake, this.list!, this.scheduled!.draft, this.registry, { log: this.log, meals: this.meals, signal: this.options.signal });
    }
}
