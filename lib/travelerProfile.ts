import "server-only";
import { buildProfile, profileText, type TravelerProfile } from "./profile";
import { tripStore } from "./store";
import type { Intake } from "./types";

// the traveler profile from the user's own saved trips (lib/profile.ts builds it; this only loads them). it is
// background for the planner, so a failure to read it never stops a plan: it is logged and the plan goes on without

const EMPTY: TravelerProfile = { trips: 0, groups: [], likes: [], dislikes: [], lines: [], visited: {}, asks: [], topics: { more: [], less: [] }, summary: { likes: [], skips: [], habits: [] } };

export async function loadProfile(userId: string, opts: { except?: string; today?: string } = {}): Promise<TravelerProfile> {
    try {
        const trips = await tripStore().profileTrips(userId, opts.except);
        return buildProfile(trips, opts.today ?? new Date().toISOString().slice(0, 10));
    } catch (e) {
        console.error("traveler profile:", e instanceof Error ? e.message : e);
        return EMPTY;
    }
}

// what the planner reads with a new trip request, or "" when the earlier trips show nothing worth saying
export async function plannerProfile(userId: string, intake: Intake, opts: { except?: string; today?: string } = {}): Promise<string> {
    try {
        return profileText(await loadProfile(userId, opts), intake);
    } catch (e) {
        console.error("traveler profile:", e instanceof Error ? e.message : e);
        return "";
    }
}
