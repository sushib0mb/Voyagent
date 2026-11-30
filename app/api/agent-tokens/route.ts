import { z } from "zod";
import { newToken } from "@/lib/agentTokens";
import { errorResponse, readJson, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { tripStore } from "@/lib/store";

// the signed-in user's agent tokens: GET lists them (never the tokens themselves), POST creates one and returns
// the token, the only time it is ever shown

const CreateSchema = z.object({ name: z.string().trim().min(1).max(60) });

export async function GET(req: Request) {
    try {
        return await withUser(tripLimiter, req, async (user) => Response.json({ tokens: await tripStore().listTokens(user.id) }));
    } catch (e) {
        return errorResponse(e);
    }
}

export async function POST(req: Request) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { name } = CreateSchema.parse(await readJson(req, 10_000));
            const { token, hash, prefix } = newToken();
            const saved = await tripStore().createToken(user.id, name, hash, prefix);
            return Response.json({ ...saved, token }, { status: 201, headers: { "Cache-Control": "no-store" } });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
