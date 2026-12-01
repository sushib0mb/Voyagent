import { errorResponse, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// the owner removes a member, or a member leaves the trip (their own id)

export async function DELETE(req: Request, ctx: RouteContext<"/api/trips/[id]/members/[userId]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, userId } = await ctx.params;
            await tripStore().removeMember(user.id, id, userId);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
