import { errorResponse, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// revokes one of the signed-in user's agent tokens; an agent using it is refused from its next request

export async function DELETE(req: Request, ctx: RouteContext<"/api/agent-tokens/[id]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            await tripStore().revokeToken(user.id, id);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
