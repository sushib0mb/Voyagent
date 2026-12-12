import bangkok from "./samples/bangkok.json";
import boston from "./samples/boston.json";
import tokyo from "./samples/tokyo.json";
import vegasSf from "./samples/vegas-sf.json";
import romeFlorence from "./samples/rome-florence.json";
import type { Draft, Intake, Registry, TripState } from "./types";

// fixed trips for the public sample page and the dev buttons, checked and routed like a real plan but never sent to claude.
// each one went through the scheduler planner: a shortlist of sights, days arranged by the scheduler, a restaurant
// picked near each meal slot, then the real transit check. place ids, coordinates and hours are real nominatim results

export interface Sample {
    name: string;
    intake: Intake;
    draft: Draft;
    registry: Registry;
    // older sample files keep what the plan was built from beside the draft instead of in it
    state?: TripState;
}

// json imports type tuples like bbox as plain arrays, so they need the cast. the state goes in the draft, where
// saved trips keep it, so removing a stop rebuilds the days like on a real plan
export const SAMPLES: Sample[] = ([tokyo, bangkok, boston, vegasSf, romeFlorence] as unknown as Sample[]).map((s) => ({ ...s, draft: { ...s.draft, state: s.draft.state ?? s.state } }));
