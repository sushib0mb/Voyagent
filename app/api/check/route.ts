import { evaluatePlan } from "@/lib/checker";
import { admit, errorResponse } from "@/lib/auth";
import { checkLimiter } from "@/lib/limits";
import type { Draft, Intake, Registry } from "@/lib/types";

// a run calls real transit for every leg and can take minutes: up to 5 minutes, the most a Vercel
// Hobby function may run. on a paid plan this can go up to 800
export const maxDuration = 300;

// re-routes and re-checks an edited plan without calling the model. for signed-in users only, guests included
export async function POST(req: Request) {
    let release: () => void;
    try {
        ({ release } = await admit(checkLimiter, req));
    } catch (e) {
        return errorResponse(e);
    }
    try {
        const { intake, draft, registry } = (await req.json()) as { intake: Intake; draft: Draft; registry: Registry };
        const evaluation = await evaluatePlan(intake, draft, registry, { signal: req.signal });
        return Response.json({ evaluation });
    } catch (e) {
        if (req.signal.aborted) return new Response(null, { status: 499 });
        return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    } finally {
        release();
    }
}
