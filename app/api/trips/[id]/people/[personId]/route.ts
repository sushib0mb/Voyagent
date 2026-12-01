import { z } from "zod";
import { errorResponse, readJson, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { PersonNameSchema, tripStore } from "@/lib/store";

// one person on a trip (owner only): PUT renames them, DELETE takes them off the list when no expense names them

export async function PUT(req: Request, ctx: RouteContext<"/api/trips/[id]/people/[personId]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, personId } = await ctx.params;
            const { name } = z.object({ name: PersonNameSchema }).parse(await readJson(req, 2_000));
            await tripStore().renamePerson(user.id, id, personId, name);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/trips/[id]/people/[personId]">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, personId } = await ctx.params;
            await tripStore().removePerson(user.id, id, personId);
            return new Response(null, { status: 204 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
