import { z } from "zod";
import { ApiError, errorResponse, readJson, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { approve, checkAuthorize, deny, oauthEndpoint, originOf } from "@/lib/oauth";
import { tripStore } from "@/lib/store";

// the consent page's two calls (app/oauth/authorize, lib/oauth.ts). GET checks the app's request before anyone
// signs in: which app it is, or why it cannot go on. POST is the signed-in user's answer and returns where the
// browser goes next, back to the app with a code or a refusal

export function GET(req: Request) {
    return oauthEndpoint(req, async () => {
        const check = await checkAuthorize(tripStore(), new URL(req.url).searchParams, originOf(req));
        if (!check.ok) return Response.json({ error: check.message, redirect: check.redirect ?? null }, { headers: { "Cache-Control": "no-store" } });
        const { client, redirectUri } = check.request;
        return Response.json({ clientName: client.name, redirectHost: new URL(redirectUri).host || new URL(redirectUri).protocol }, { headers: { "Cache-Control": "no-store" } });
    });
}

const AnswerSchema = z.object({ query: z.string().max(8000), allow: z.boolean() });

export async function POST(req: Request) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            // a guest's trips live in one browser; an agent should connect to an account that lasts
            if (user.anonymous) throw new ApiError(403, "sign in or create an account first");
            const { query, allow } = AnswerSchema.parse(await readJson(req, 10_000));
            const origin = originOf(req);
            const check = await checkAuthorize(tripStore(), new URLSearchParams(query), origin);
            if (!check.ok) {
                if (check.redirect) return Response.json({ redirect: check.redirect });
                throw new ApiError(400, check.message);
            }
            const redirect = allow ? await approve(tripStore(), user.id, check.request, origin) : deny(check.request, origin);
            return Response.json({ redirect }, { headers: { "Cache-Control": "no-store" } });
        });
    } catch (e) {
        return errorResponse(e);
    }
}
