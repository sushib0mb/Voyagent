import { errorResponse, readJson, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { MAX_TRIP_BYTES, TripInputSchema, tripStore } from "@/lib/store";

// the signed-in user's saved trips: GET lists them and the trips shared with them, POST saves a new one

export async function GET(req: Request) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const store = tripStore();
            const [trips, shared] = await Promise.all([store.list(user.id), store.listShared(user.id)]);
            return Response.json({ trips, shared });
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function POST(req: Request) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const input = TripInputSchema.parse(await readJson(req, MAX_TRIP_BYTES));
            return Response.json(await tripStore().create(user.id, input), { status: 201 });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
