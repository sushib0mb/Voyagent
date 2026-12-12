import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { makePass, readPass } = await import("@/lib/carry");
const { ApiError } = await import("@/lib/auth");

const GUEST = "11111111-1111-4111-8111-111111111111";
const DAY = 24 * 3600 * 1000;

const rejects = (fn: () => unknown) => {
    try {
        fn();
    } catch (e) {
        expect(e).toBeInstanceOf(ApiError);
        expect((e as InstanceType<typeof ApiError>).status).toBe(400);
        return;
    }
    throw new Error("expected a 400");
};

describe("guest carry pass", () => {
    beforeEach(() => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server-secret-a"));
    afterEach(() => vi.unstubAllEnvs());

    it("gives back the guest id it was made for, for a week", () => {
        const now = Date.UTC(2026, 11, 1);
        const pass = makePass(GUEST, now);
        expect(readPass(pass, now)).toBe(GUEST);
        expect(readPass(pass, now + 6 * DAY)).toBe(GUEST);
        rejects(() => readPass(pass, now + 8 * DAY));
    });

    it("refuses a pass that was changed, cut or signed with another key", () => {
        const pass = makePass(GUEST);
        const [body, sig] = pass.split(".");
        const other = Buffer.from(JSON.stringify({ g: "22222222-2222-4222-8222-222222222222", e: Date.now() + DAY })).toString("base64url");
        rejects(() => readPass(`${other}.${sig}`));
        rejects(() => readPass(body));
        rejects(() => readPass(`${body}.${sig.slice(1)}`));
        rejects(() => readPass("not a pass"));
        vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server-secret-b");
        rejects(() => readPass(pass));
    });
});
