import { errorResponse, readJson, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { ExpenseInputSchema, tripStore } from "@/lib/store";

// what the signed-in user spent on one of their trips: GET lists it (with short-lived receipt links), POST adds
// one. someone else's trip answers 404, the same as a missing one

export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/expenses">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            return Response.json(await tripStore().listExpenses(user.id, id));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/expenses">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            const input = ExpenseInputSchema.parse(await readJson(req, 10_000));
            return Response.json(await tripStore().createExpense(user.id, id, input), { status: 201 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
