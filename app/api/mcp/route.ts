import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { requireAgent } from "@/lib/agentTokens";
import { ApiError, errorResponse } from "@/lib/auth";
import { agentLimiter } from "@/lib/limits";
import { createMcpServer } from "@/lib/mcp/server";
import { originOf } from "@/lib/oauth";
import { tripStore } from "@/lib/store";

// Voyagent's MCP server over Streamable HTTP, for the user's own agent. stateless: every request carries the
// user's agent token and gets a fresh server, so any server instance can answer it. what an agent is working
// on between calls is kept on the trip itself (lib/mcp/server.ts). being stateless, a request never sees the
// client's initialize, so start_trip asks its questions in its reply rather than by elicitation, which needs a
// session (BRANCH_NOTES.md, structured MCP)

// the final check runs real transit lookups for every leg and can take a few minutes
export const maxDuration = 300;

async function handle(req: Request): Promise<Response> {
    let release: () => void;
    let userId: string;
    try {
        userId = (await requireAgent(req, tripStore)).id;
        const slot = agentLimiter.acquire(userId);
        if (!slot.ok) throw new ApiError(429, slot.reason, { retryAfterS: slot.retryAfterS });
        release = slot.release;
    } catch (e) {
        const res = errorResponse(e);
        // MCP clients look for this header to tell a sign-in problem from a broken server, and follow
        // resource_metadata to connect by signing in (lib/oauth.ts). error= only when a token was sent and refused
        if (res.status === 401) {
            const metadata = `${originOf(req)}/.well-known/oauth-protected-resource/api/mcp`;
            const refused = req.headers.has("authorization") ? ', error="invalid_token"' : "";
            res.headers.set("WWW-Authenticate", `Bearer realm="voyagent"${refused}, resource_metadata="${metadata}"`);
            res.headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
        }
        return res;
    }
    try {
        const server = createMcpServer(userId, tripStore);
        // json responses instead of an event stream: each tool call is answered once, when it is done
        const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        await server.connect(transport);
        return await transport.handleRequest(req);
    } catch (e) {
        return errorResponse(e);
    } finally {
        release();
    }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
