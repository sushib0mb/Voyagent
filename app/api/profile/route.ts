import { errorResponse, withUser } from "@/lib/auth";
import { requestToday } from "@/lib/devClock";
import { tripLimiter } from "@/lib/limits";
import { loadProfile } from "@/lib/travelerProfile";

// what Voyagent has learned about the signed-in traveler from their own saved trips (lib/profile.ts): the lines the
// planner reads with a new trip, and the counts behind them, for the Profile page
export async function GET(req: Request) {
    try {
        return await withUser(tripLimiter, req, async (user) => Response.json(await loadProfile(user.id, { today: requestToday(req) })));
    } catch (e) {
        return errorResponse(e);
    }
}
