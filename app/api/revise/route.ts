import { admit, errorResponse } from "@/lib/auth";
import { checkLimiter } from "@/lib/limits";
import { refreshAirports } from "@/lib/agent";
import { demoRequest } from "@/lib/devClock";
import { buildTrip } from "@/lib/trip";
import type { Draft, Intake, Registry, TripState } from "@/lib/types";

// a run calls real transit for every leg and can take minutes: up to 5 minutes, the most a Vercel
// Hobby function may run. on a paid plan this can go up to 800
export const maxDuration = 300;

// rebuilds the plan from an edited trip state without calling the model, e.g. after the traveler removes a stop:
// places keep their days where they can, open meals get a nearby restaurant, then the real transit check.
// for signed-in users only, guests included
export async function POST(req: Request) {
    let release: () => void;
    try {
        ({ release } = await admit(checkLimiter, req));
    } catch (e) {
        return errorResponse(e);
    }
    try {
        // fillSights: a sight was removed, so free time it leaves may take nearby sights (lib/sightFill.ts)
        const body = (await req.json()) as { intake: Intake; state: TripState; registry: Registry; previous?: Draft; airports?: boolean; fillSights?: boolean };
        const { intake, state, previous } = body;
        // the class demo's trip with one of its offered hotels picked: the rebuild recorded ahead (lib/demoHotels.ts)
        if (demoRequest(req) && !body.airports && !body.fillSights) {
            const { demoHotelPick } = await import("@/lib/demoHotels");
            const recorded = await demoHotelPick(intake, state);
            if (recorded) return Response.json(recorded);
        }
        let registry = body.registry;
        let notes: string[] = [];
        // the flights changed: find the airports again, near the trip's base
        const base = registry[state.list.hotel_place_id];
        if (body.airports && base) ({ registry, notes } = await refreshAirports(intake, registry, base));
        const built = await buildTrip(intake, state, registry, { previous, fillMeals: true, fillSights: body.fillSights === true, signal: req.signal });
        // restaurants picked on the server were added to the registry, the page needs them to show the plan
        return Response.json({ draft: built.draft, evaluation: built.evaluation, registry, adjustments: [...notes, ...built.adjustments] });
    } catch (e) {
        if (req.signal.aborted) return new Response(null, { status: 499 });
        return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    } finally {
        release();
    }
}
