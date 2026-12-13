import { CORS, OAuthError, oauthEndpoint, oauthJson, registerClient } from "@/lib/oauth";
import { tripStore } from "@/lib/store";

// RFC 7591: an agent app registers itself before sending the user to sign in (lib/oauth.ts)
export function POST(req: Request) {
    return oauthEndpoint(req, async () => {
        let body: unknown;
        try {
            const text = await req.text();
            if (text.length > 20_000) throw new Error("too large");
            body = JSON.parse(text);
        } catch {
            throw new OAuthError(400, "invalid_client_metadata", "send the client's metadata as json");
        }
        return oauthJson(await registerClient(tripStore(), body), 201);
    });
}

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
