import { errorResponse, withUser } from "@/lib/auth";
import { isGuest, makePass } from "@/lib/carry";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// a guest about to sign in to an account asks for a pass to bring their trips along (lib/carry.ts). answers
// how many trips there are, and the pass when there are any

export async function POST(req: Request) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            if (!(await isGuest(user.id))) return Response.json({ trips: 0 });
            const trips = (await tripStore().list(user.id)).length;
            return Response.json(trips ? { trips, pass: makePass(user.id) } : { trips: 0 }, { headers: { "Cache-Control": "no-store" } });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
