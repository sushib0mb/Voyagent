import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// a user's own api key: read from the request, used for their run only, and never sent back. supabase and the
// planner are stand-ins and no request reaches anthropic

const runPlanner = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
    supabaseConfigured: () => true,
    supabaseAdmin: () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) } }),
}));
vi.mock("@/lib/planner", () => ({ runPlanner }));
vi.mock("@/lib/travelerProfile", () => ({ plannerProfile: async () => "" }));

const { KEY_HEADER, NEEDS_OWN_KEY, chooseKey, readUserKey, redact, serverKeys } = await import("@/lib/apiKey");
const { callModel, modelClient } = await import("@/lib/agent");
const { POST } = await import("@/app/api/plan/route");

const KEY = "sk-ant-test-not-a-real-key";
const request = (key?: string) =>
    new Request("http://x/api/plan", { method: "POST", headers: { authorization: "Bearer t", ...(key === undefined ? {} : { [KEY_HEADER]: key }) }, body: JSON.stringify({ intake: {} }) });

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe("readUserKey", () => {
    it("tells apart no key, a key, and something that cannot be one", () => {
        expect(readUserKey(request())).toBeNull();
        expect(readUserKey(request("   "))).toBeNull();
        expect(readUserKey(request(` ${KEY} `))).toBe(KEY);
        expect(readUserKey(request("two words"))).toBeUndefined();
        expect(readUserKey(request("k".repeat(301)))).toBeUndefined();
    });
});

describe("serverKeys", () => {
    it("requires the user's key for anything but an explicit off, so a typo fails safe", () => {
        for (const on of ["true", "TRUE", "1", "yes", "ture"]) expect(serverKeys({ REQUIRE_USER_KEY: on }).requireUserKey).toBe(true);
        for (const off of [undefined, "", "false", "0", "no", "off"]) expect(serverKeys({ REQUIRE_USER_KEY: off }).requireUserKey).toBe(false);
        expect(serverKeys({ ANTHROPIC_API_KEY: "x" }).hasServerKey).toBe(true);
        expect(serverKeys({}).hasServerKey).toBe(false);
    });
});

describe("chooseKey", () => {
    it("uses the user's key when there is one, whatever the server has", () => {
        for (const requireUserKey of [true, false]) {
            expect(chooseKey(KEY, { requireUserKey, hasServerKey: true })).toEqual({ ok: true, userKey: KEY });
        }
    });

    it("never spends the owner's key when the user's own is required", () => {
        expect(chooseKey(null, { requireUserKey: true, hasServerKey: true })).toEqual({ ok: false, status: 403, reason: NEEDS_OWN_KEY });
    });

    it("falls back to the server's key when that is allowed and set", () => {
        expect(chooseKey(null, { requireUserKey: false, hasServerKey: true })).toEqual({ ok: true });
    });

    it("refuses when there is no key anywhere", () => {
        expect(chooseKey(null, { requireUserKey: false, hasServerKey: false })).toMatchObject({ ok: false, status: 503 });
    });
});

describe("modelClient", () => {
    it("builds a client from the user's key alone: no owner token, no redirected base url", () => {
        vi.stubEnv("ANTHROPIC_API_KEY", "owner-key");
        vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "owner-token");
        vi.stubEnv("ANTHROPIC_BASE_URL", "https://proxy.example.com");
        const client = modelClient(KEY);
        expect(client.apiKey).toBe(KEY);
        expect(client.authToken).toBeNull();
        expect(client.baseURL).toBe("https://api.anthropic.com");
        // not shared between runs
        expect(modelClient(KEY)).not.toBe(client);
    });
});

describe("a run on the user's key", () => {
    it("sends that key as its only credential, to anthropic", async () => {
        vi.stubEnv("ANTHROPIC_API_KEY", "owner-key");
        vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "owner-token");
        let url = "";
        let headers = new Headers();
        // a stand-in for the network: records the request and rejects the key, as anthropic would
        vi.stubGlobal("fetch", async (input: unknown, init: RequestInit) => {
            url = String(input);
            headers = new Headers(init.headers);
            return Response.json({ type: "error", error: { type: "authentication_error", message: "invalid key" } }, { status: 401 });
        });
        await expect(callModel(modelClient(KEY), "s", [], [{ role: "user", content: "x" }])).rejects.toThrow(/Claude API 401: invalid key .*rejected/);
        expect(url).toMatch(/^https:\/\/api\.anthropic\.com\//);
        // this sdk version sends api keys as a bearer token
        expect(headers.get("authorization") ?? headers.get("x-api-key")).toContain(KEY);
        expect(JSON.stringify([...headers])).not.toMatch(/owner-/);
        vi.unstubAllGlobals();
    });
});

describe("/api/plan", () => {
    it("hands the user's key to the run", async () => {
        const res = await POST(request(KEY));
        await res.text();
        expect(runPlanner.mock.calls[0][4]).toBe(KEY);
    });

    it("never sends the key back, even when an error quotes it", async () => {
        runPlanner.mockImplementation(async (_intake, emit) => {
            emit({ type: "log", msg: `using ${KEY}` });
            throw new Error(`header rejected: ${KEY}`);
        });
        const spies = (["log", "warn", "error"] as const).map((m) => vi.spyOn(console, m));
        const text = await (await POST(request(KEY))).text();
        expect(text).not.toContain(KEY);
        expect(text).toContain("[your API key]");
        for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    });

    it("answers 400 for a malformed key and 403 when a required key is missing, without running", async () => {
        const bad = await POST(request("not a key"));
        expect(bad.status).toBe(400);
        expect(await bad.text()).not.toContain("not a key");
        vi.stubEnv("REQUIRE_USER_KEY", "true");
        const none = await POST(request());
        expect(none.status).toBe(403);
        expect(runPlanner).not.toHaveBeenCalled();
    });

    it("redacts only when there is a key", () => {
        expect(redact("a b", undefined)).toBe("a b");
    });
});
