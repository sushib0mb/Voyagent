import { shortlistFromDraft } from "@/lib/scheduler";
import { buildTrip } from "@/lib/trip";
import type { Draft, Intake, Registry, TripState } from "@/lib/types";

// dev only: rebuilds the plan on screen from its state with the scheduler and real transit, no claude call. a plan
// without a state, e.g. an old saved sample, gets one from its days
export async function POST(req: Request) {
    if (process.env.NODE_ENV !== "development") return new Response("not found", { status: 404 });
    const { intake, draft, registry, state } = (await req.json()) as { intake: Intake; draft: Draft; registry: Registry; state?: TripState };
    const from: TripState = state ?? { list: shortlistFromDraft(draft, registry), meals: [] };
    const built = await buildTrip(intake, from, registry, { previous: draft, fillMeals: true, signal: req.signal });
    return Response.json({ draft: built.draft, evaluation: built.evaluation, state: built.state, registry, report: built.scheduled.report, adjustments: built.adjustments });
}
