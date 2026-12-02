import { errorResponse, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// one settle-up payment: PATCH confirms it (only the person who received it, from their own account), DELETE
// undoes it (whoever recorded it, or the owner)

export async function PATCH(req: Request, ctx: RouteContext<"/api/trips/[id]/payments/[paymentId]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, paymentId } = await ctx.params;
            return Response.json(await tripStore().confirmPayment(user, id, paymentId));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/trips/[id]/payments/[paymentId]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, paymentId } = await ctx.params;
            await tripStore().removePayment(user, id, paymentId);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
