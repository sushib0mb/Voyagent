import { errorResponse, readJson, withUser } from "@/lib/auth";
import { requestToday } from "@/lib/devClock";
import { tripLimiter } from "@/lib/limits";
import { MAX_TRIP_BYTES, TripRenameSchema, TripUpdateSchema, tripStore } from "@/lib/store";

// one saved trip of the signed-in user: GET loads it (?only=version: just its version, for a page checking for
// changes made elsewhere; ?only=head: its title and the user's role, without the plan; ?only=facts: what the
// checklist and the next step need, lib/prepare.ts), PUT saves over the version the client last saw (409 if it
// changed since), DELETE removes it. someone else's trip answers 404, the same as a missing one

export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            const store = tripStore();
            const only = new URL(req.url).searchParams.get("only");
            if (only === "version") return Response.json(await store.version(user.id, id));
            if (only === "head") return Response.json(await store.head(user.id, id));
            if (only === "facts") return Response.json(await store.facts(user.id, id, requestToday(req)));
            return Response.json(await store.get(user.id, id));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function PUT(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            const { version, ...input } = TripUpdateSchema.parse(await readJson(req, MAX_TRIP_BYTES));
            return Response.json(await tripStore().update(user.id, id, version, input));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

// PATCH renames the trip (its owner only); nothing else about it changes
export async function PATCH(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            const { title } = TripRenameSchema.parse(await readJson(req, 10_000));
            await tripStore().rename(user.id, id, title);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            await tripStore().remove(user.id, id);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
