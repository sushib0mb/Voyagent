import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { hashToken, newToken } from "./agentTokens";
import { ApiError } from "./auth";
import { addressOf, oauthLimiter } from "./limits";
import type { OAuthClient, Store } from "./store";

// connecting an agent by signing in, so nobody copies a token into a config file. this is the MCP authorization
// flow (OAuth 2.1 with PKCE and dynamic client registration):
//
//   1. the agent calls /api/mcp with no token and gets a 401 pointing at /.well-known/oauth-protected-resource
//   2. that names this site as the authorization server; /.well-known/oauth-authorization-server lists its endpoints
//   3. the agent registers itself (POST /api/oauth/register) and gets a client_id
//   4. it opens /oauth/authorize in the browser; the user signs in and clicks Allow; the browser goes back to the
//      agent's redirect_uri with a one-time code
//   5. the agent trades the code, plus the PKCE verifier only it knows, for a token (POST /api/oauth/token)
//
// the token handed out is an ordinary agent token (lib/agentTokens.ts), so /api/mcp, the limits, "last used" and
// "revoke" on the profile page work the same as for a pasted one. it does not expire; revoking it ends it

export const CODE_TTL_MS = 5 * 60_000;
const CODE_PREFIX = "voc_";

// ---- discovery --------------------------------------------------------------------------------------------

export const mcpUrl = (origin: string) => `${origin}/api/mcp`;

// RFC 9728: what the MCP server is and who signs people in for it
export function resourceMetadata(origin: string) {
    return {
        resource: mcpUrl(origin),
        authorization_servers: [origin],
        bearer_methods_supported: ["header"],
        resource_name: "Voyagent",
    };
}

// RFC 8414: where to register, send the user, and trade the code
export function authServerMetadata(origin: string) {
    return {
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/api/oauth/token`,
        registration_endpoint: `${origin}/api/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code"],
        code_challenge_methods_supported: ["S256"],
        // public clients only: the code is protected by PKCE, not a client secret
        token_endpoint_auth_methods_supported: ["none"],
        authorization_response_iss_parameter_supported: true,
    };
}

// ---- errors -----------------------------------------------------------------------------------------------

// an OAuth error, answered as { error, error_description } the way OAuth clients expect
export class OAuthError extends Error {
    constructor(
        public status: 400 | 401 | 403 | 404 | 409 | 429 | 503,
        public code: string,
        message: string,
    ) {
        super(message);
    }
}

// these endpoints are called by agent apps, some of them running in a browser on another site
export const CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version",
};

export function oauthJson(body: unknown, status = 200): Response {
    return Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });
}

export const oauthError = (e: OAuthError) => oauthJson({ error: e.code, error_description: e.message }, e.status);

// runs an endpoint an app calls without a sign-in: counted per address, and every failure answered as an OAuth
// error (an unexpected one is logged and shown only as server_error)
export async function oauthEndpoint(req: Request, fn: () => Promise<Response>): Promise<Response> {
    const slot = oauthLimiter.acquire(`address:${addressOf(req)}`);
    if (!slot.ok) return oauthJson({ error: "slow_down", error_description: slot.reason }, 429);
    try {
        return await fn();
    } catch (e) {
        if (e instanceof OAuthError) return oauthError(e);
        if (e instanceof ApiError && e.status === 503) return oauthJson({ error: "temporarily_unavailable", error_description: e.message }, 503);
        console.error(e);
        return oauthJson({ error: "server_error", error_description: "something went wrong on the server" }, 500);
    } finally {
        slot.release();
    }
}

// the site's own address, as the request reached it
export const originOf = (req: Request) => new URL(req.url).origin;

// ---- registration -----------------------------------------------------------------------------------------

// schemes a code must never be sent to: they run or read something instead of going to an app
const BLOCKED_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "blob:", "about:", "ftp:", "ws:", "wss:"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

// why a redirect uri is not acceptable, or null when it is: https anywhere, http only back to this computer
// (Claude Code, Codex and other command-line agents listen on a local port), or an app's own scheme (cursor://)
export function redirectUriProblem(uri: string): string | null {
    if (uri.length > 2000) return "the redirect_uri is too long";
    let url: URL;
    try {
        url = new URL(uri);
    } catch {
        return `${uri} is not a valid redirect_uri`;
    }
    if (url.hash) return "a redirect_uri may not have a #fragment";
    if (url.protocol === "https:") return null;
    if (url.protocol === "http:") return LOOPBACK.has(url.hostname) ? null : "an http redirect_uri must go to localhost; use https";
    if (BLOCKED_SCHEMES.has(url.protocol)) return `a ${url.protocol} redirect_uri is not allowed`;
    return null;
}

const RegistrationSchema = z.object({
    redirect_uris: z.array(z.string()).min(1).max(10),
    client_name: z.string().trim().max(100).optional(),
    grant_types: z.array(z.string()).optional(),
    response_types: z.array(z.string()).optional(),
});

// RFC 7591: an agent app registering itself. every client is public (no secret), whatever it asked for
export async function registerClient(store: Store, body: unknown) {
    const parsed = RegistrationSchema.safeParse(body);
    if (!parsed.success) throw new OAuthError(400, "invalid_client_metadata", "send redirect_uris: a list of one to ten addresses");
    const { redirect_uris, client_name, grant_types, response_types } = parsed.data;
    for (const uri of redirect_uris) {
        const problem = redirectUriProblem(uri);
        if (problem) throw new OAuthError(400, "invalid_redirect_uri", problem);
    }
    if (grant_types && !grant_types.includes("authorization_code")) throw new OAuthError(400, "invalid_client_metadata", "only the authorization_code grant is supported");
    if (response_types && !response_types.includes("code")) throw new OAuthError(400, "invalid_client_metadata", "only the code response type is supported");
    const client = await store.registerClient(client_name || "An AI agent", redirect_uris);
    return {
        client_id: client.id,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: client.name,
        redirect_uris: client.redirectUris,
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
    };
}

// ---- the consent page -------------------------------------------------------------------------------------

export interface AuthorizeRequest {
    client: OAuthClient;
    redirectUri: string;
    challenge: string;
    state: string | null;
}

// what the authorize request can lead to: the consent page, an error shown on the page (when the request does not
// name a known app and one of its addresses, sending the browser anywhere would be unsafe), or an error sent back
// to the app
export type AuthorizeCheck = { ok: true; request: AuthorizeRequest } | { ok: false; message: string; redirect?: string };

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

// the address a consent result goes back to: the app's own, with the code or error, the state it sent and who
// answered (iss, so an app talking to several servers can tell them apart)
export function backTo(redirectUri: string, params: Record<string, string | null>, origin: string): string {
    const url = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v !== null) url.searchParams.set(k, v);
    url.searchParams.set("iss", origin);
    return url.toString();
}

export async function checkAuthorize(store: Store, params: URLSearchParams, origin: string): Promise<AuthorizeCheck> {
    const client = await store.oauthClient(params.get("client_id") ?? "");
    if (!client) return { ok: false, message: "This link was made by an app Voyagent does not know. Start connecting again from your app." };
    const redirectUri = params.get("redirect_uri") ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : "");
    if (!client.redirectUris.includes(redirectUri)) return { ok: false, message: "This link would send you somewhere the app did not register. Start connecting again from your app." };

    const state = params.get("state");
    const fail = (code: string, description: string): AuthorizeCheck => ({
        ok: false,
        message: description,
        redirect: backTo(redirectUri, { error: code, error_description: description, state }, origin),
    });
    if (params.get("response_type") !== "code") return fail("unsupported_response_type", "only response_type=code is supported");
    const challenge = params.get("code_challenge") ?? "";
    if (!CHALLENGE.test(challenge)) return fail("invalid_request", "a code_challenge (PKCE) is required");
    if ((params.get("code_challenge_method") ?? "plain") !== "S256") return fail("invalid_request", "code_challenge_method must be S256");
    return { ok: true, request: { client, redirectUri, challenge, state } };
}

// the user said yes: a one-time code, kept by its hash, and the address that hands it to the app
export async function approve(store: Store, userId: string, request: AuthorizeRequest, origin: string): Promise<string> {
    const code = CODE_PREFIX + randomBytes(32).toString("base64url");
    await store.createCode(userId, {
        hash: hashToken(code),
        clientId: request.client.id,
        redirectUri: request.redirectUri,
        challenge: request.challenge,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
    });
    return backTo(request.redirectUri, { code, state: request.state }, origin);
}

// the user said no
export const deny = (request: AuthorizeRequest, origin: string) =>
    backTo(request.redirectUri, { error: "access_denied", error_description: "the user did not allow access", state: request.state }, origin);

// ---- the token ----------------------------------------------------------------------------------------------

// RFC 7636: base64url(sha256(verifier)), the challenge the app sent at the start
export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

function sameText(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}

// the app trades its code and the PKCE verifier for an agent token. a code is used up by the first try, right or
// wrong, so a stolen one is useless twice over: it needs the verifier, and it works once
export async function exchangeCode(store: Store, form: URLSearchParams) {
    const grant = form.get("grant_type");
    if (grant !== "authorization_code") throw new OAuthError(400, "unsupported_grant_type", "only grant_type=authorization_code is supported");
    const code = form.get("code") ?? "";
    const verifier = form.get("code_verifier") ?? "";
    if (!code.startsWith(CODE_PREFIX)) throw new OAuthError(400, "invalid_grant", "the code is missing or not a Voyagent code");
    if (!VERIFIER.test(verifier)) throw new OAuthError(400, "invalid_request", "a code_verifier (PKCE) is required");

    const used = await store.useCode(hashToken(code));
    if (!used) throw new OAuthError(400, "invalid_grant", "the code is unknown, already used or expired; connect again");
    const clientId = form.get("client_id");
    if (clientId && clientId !== used.clientId) throw new OAuthError(400, "invalid_grant", "the code was given to a different app");
    if ((form.get("redirect_uri") ?? used.redirectUri) !== used.redirectUri) throw new OAuthError(400, "invalid_grant", "the redirect_uri does not match the one the code was sent to");
    if (!sameText(pkceChallenge(verifier), used.challenge)) throw new OAuthError(400, "invalid_grant", "the code_verifier does not match the code_challenge");

    const client = await store.oauthClient(used.clientId);
    const { token, hash, prefix } = newToken();
    try {
        await store.createToken(used.userId, (client?.name ?? "An AI agent").slice(0, 60), hash, prefix, used.clientId);
    } catch (e) {
        // too many tokens: the user has to revoke one; nothing the app can retry
        if (e instanceof ApiError && e.status === 409) throw new OAuthError(400, "invalid_grant", e.message);
        throw e;
    }
    return { access_token: token, token_type: "Bearer" };
}

// the token request's body: a form, as OAuth says, or json, which some clients send
export async function readForm(req: Request): Promise<URLSearchParams> {
    const text = await req.text();
    if (text.length > 20_000) throw new OAuthError(400, "invalid_request", "the request is too large");
    if ((req.headers.get("content-type") ?? "").includes("application/json")) {
        try {
            const body = JSON.parse(text) as Record<string, unknown>;
            return new URLSearchParams(Object.entries(body).filter((e): e is [string, string] => typeof e[1] === "string"));
        } catch {
            throw new OAuthError(400, "invalid_request", "the request body is not json");
        }
    }
    return new URLSearchParams(text);
}
