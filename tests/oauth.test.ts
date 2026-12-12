import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { approve, authServerMetadata, checkAuthorize, deny, exchangeCode, pkceChallenge, redirectUriProblem, registerClient, resourceMetadata, CODE_TTL_MS } = await import(
    "@/lib/oauth"
);
const { requireAgent } = await import("@/lib/agentTokens");
const { ApiError } = await import("@/lib/auth");
import type { AgentToken, OAuthClient, OAuthCode, Store } from "@/lib/store";

const ORIGIN = "https://voyagent.test";
const USER = "11111111-1111-4111-8111-111111111111";
const CALLBACK = "http://localhost:4567/callback";

// an in-memory stand-in for the store's token and OAuth functions, with the same rules: a code works once and
// only before it expires, and connecting an app again replaces its token
function memoryStore() {
    const clients = new Map<string, OAuthClient>();
    const codes = new Map<string, OAuthCode & { expiresAt: number; used: boolean }>();
    const tokens: (AgentToken & { hash: string; userId: string; clientId?: string; revoked: boolean })[] = [];
    let n = 0;
    const store = {
        async registerClient(name: string, redirectUris: string[]) {
            const id = `2222222${++n}-2222-4222-8222-222222222222`;
            clients.set(id, { id, name, redirectUris });
            return { id, name, redirectUris };
        },
        async oauthClient(id: string) {
            return clients.get(id) ?? null;
        },
        async createCode(userId: string, c: { hash: string; clientId: string; redirectUri: string; challenge: string; expiresAt: Date }) {
            codes.set(c.hash, { userId, clientId: c.clientId, redirectUri: c.redirectUri, challenge: c.challenge, expiresAt: c.expiresAt.getTime(), used: false });
        },
        async useCode(hash: string) {
            const c = codes.get(hash);
            if (!c || c.used || c.expiresAt <= Date.now()) return null;
            c.used = true;
            return { clientId: c.clientId, userId: c.userId, redirectUri: c.redirectUri, challenge: c.challenge };
        },
        async createToken(userId: string, name: string, hash: string, prefix: string, clientId?: string) {
            if (clientId) for (const t of tokens) if (t.userId === userId && t.clientId === clientId) t.revoked = true;
            if (tokens.filter((t) => t.userId === userId && !t.revoked).length >= 10) throw new ApiError(409, "you already have 10 agent tokens");
            const t = { id: `t${++n}`, name, prefix, createdAt: "", lastUsedAt: null, hash, userId, clientId, revoked: false };
            tokens.push(t);
            return t;
        },
        async tokenUser(hash: string) {
            return tokens.find((t) => t.hash === hash && !t.revoked)?.userId ?? null;
        },
    };
    return { store: store as unknown as Store, tokens };
}

// what an agent app does: a random verifier and the challenge made from it
function pkce() {
    const verifier = randomBytes(32).toString("base64url");
    return { verifier, challenge: pkceChallenge(verifier) };
}

function authorizeParams(clientId: string, challenge: string, extra: Record<string, string> = {}) {
    return new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256", state: "xyz", ...extra });
}

// the whole connection, as Claude would make it: register, consent, trade the code
async function connect(store: Store, name = "Claude") {
    const client = await registerClient(store, { client_name: name, redirect_uris: [CALLBACK] });
    const { verifier, challenge } = pkce();
    const check = await checkAuthorize(store, authorizeParams(client.client_id, challenge), ORIGIN);
    if (!check.ok) throw new Error(check.message);
    const back = new URL(await approve(store, USER, check.request, ORIGIN));
    return { client, verifier, back, code: back.searchParams.get("code") ?? "" };
}

const tokenForm = (fields: Record<string, string>) => new URLSearchParams({ grant_type: "authorization_code", redirect_uri: CALLBACK, ...fields });

const failure = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as { code?: string; status?: number });

describe("discovery", () => {
    it("points the MCP server at this site's sign-in and lists the endpoints", () => {
        expect(resourceMetadata(ORIGIN)).toMatchObject({ resource: `${ORIGIN}/api/mcp`, authorization_servers: [ORIGIN] });
        expect(authServerMetadata(ORIGIN)).toMatchObject({
            issuer: ORIGIN,
            authorization_endpoint: `${ORIGIN}/oauth/authorize`,
            token_endpoint: `${ORIGIN}/api/oauth/token`,
            registration_endpoint: `${ORIGIN}/api/oauth/register`,
            code_challenge_methods_supported: ["S256"],
        });
    });
});

describe("redirect addresses", () => {
    it("allows https, http to this computer, and an app's own scheme", () => {
        for (const ok of ["https://claude.ai/api/mcp/auth_callback", "http://localhost:33418/callback", "http://127.0.0.1:9000/cb", "cursor://anysphere.cursor-retrieval/oauth/callback"])
            expect(redirectUriProblem(ok)).toBeNull();
    });

    it("refuses plain http elsewhere, scripts, fragments and nonsense", () => {
        for (const bad of ["http://evil.example/cb", "javascript:alert(1)", "data:text/html,hi", "https://claude.ai/cb#x", "not a url"]) expect(redirectUriProblem(bad)).not.toBeNull();
    });
});

describe("connecting an agent", () => {
    let mem: ReturnType<typeof memoryStore>;
    beforeEach(() => {
        mem = memoryStore();
        vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://supabase.test");
        vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test");
    });
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.useRealTimers();
    });

    it("registers, asks the user, and hands out an agent token that /api/mcp accepts", async () => {
        const { client, verifier, back, code } = await connect(mem.store);
        expect(client).toMatchObject({ client_name: "Claude", token_endpoint_auth_method: "none" });
        expect(back.origin + back.pathname).toBe(CALLBACK);
        expect(back.searchParams.get("state")).toBe("xyz");
        expect(back.searchParams.get("iss")).toBe(ORIGIN);

        const token = await exchangeCode(mem.store, tokenForm({ code, code_verifier: verifier, client_id: client.client_id }));
        expect(token.token_type).toBe("Bearer");
        const req = new Request(`${ORIGIN}/api/mcp`, { headers: { authorization: `Bearer ${token.access_token}` } });
        expect(await requireAgent(req, () => mem.store)).toEqual({ id: USER });
        // named after the app, so the profile page lists "Claude"
        expect(mem.tokens.map((t) => t.name)).toEqual(["Claude"]);
    });

    it("refuses a wrong verifier, and the code is used up by the try", async () => {
        const { client, verifier, code } = await connect(mem.store);
        const wrong = await failure(exchangeCode(mem.store, tokenForm({ code, code_verifier: pkce().verifier, client_id: client.client_id })));
        expect(wrong).toMatchObject({ code: "invalid_grant" });
        const again = await failure(exchangeCode(mem.store, tokenForm({ code, code_verifier: verifier, client_id: client.client_id })));
        expect(again).toMatchObject({ code: "invalid_grant" });
        expect(mem.tokens).toHaveLength(0);
    });

    it("works once per code", async () => {
        const { client, verifier, code } = await connect(mem.store);
        await exchangeCode(mem.store, tokenForm({ code, code_verifier: verifier, client_id: client.client_id }));
        const replay = await failure(exchangeCode(mem.store, tokenForm({ code, code_verifier: verifier, client_id: client.client_id })));
        expect(replay).toMatchObject({ code: "invalid_grant" });
    });

    it("refuses an expired code", async () => {
        vi.useFakeTimers();
        const { client, verifier, code } = await connect(mem.store);
        vi.advanceTimersByTime(CODE_TTL_MS + 1000);
        const late = await failure(exchangeCode(mem.store, tokenForm({ code, code_verifier: verifier, client_id: client.client_id })));
        expect(late).toMatchObject({ code: "invalid_grant" });
    });

    it("refuses a code given to another app or another address", async () => {
        const { verifier, code } = await connect(mem.store);
        const other = await registerClient(mem.store, { client_name: "Other", redirect_uris: [CALLBACK] });
        expect(await failure(exchangeCode(mem.store, tokenForm({ code, code_verifier: verifier, client_id: other.client_id })))).toMatchObject({ code: "invalid_grant" });

        const second = await connect(mem.store);
        const moved = tokenForm({ code: second.code, code_verifier: second.verifier, redirect_uri: "http://localhost:1/elsewhere" });
        expect(await failure(exchangeCode(mem.store, moved))).toMatchObject({ code: "invalid_grant" });
    });

    it("replaces an app's token when it connects again, so tokens never pile up", async () => {
        const first = await connect(mem.store);
        const t1 = await exchangeCode(mem.store, tokenForm({ code: first.code, code_verifier: first.verifier }));
        // the same app (client) asks again
        const { verifier, challenge } = pkce();
        const check = await checkAuthorize(mem.store, authorizeParams(first.client.client_id, challenge), ORIGIN);
        if (!check.ok) throw new Error(check.message);
        const code = new URL(await approve(mem.store, USER, check.request, ORIGIN)).searchParams.get("code") ?? "";
        await exchangeCode(mem.store, tokenForm({ code, code_verifier: verifier }));

        const old = new Request(`${ORIGIN}/api/mcp`, { headers: { authorization: `Bearer ${t1.access_token}` } });
        expect(await failure(requireAgent(old, () => mem.store))).toMatchObject({ status: 401 });
        expect(mem.tokens.filter((t) => !t.revoked)).toHaveLength(1);
    });

    it("sends a refusal back to the app", async () => {
        const client = await registerClient(mem.store, { client_name: "Claude", redirect_uris: [CALLBACK] });
        const check = await checkAuthorize(mem.store, authorizeParams(client.client_id, pkce().challenge), ORIGIN);
        if (!check.ok) throw new Error(check.message);
        const back = new URL(deny(check.request, ORIGIN));
        expect(back.searchParams.get("error")).toBe("access_denied");
        expect(back.searchParams.get("state")).toBe("xyz");
    });

    it("shows the error on the page for an unknown app or an address it did not register, and never redirects there", async () => {
        const unknown = await checkAuthorize(mem.store, authorizeParams("99999999-9999-4999-8999-999999999999", pkce().challenge), ORIGIN);
        expect(unknown).toMatchObject({ ok: false });
        expect(unknown.ok || unknown.redirect).toBeFalsy();

        const client = await registerClient(mem.store, { client_name: "Claude", redirect_uris: [CALLBACK] });
        const elsewhere = await checkAuthorize(mem.store, authorizeParams(client.client_id, pkce().challenge, { redirect_uri: "https://evil.example/cb" }), ORIGIN);
        expect(elsewhere).toMatchObject({ ok: false });
        expect(elsewhere.ok || elsewhere.redirect).toBeFalsy();
    });

    it("sends a request without PKCE back to the app with an error", async () => {
        const client = await registerClient(mem.store, { client_name: "Claude", redirect_uris: [CALLBACK] });
        const params = authorizeParams(client.client_id, "");
        params.delete("code_challenge");
        const check = await checkAuthorize(mem.store, params, ORIGIN);
        expect(check.ok).toBe(false);
        if (check.ok) return;
        expect(new URL(check.redirect ?? "").searchParams.get("error")).toBe("invalid_request");
    });

    it("refuses to register an unsafe address", async () => {
        const e = await failure(registerClient(mem.store, { client_name: "Bad", redirect_uris: ["http://evil.example/cb"] }));
        expect(e).toMatchObject({ code: "invalid_redirect_uri" });
    });
});
