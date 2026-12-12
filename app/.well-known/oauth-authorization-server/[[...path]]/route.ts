import { authServerMetadata, CORS, oauthJson, originOf } from "@/lib/oauth";

// RFC 8414: where an agent registers, sends the user to sign in, and trades the code (lib/oauth.ts)
export function GET(req: Request) {
    return oauthJson(authServerMetadata(originOf(req)));
}

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
