import { z } from "zod";
import { ApiError, errorResponse, readJson, withUser } from "@/lib/auth";
import { hashInvite, isInviteToken } from "@/lib/invites";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// an invite link, opened: { token } says which trip it leads to; { token, accept: true } joins it as a viewer and
// answers the trip's id. the token travels in the body, never in a url the server logs

export async function POST(req: Request) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { token, accept } = z.object({ token: z.string(), accept: z.boolean().optional() }).parse(await readJson(req, 2_000));
            if (!isInviteToken(token)) throw new ApiError(404, "this is not a Voyagent invite link; check that it was copied whole");
            const store = tripStore();
            const hash = hashInvite(token);
            if (accept) return Response.json({ tripId: await store.acceptInvite(user, hash) });
            const trip = await store.inviteTrip(hash);
            return Response.json({ title: trip.title, destination: trip.destination, startDate: trip.startDate, own: trip.ownerId === user.id, guest: !!user.anonymous });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
