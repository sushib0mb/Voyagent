import { errorResponse, readJson, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { ExpenseInputSchema, tripStore } from "@/lib/store";

// one expense: PUT replaces its details (the receipt has its own route), DELETE removes it and its receipt

export async function PUT(req: Request, ctx: RouteContext<"/api/trips/[id]/expenses/[expenseId]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, expenseId } = await ctx.params;
            const input = ExpenseInputSchema.parse(await readJson(req, 10_000));
            return Response.json(await tripStore().updateExpense(user.id, id, expenseId, input));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/trips/[id]/expenses/[expenseId]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, expenseId } = await ctx.params;
            await tripStore().removeExpense(user.id, id, expenseId);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
