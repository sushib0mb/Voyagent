import { autoMeals } from "./meals";
import { schedule, type ScheduleResult } from "./scheduler";
import type { Draft, Evaluation, Intake, Registry, TripState } from "./types";
import { verify } from "./verify";

// the one way a plan is built from its state: schedule it, fill meals nobody chose a restaurant for, then check it
// against real transit, re-arranging once if needed. planning, revisions, the remove button and the dev buttons
// all end here, so a fix in one place applies to all of them

export interface BuildOptions {
    // the plan being changed: places keep their days where they can
    previous?: Draft;
    // pick restaurants for open meals from nearby places; the planner turns this on once the agent has chosen
    fillMeals?: boolean;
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
    let scheduled = await schedule(intake, state.list, registry, { previous: opts.previous, meals: state.meals });
    const adjustments: string[] = [];
    if (fill && scheduled.slots.some((s) => !s.chosen)) {
        const extra = await fill(scheduled);
        if (extra.length) {
            log(`picked ${extra.length} nearby restaurant${extra.length > 1 ? "s" : ""} for meals left open`);
            adjustments.push(`picked ${extra.map((m) => registry[m.place_id]?.name ?? m.place_id).join(", ")} nearby for meals left open`);
            scheduled = await schedule(intake, state.list, registry, { previous: scheduled.draft, meals: [...scheduled.meals, ...extra] });
        }
    }
    const final = await verify(intake, state.list, scheduled.draft, registry, { meals: scheduled.meals, fillMeals: fill, log, signal: opts.signal });
    const built: TripState = { ...state, meals: final.meals };
    return {
        draft: { ...final.draft, summary: final.draft.summary || state.list.summary, state: built },
        evaluation: final.evaluation,
        state: built,
        scheduled,
        adjustments: [...adjustments, ...final.adjustments],
    };
}
