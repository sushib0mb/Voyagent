import { admit, errorResponse } from "@/lib/auth";
import { demoRequest } from "@/lib/devClock";
import { hotelOptions } from "@/lib/hotelSearch";
import { checkLimiter } from "@/lib/limits";
import type { Draft, Intake, Registry } from "@/lib/types";

// a few transit requests per candidate, paced by the transit api: usually well under a minute
export const maxDuration = 300;

// three places to stay near the plan's sights, each with its average transit time to them, for the Plan tab's
// "Choose your base" card. free: map search and transit only, no model. signed-in users only, guests included
export async function POST(req: Request) {
    let release: () => void;
    try {
        ({ release } = await admit(checkLimiter, req));
    } catch (e) {
        return errorResponse(e);
    }
    try {
        const { intake, draft, registry } = (await req.json()) as { intake: Intake; draft: Draft; registry: Registry };
        // the class demo's trip: its search recorded ahead (lib/demoHotels.ts), so the card fills at once
        if (demoRequest(req)) {
            const { demoHotelOptions } = await import("@/lib/demoHotels");
            const recorded = await demoHotelOptions(intake, draft);
            if (recorded) return Response.json(recorded);
        }
        return Response.json(await hotelOptions(intake, draft, registry, { signal: req.signal }));
    } catch (e) {
        if (req.signal.aborted) return new Response(null, { status: 499 });
        return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    } finally {
        release();
    }
}
