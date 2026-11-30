import { evaluatePlan } from "./checker";
import { autoMeals } from "./meals";
import { schedule, type ScheduleResult, type TravelFeedback } from "./scheduler";
import type { Draft, Evaluation, Intake, MealPick, Registry, SavedTimes, Shortlist, TripState } from "./types";
import { feedbackFrom, verify } from "./verify";

// the one way a plan is built from its state: schedule it, fill meals nobody chose a restaurant for, then check it
// against real transit, re-arranging once if needed. planning, revisions, the remove button and the dev buttons
// all end here, so a fix in one place applies to all of them

export interface BuildOptions {
    // the plan being changed: places keep their days where they can
    previous?: Draft;
    // pick restaurants for open meals from nearby places; the planner turns this on once the agent has chosen
    fillMeals?: boolean;
    // real travel times to arrange the days with; by default the ones saved in the state
    feedback?: TravelFeedback;
    log?: (msg: string) => void;
    signal?: AbortSignal;
}

export interface Built {
    draft: Draft;
    evaluation: Evaluation;
    state: TripState;
    scheduled: ScheduleResult;
    adjustments: string[];
}

export async function buildTrip(intake: Intake, state: TripState, registry: Registry, opts: BuildOptions = {}): Promise<Built> {
    const log = opts.log ?? (() => {});
    const avoid = state.rejected ?? [];
    const fill = opts.fillMeals ? (r: ScheduleResult) => autoMeals(r, registry, avoid) : undefined;
    const feedback = opts.feedback ?? fromSaved(state.times);
    let scheduled = await schedule(intake, state.list, registry, { previous: opts.previous, meals: state.meals, feedback });
    const adjustments: string[] = [];
    if (fill && scheduled.slots.some((s) => !s.chosen)) {
        const extra = await fill(scheduled);
        if (extra.length) {
            log(`picked ${extra.length} nearby restaurant${extra.length > 1 ? "s" : ""} for meals left open`);
            adjustments.push(`picked ${extra.map((m) => registry[m.place_id]?.name ?? m.place_id).join(", ")} nearby for meals left open`);
            scheduled = await schedule(intake, state.list, registry, { previous: scheduled.draft, meals: [...scheduled.meals, ...extra], feedback });
        }
    }
    const final = await verify(intake, state.list, scheduled.draft, registry, { meals: scheduled.meals, fillMeals: fill, log, signal: opts.signal });
    const built: TripState = { ...state, meals: final.meals, times: toSaved(feedback) };
    return {
        draft: { ...final.draft, summary: final.draft.summary || state.list.summary, state: built },
        evaluation: final.evaluation,
        state: built,
        scheduled,
        adjustments: [...adjustments, ...final.adjustments],
    };
}

export const toSaved = (f?: TravelFeedback): SavedTimes | undefined => f && { legs: [...f.legs], transitFactor: f.transitFactor };
export const fromSaved = (t?: SavedTimes): TravelFeedback | undefined => t && { legs: new Map(t.legs), transitFactor: t.transitFactor };

// real times learned so far plus newer ones; a newer measurement of the same leg wins
export function mergeFeedback(old: TravelFeedback | undefined, next: TravelFeedback): TravelFeedback {
    return { legs: new Map([...(old?.legs ?? []), ...next.legs]), transitFactor: next.transitFactor };
}

export interface Checked {
    result: ScheduleResult;
    evaluation: Evaluation;
    // the real times `result` was arranged with. later rounds pass exactly these, so the schedule the meals are
    // chosen for comes out the same again; newer times would shift the days and strand the picks
    feedback?: TravelFeedback;
    rearranged: boolean;
}

// the real check before restaurants are chosen. every leg of the schedule is routed with real transit; if anything
// fails, the days are arranged once more with the real times just measured and checked again. the meal slots the
// agent then fills sit where real transit puts them, and the final check after the restaurants rarely has to move
// anything
export async function checkSchedule(
    intake: Intake,
    list: Shortlist,
    registry: Registry,
    result: ScheduleResult,
    opts: { meals?: MealPick[]; feedback?: TravelFeedback; log?: (msg: string) => void; signal?: AbortSignal } = {},
): Promise<Checked> {
    const log = opts.log ?? (() => {});
    const check = (d: Draft) => evaluatePlan(intake, d, registry, { log, keepApart: list.apart, days: list.days, signal: opts.signal });
    const evaluation = await check(result.draft);
    if (!evaluation.issues.some((i) => i.level === "error")) return { result, evaluation, feedback: opts.feedback, rearranged: false };
    log("arranging the days again with real transit times");
    const feedback = mergeFeedback(opts.feedback, feedbackFrom(evaluation, registry));
    const again = await schedule(intake, list, registry, { previous: result.draft, meals: opts.meals ?? result.meals, feedback });
    return { result: again, evaluation: await check(again.draft), feedback, rearranged: true };
}
