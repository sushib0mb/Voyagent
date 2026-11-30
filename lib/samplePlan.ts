import bangkok from "./samples/bangkok.json";
import boston from "./samples/boston.json";
import tokyo from "./samples/tokyo.json";
import type { Draft, Intake, Registry, TripState } from "./types";

// fixed trips for the dev buttons, checked and routed like a real plan but never sent to claude.
// each one went through the scheduler planner: a shortlist of sights, days arranged by the scheduler, a restaurant
// picked near each meal slot, then the real transit check. place ids, coordinates and hours are real nominatim results

export interface Sample {
    name: string;
    intake: Intake;
    draft: Draft;
    registry: Registry;
    // what the plan was built from, so dev reschedule and remove work like on a real plan
    state?: TripState;
}

// json imports type tuples like bbox as plain arrays, so they need the cast
export const SAMPLES = [tokyo, bangkok, boston] as unknown as Sample[];
