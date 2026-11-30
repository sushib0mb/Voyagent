import { errorResponse, readJson, requireUser, withLimit } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { MAX_TRIP_BYTES, TripUpdateSchema, tripStore } from "@/lib/store";

// one saved trip of the signed-in user: GET loads it, PUT saves over the version the client last saw (409 if
// it changed since), DELETE removes it. someone else's trip answers 404, the same as a missing one

export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
    try {
        return await withLimit(tripLimiter, req, async () => {
            const user = await requireUser(req);
            const { id } = await ctx.params;
            return Response.json(await tripStore().get(user.id, id));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function PUT(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
    try {
        return await withLimit(tripLimiter, req, async () => {
            const user = await requireUser(req);
            const { id } = await ctx.params;
            const { version, ...input } = TripUpdateSchema.parse(await readJson(req, MAX_TRIP_BYTES));
            return Response.json(await tripStore().update(user.id, id, version, input));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
    try {
        return await withLimit(tripLimiter, req, async () => {
            const user = await requireUser(req);
            const { id } = await ctx.params;
            await tripStore().remove(user.id, id);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
