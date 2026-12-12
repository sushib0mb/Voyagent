import { shortlistFromDraft } from "@/lib/scheduler";
import { buildTrip } from "@/lib/trip";
import type { Draft, Intake, Registry, TripState } from "@/lib/types";

// dev only: rebuilds a plan from its state with the scheduler and real transit, no claude call. a plan without
// a state, e.g. an old saved trip, gets one from its days
export async function POST(req: Request) {
    if (process.env.NODE_ENV !== "development") return new Response("not found", { status: 404 });
    const { intake, draft, registry } = (await req.json()) as { intake: Intake; draft: Draft; registry: Registry };
    const from: TripState = draft.state ?? { list: shortlistFromDraft(draft, registry), meals: [] };
    const built = await buildTrip(intake, from, registry, { previous: draft, fillMeals: true, signal: req.signal });
    return Response.json({ draft: built.draft, evaluation: built.evaluation, registry, report: built.scheduled.report, adjustments: built.adjustments });
}
