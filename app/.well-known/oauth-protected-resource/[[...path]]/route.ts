import { CORS, oauthJson, originOf, resourceMetadata } from "@/lib/oauth";

// RFC 9728: tells an agent that /api/mcp needs a sign-in and that this site does it (lib/oauth.ts). served at
// /.well-known/oauth-protected-resource and, as clients also ask, with the resource's path after it
export function GET(req: Request) {
    return oauthJson(resourceMetadata(originOf(req)));
}

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
