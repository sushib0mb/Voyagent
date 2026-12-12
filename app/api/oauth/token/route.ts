import { CORS, exchangeCode, oauthEndpoint, oauthJson, readForm } from "@/lib/oauth";
import { tripStore } from "@/lib/store";

// the agent app trades the one-time code from the consent page, plus its PKCE verifier, for an agent token
// (lib/oauth.ts)
export function POST(req: Request) {
    return oauthEndpoint(req, async () => oauthJson(await exchangeCode(tripStore(), await readForm(req))));
}

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
