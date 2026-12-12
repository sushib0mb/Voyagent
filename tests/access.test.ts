import { beforeEach, describe, expect, it, vi } from "vitest";

// /api/plan and /api/check only run for a signed-in user, and count their limits per user. supabase, the planner
// and the checker are stand-ins, so nothing is called for real

const getUser = vi.fn();
const runPlanner = vi.fn();
const evaluatePlan = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ supabaseConfigured: () => true, supabaseAdmin: () => ({ auth: { getUser } }) }));
vi.mock("@/lib/planner", () => ({ runPlanner }));
vi.mock("@/lib/travelerProfile", () => ({ plannerProfile: async () => "" }));
vi.mock("@/lib/agent", () => ({ runAgent: vi.fn() }));
vi.mock("@/lib/checker", () => ({ evaluatePlan }));

const { ApiError, admit, errorResponse } = await import("@/lib/auth");
const { createLimiter } = await import("@/lib/limits");
const plan = await import("@/app/api/plan/route");
const check = await import("@/app/api/check/route");

const post = (headers: Record<string, string> = {}) => new Request("http://x/api", { method: "POST", headers, body: JSON.stringify({ intake: {} }) });

// supabase accepts "good-<id>" tokens, guests and members alike
beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockImplementation(async (token: string) =>
        token.startsWith("good-") ? { data: { user: { id: token.slice(5), is_anonymous: true } }, error: null } : { data: { user: null }, error: { message: "invalid JWT" } },
    );
    evaluatePlan.mockResolvedValue({ issues: [] });
});

describe.each([
    ["/api/plan", plan.POST, runPlanner],
    ["/api/check", check.POST, evaluatePlan],
])("%s", (_, handler, work) => {
    it("answers 401 without a session or with a bad one, and does no work", async () => {
        expect((await handler(post())).status).toBe(401);
        expect((await handler(post({ authorization: "Bearer forged" }))).status).toBe(401);
        expect(work).not.toHaveBeenCalled();
    });

    it("runs for a guest with a valid session", async () => {
        // the user key header keeps this about sign-in, not about whose key a run uses
        const res = await handler(post({ authorization: "Bearer good-guest", "x-anthropic-key": "sk-ant-test" }));
        expect(res.status).toBe(200);
        await res.text();
        expect(work).toHaveBeenCalledOnce();
    });
});

describe("admit", () => {
    const as = (id: string, ip = "1.1.1.1") => post({ authorization: `Bearer good-${id}`, "x-forwarded-for": ip });
    const db = () => ({ auth: { getUser } }) as never;

    it("counts the limit per user, not per address", async () => {
        const limiter = createLimiter(1, 10);
        (await admit(limiter, as("a"), db)).release();
        // the same user from another address is still over the limit
        const again = await admit(limiter, as("a", "2.2.2.2"), db).catch((e: unknown) => e);
        expect(again).toBeInstanceOf(ApiError);
        const res = errorResponse(again);
        expect(res.status).toBe(429);
        expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
        // another user on the first address is not
        expect((await admit(limiter, as("b"), db)).user.id).toBe("b");
    });

    it("takes no slot for a request that is not signed in", async () => {
        const limiter = createLimiter(1, 1);
        await expect(admit(limiter, post(), db)).rejects.toMatchObject({ status: 401 });
        expect((await admit(limiter, as("a"), db)).user.id).toBe("a");
    });
});
