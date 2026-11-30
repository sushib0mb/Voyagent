import { errorResponse, readJson, requireUser, withLimit } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { MAX_TRIP_BYTES, TripInputSchema, tripStore } from "@/lib/store";

// the signed-in user's saved trips: GET lists them, POST saves a new one

export async function GET(req: Request) {
    try {
        return await withLimit(tripLimiter, req, async () => {
            const user = await requireUser(req);
            return Response.json({ trips: await tripStore().list(user.id) });
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function POST(req: Request) {
    try {
        return await withLimit(tripLimiter, req, async () => {
            const user = await requireUser(req);
            const input = TripInputSchema.parse(await readJson(req, MAX_TRIP_BYTES));
            return Response.json(await tripStore().create(user.id, input), { status: 201 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
