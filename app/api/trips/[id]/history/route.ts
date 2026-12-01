import { errorResponse, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// the trip's history, newest first: who added, changed or deleted expenses, and who joined, left or was added.
// for the owner and its members

export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/history">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            return Response.json(await tripStore().listActivity(user.id, id));
        });
    } catch (e) {
        return errorResponse(e);
    }
}
