import { errorResponse, readJson, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { PaymentInputSchema, tripStore } from "@/lib/store";

// settle-up payments on a trip (migration 0006): GET lists them, POST records that one person paid another (the
// owner and members)

export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/payments">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            return Response.json(await tripStore().listPayments(user.id, id));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/payments">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            const input = PaymentInputSchema.parse(await readJson(req, 2_000));
            return Response.json(await tripStore().recordPayment(user, id, input), { status: 201 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
