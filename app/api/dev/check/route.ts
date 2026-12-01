import { evaluatePlan } from "@/lib/checker";
import type { Draft, Intake, Registry } from "@/lib/types";

// dev only: checks a plan against real transit without signing in, so samples can be shown on /dev when this
// machine has no supabase. production answers 404
export async function POST(req: Request) {
    if (process.env.NODE_ENV !== "development") return new Response("not found", { status: 404 });
    const { intake, draft, registry } = (await req.json()) as { intake: Intake; draft: Draft; registry: Registry };
    const evaluation = await evaluatePlan(intake, draft, registry, { signal: req.signal });
    return Response.json({ evaluation });
}
