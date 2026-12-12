import { authServerMetadata, CORS, oauthJson, originOf } from "@/lib/oauth";

// some agents look here instead of /.well-known/oauth-authorization-server; the same answer (lib/oauth.ts)
export function GET(req: Request) {
    return oauthJson(authServerMetadata(originOf(req)));
}

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
