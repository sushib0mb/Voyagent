import { errorResponse, withUser } from "@/lib/auth";
import { newInvite } from "@/lib/invites";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// invite links to view a trip (owner only): GET lists the open ones, POST makes a new one. the link's secret is in
// the POST's answer only; the page turns it into /join/<token>

export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/invites">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            return Response.json(await tripStore().listInvites(user.id, id));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/invites">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id } = await ctx.params;
            const { token, hash, expiresAt } = newInvite();
            const invite = await tripStore().createInvite(user.id, id, hash, expiresAt);
            return Response.json({ ...invite, token }, { status: 201 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
