import { errorResponse, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// turns an invite link off (owner only); people who already joined stay members

export async function DELETE(req: Request, ctx: RouteContext<"/api/trips/[id]/invites/[inviteId]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, inviteId } = await ctx.params;
            await tripStore().revokeInvite(user.id, id, inviteId);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
