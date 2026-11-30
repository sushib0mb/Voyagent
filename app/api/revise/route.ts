import { checkLimiter, clientKey, limitedResponse } from "@/lib/limits";
import { buildTrip } from "@/lib/trip";
import type { Draft, Intake, Registry, TripState } from "@/lib/types";

// rebuilds the plan from an edited trip state without calling the model, e.g. after the traveler removes a stop:
// places keep their days where they can, open meals get a nearby restaurant, then the real transit check
export async function POST(req: Request) {
    const slot = checkLimiter.acquire(clientKey(req));
    if (!slot.ok) return limitedResponse(slot.reason, slot.retryAfterS);
    try {
        const { intake, state, registry, previous } = (await req.json()) as { intake: Intake; state: TripState; registry: Registry; previous?: Draft };
        const built = await buildTrip(intake, state, registry, { previous, fillMeals: true, signal: req.signal });
        // restaurants picked on the server were added to the registry, the page needs them to show the plan
        return Response.json({ draft: built.draft, evaluation: built.evaluation, state: built.state, registry, adjustments: built.adjustments });
    } catch (e) {
        if (req.signal.aborted) return new Response(null, { status: 499 });
        return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    } finally {
        slot.release();
    }
}
