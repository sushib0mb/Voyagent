import { beforeEach, describe, expect, it, vi } from "vitest";

// "Report a problem" (/api/reports): who is recorded, what is stored, and the limits. supabase is a stand-in that
// keeps every insert, so nothing is called for real

const getUser = vi.fn();
const inserts: { table: string; row: Record<string, unknown> }[] = [];
let insertError: { code: string; message: string } | null = null;

function from(table: string) {
    let row: Record<string, unknown> = {};
    const builder = {
        insert(r: Record<string, unknown>) {
            row = r;
            return builder;
        },
        select: () => builder,
        single: async () => {
            if (insertError) return { data: null, error: insertError };
            inserts.push({ table, row });
            return { data: { id: `report-${inserts.length}` }, error: null };
        },
    };
    return builder;
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ supabaseConfigured: () => true, supabaseAdmin: () => ({ auth: { getUser }, from }) }));

const { POST } = await import("@/app/api/reports/route");

const TRIP = "0b6c2f1e-9a4d-4c1b-8e2f-3a5b6c7d8e9f";
let address = 0;
// each test comes from its own address, so the per-address limit of one test does not reach the next
const ip = () => `10.0.0.${++address}`;

const report = (over: Record<string, unknown> = {}) => ({
    whatHappened: "The map stayed blank",
    expected: "The day's stops on the map",
    contactEmail: "",
    page: `/trips/${TRIP}/prepare`,
    tripId: TRIP,
    userAgent: "Mozilla/5.0 test",
    reportedAt: "2026-12-11T10:00:00.000Z",
    ...over,
});

const post = (body: unknown, headers: Record<string, string> = {}) =>
    POST(new Request("http://x/api/reports", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));

beforeEach(() => {
    vi.clearAllMocks();
    inserts.length = 0;
    insertError = null;
    getUser.mockImplementation(async (token: string) =>
        token.startsWith("good-") ? { data: { user: { id: token.slice(5), is_anonymous: true } }, error: null } : { data: { user: null }, error: { message: "invalid JWT" } },
    );
});

describe("POST /api/reports", () => {
    it("saves a guest's report with their user id, the page, trip, browser and time", async () => {
        const res = await post(report(), { authorization: "Bearer good-guest-1", "x-forwarded-for": ip() });
        expect(res.status).toBe(201);
        expect(await res.json()).toEqual({ id: "report-1" });
        expect(inserts).toEqual([
            {
                table: "bug_reports",
                row: {
                    user_id: "guest-1",
                    what_happened: "The map stayed blank",
                    expected: "The day's stops on the map",
                    contact_email: null,
                    page: `/trips/${TRIP}/prepare`,
                    trip_id: TRIP,
                    user_agent: "Mozilla/5.0 test",
                    reported_at: "2026-12-11T10:00:00.000Z",
                },
            },
        ]);
    });

    it("takes a report with no sign-in, or a broken one, and records no user", async () => {
        const where = ip();
        expect((await post(report({ contactEmail: "me@example.com" }), { "x-forwarded-for": where })).status).toBe(201);
        expect((await post(report(), { authorization: "Bearer expired", "x-forwarded-for": where })).status).toBe(201);
        expect(inserts.map((i) => i.row.user_id)).toEqual([null, null]);
        expect(inserts[0].row.contact_email).toBe("me@example.com");
    });

    it("refuses an empty report, a bad email, and a page with a query or hash", async () => {
        const where = { "x-forwarded-for": ip() };
        expect((await post(report({ whatHappened: "   " }), where)).status).toBe(400);
        expect((await post(report({ contactEmail: "not an email" }), where)).status).toBe(400);
        expect((await post(report({ page: "/join?token=secret" }), where)).status).toBe(400);
        expect((await post(report({ page: "/account#access_token=x" }), where)).status).toBe(400);
        expect((await post(report({ tripId: "not-a-trip" }), where)).status).toBe(400);
        expect(inserts).toEqual([]);
    });

    it("limits a burst from one visitor, but not another visitor on the same address", async () => {
        const where = ip();
        const as = (id: string) => post(report(), { authorization: `Bearer good-${id}`, "x-forwarded-for": where });
        for (let i = 0; i < 5; i++) expect((await as("busy")).status).toBe(201);
        const limited = await as("busy");
        expect(limited.status).toBe(429);
        expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
        expect((await limited.json()).error).toMatch(/too many reports/);
        expect((await as("someone-else")).status).toBe(201);
        expect(inserts).toHaveLength(6);
    });

    it("limits one address however many guests it makes", async () => {
        const where = ip();
        for (let i = 0; i < 20; i++) expect((await post(report(), { authorization: `Bearer good-new-${i}`, "x-forwarded-for": where })).status).toBe(201);
        expect((await post(report(), { authorization: "Bearer good-new-20", "x-forwarded-for": where })).status).toBe(429);
        // a visitor elsewhere still gets through
        expect((await post(report(), { "x-forwarded-for": ip() })).status).toBe(201);
    });

    it("points at the migration when the table is missing", async () => {
        insertError = { code: "PGRST205", message: "Could not find the table 'public.bug_reports'" };
        const res = await post(report(), { "x-forwarded-for": ip() });
        expect(res.status).toBe(503);
        expect((await res.json()).error).toMatch(/supabase\/migrations/);
    });
});
