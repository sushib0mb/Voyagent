import { z } from "zod";
import { ApiError, errorResponse, readJson, withUser } from "@/lib/auth";
import { isGuest, readPass } from "@/lib/carry";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// moves a guest's trips into the signed-in account, with a pass from /api/account/carry

const ClaimSchema = z.object({ pass: z.string().min(1).max(1000) });

export async function POST(req: Request) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const guestId = readPass(ClaimSchema.parse(await readJson(req, 10_000)).pass);
            if (guestId === user.id) return Response.json({ moved: 0 });
            if (await isGuest(user.id)) throw new ApiError(400, "sign in to your account first");
            if (!(await isGuest(guestId))) throw new ApiError(400, "those guest trips now belong to an account of their own");
            return Response.json({ moved: await tripStore().moveTrips(guestId, user.id) });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
