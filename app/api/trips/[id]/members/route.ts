import { errorResponse, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// who the trip is shared with, for its owner and its members

export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/members">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            return Response.json(await tripStore().listMembers(user.id, id));
        });
    } catch (e) {
        return errorResponse(e);
    }
}
