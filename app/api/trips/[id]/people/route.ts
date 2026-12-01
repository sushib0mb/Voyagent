import { z } from "zod";
import { errorResponse, readJson, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { PersonNameSchema, tripStore } from "@/lib/store";

// the people on a trip, who expenses are paid by and shared between: GET lists them (owner and members), POST adds
// someone by name (owner)

export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/people">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            return Response.json(await tripStore().listPeople(user, id));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/people">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            const { name } = z.object({ name: PersonNameSchema }).parse(await readJson(req, 2_000));
            return Response.json(await tripStore().addPerson(user.id, id, name), { status: 201 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
