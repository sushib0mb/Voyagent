import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { ApiError, createUserCache, errorResponse, readJson, requireUser } = await import("@/lib/auth");
const { createStore, TripInputSchema } = await import("@/lib/store");
const { draft, intake, registry, MFA } = await import("./fixtures");

type Result = { data: unknown; error: unknown };

// a stand-in for the supabase client: every query records its calls, and awaiting one returns the next
// scripted result
function fakeDb(results: Result[] = []) {
    const queries: { table: string; calls: [string, ...unknown[]][] }[] = [];
    const getUser = vi.fn();
    const db = {
        from(table: string) {
            const query = { table, calls: [] as [string, ...unknown[]][] };
            queries.push(query);
            const builder: unknown = new Proxy(
                {},
                {
                    get(_, prop: string) {
                        if (prop === "then") {
                            const result = results.shift() ?? { data: null, error: null };
                            return (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
                        }
                        return (...args: unknown[]) => {
                            query.calls.push([prop, ...args]);
                            return builder;
                        };
                    },
                },
            );
            return builder;
        },
        auth: { getUser },
    };
    return { db: db as unknown as SupabaseClient, queries, getUser };
}

const filters = (q: { calls: [string, ...unknown[]][] }) => q.calls.filter((c) => c[0] === "eq").map((c) => [c[1], c[2]]);

const USER = "11111111-1111-4111-8111-111111111111";
const TRIP = "22222222-2222-4222-8222-222222222222";

const input = () =>
    TripInputSchema.parse({
        intake: intake(),
        draft: draft([{ date: "2027-01-15", stops: [{ place_id: MFA.id, duration_min: 60, cost_per_person: 0 }] }]),
        evaluation: { days: [{ date: "2027-01-15", stops: [], legs: [] }], issues: [], totals: { total: 0 }, timezone: "America/New_York", transitCalls: 0 },
        registry: registry(),
    });

const rejectsWith = async (p: Promise<unknown>, status: number) => {
    const e = await p.catch((err: unknown) => err);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as InstanceType<typeof ApiError>).status).toBe(status);
    return e as InstanceType<typeof ApiError>;
};

describe("trip store", () => {
    it("lists only the user's trips, newest first", async () => {
        const { db, queries } = fakeDb([{ data: [{ id: TRIP, title: "Boston, 2027-01-15", version: 2, updated_at: "2027-01-01T00:00:00Z", intake: intake() }], error: null }]);
        const trips = await createStore(db).list(USER);
        expect(filters(queries[0])).toEqual([["user_id", USER]]);
        expect(trips[0]).toMatchObject({ id: TRIP, version: 2, destination: "Boston", startDate: "2027-01-15", nights: 1 });
    });

    it("loads a trip for its owner or a member, and answers 404 for anyone else's or a malformed id", async () => {
        const OTHER = "33333333-3333-4333-8333-333333333333";
        const row = { id: TRIP, title: "t", version: 2, updated_at: "now", intake: {}, draft: {}, evaluation: {}, registry: {} };
        // the owner
        const own = fakeDb([{ data: { user_id: USER }, error: null }, { data: row, error: null }]);
        expect((await createStore(own.db).get(USER, TRIP)).role).toBe("owner");
        // a member of someone else's trip. the trip is read while membership is checked: owner, plan, member row
        const shared = fakeDb([{ data: { user_id: OTHER }, error: null }, { data: row, error: null }, { data: { role: "viewer" }, error: null }]);
        expect((await createStore(shared.db).get(USER, TRIP)).role).toBe("viewer");
        expect(shared.queries[2].table).toBe("trip_members");
        expect(filters(shared.queries[2])).toEqual([
            ["trip_id", TRIP],
            ["user_id", USER],
        ]);
        // anyone else: the plan may have been read alongside, but it never comes back
        const theirs = fakeDb([{ data: { user_id: OTHER }, error: null }, { data: row, error: null }, { data: null, error: null }]);
        await rejectsWith(createStore(theirs.db).get(USER, TRIP), 404);
        await rejectsWith(createStore(fakeDb([{ data: null, error: null }, { data: row, error: null }]).db).get(USER, TRIP), 404);
        const none = fakeDb();
        await rejectsWith(createStore(none.db).get(USER, "not-a-uuid"), 404);
        // a malformed id never reaches the database
        expect(none.queries).toHaveLength(0);
    });

    it("reads the checklist's facts without the plan or receipt links, and settles who owes whom", async () => {
        const SAM = "p-sam";
        const ALEX = "p-alex";
        const { db, queries } = fakeDb([
            { data: { user_id: USER }, error: null },
            {
                data: {
                    intake: intake(),
                    issues: [{ level: "error", code: "no_dinner", day: "2027-01-15", message: "no dinner stop" }, { level: "warning", code: "lunch_time", message: "late lunch" }],
                    timezone: "America/New_York",
                    days: draft([{ date: "2027-01-15", stops: [{ place_id: MFA.id, duration_min: 120, cost_per_person: 30 }, { place_id: "cafe", duration_min: 60, cost_per_person: 20, meal: "lunch" }] }]).days,
                    base: "hotel",
                    registry: registry(),
                },
                error: null,
            },
            { data: [{ id: ALEX, name: "Alex", user_id: USER }, { id: SAM, name: "Sam", user_id: null }], error: null },
            { data: null, error: null, count: 1 } as Result,
            { data: [{ amount: "80", currency: "usd", day: "2027-01-15", paid_by: ALEX, shared_with: null }], error: null },
        ]);
        const f = await createStore(db).facts(USER, TRIP);
        // never the whole plan or the evaluation (its legs carry route geometry): only the days' stops and the places,
        // reduced on the server to the plan's sights
        const columns = String(queries[1].calls.find((c) => c[0] === "select")![1]).split(",").map((c) => c.trim());
        expect(columns).not.toContain("draft");
        expect(columns).not.toContain("evaluation");
        expect(f.sights).toEqual([{ id: MFA.id, name: "Museum of Fine Arts", day: "2027-01-15", kind: "tourism=museum" }]);
        expect(f).toMatchObject({ destination: "Boston", timezone: "America/New_York", lat: 42.3503 });
        expect(queries[4].calls.find((c) => c[0] === "select")![1]).not.toMatch(/receipt/);
        expect(f).toMatchObject({ role: "owner", startDate: "2027-01-15", problems: [{ code: "no_dinner", day: "2027-01-15", message: "no dinner stop" }], people: 2, members: 1, expenses: 1 });
        expect(f.payments).toEqual([{ from: "Sam", to: "Alex", amount: 40 }]);
    });

    it("takes a pretend today for the checklist when development passes one", async () => {
        const { db } = fakeDb([{ data: { user_id: USER }, error: null }, { data: { intake: intake(), issues: [], timezone: "America/New_York" }, error: null }]);
        expect((await createStore(db).facts(USER, TRIP, "2027-01-16")).today).toBe("2027-01-16");
    });

    it("creates a trip owned by the user, titled after the destination", async () => {
        const { db, queries } = fakeDb([{ data: { id: TRIP, version: 1, updated_at: "now" }, error: null }]);
        const result = await createStore(db).create(USER, input());
        const row = queries[0].calls.find((c) => c[0] === "insert")![1] as Record<string, unknown>;
        expect(row.user_id).toBe(USER);
        expect(row.title).toBe("Boston");
        expect(row.version).toBe(1);
        expect(result).toEqual({ id: TRIP, version: 1, updatedAt: "now" });
    });

    it("updates only over the version the client saw, and bumps it", async () => {
        const { db, queries } = fakeDb([{ data: { id: TRIP, version: 4, updated_at: "now" }, error: null }]);
        const result = await createStore(db).update(USER, TRIP, 3, input());
        expect(filters(queries[0])).toEqual([
            ["user_id", USER],
            ["id", TRIP],
            ["version", 3],
        ]);
        expect((queries[0].calls.find((c) => c[0] === "update")![1] as { version: number }).version).toBe(4);
        expect(result.version).toBe(4);
    });

    it("answers 409 with the current version when someone saved in between", async () => {
        const { db, queries } = fakeDb([
            { data: null, error: null },
            { data: { version: 5 }, error: null },
        ]);
        const e = await rejectsWith(createStore(db).update(USER, TRIP, 3, input()), 409);
        expect(e.extra).toEqual({ version: 5 });
        // the follow-up lookup is scoped to the user too
        expect(filters(queries[1])).toEqual([
            ["user_id", USER],
            ["id", TRIP],
        ]);
    });

    it("answers 404 when the trip to update or delete is gone", async () => {
        const gone = fakeDb([
            { data: null, error: null },
            { data: null, error: null },
        ]);
        await rejectsWith(createStore(gone.db).update(USER, TRIP, 1, input()), 404);
        // the first query looks up the trip's receipt photos, the second deletes it
        const none = fakeDb([
            { data: [], error: null },
            { data: [], error: null },
        ]);
        await rejectsWith(createStore(none.db).remove(USER, TRIP), 404);
        expect(filters(none.queries[1])).toEqual([
            ["user_id", USER],
            ["id", TRIP],
        ]);
    });

    it("says how to fix a database without the tables, and hides other database errors", async () => {
        const missing = fakeDb([{ data: null, error: { code: "PGRST205", message: "Could not find the table" } }]);
        const e = await rejectsWith(createStore(missing.db).list(USER), 503);
        expect(e.message).toMatch(/SQL Editor/);
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        const other = fakeDb([{ data: null, error: { code: "XX000", message: "secret internals" } }]);
        const e2 = await rejectsWith(createStore(other.db).list(USER), 500);
        expect(e2.message).not.toMatch(/secret/);
        spy.mockRestore();
    });

    it("rejects a trip whose request does not have the expected shape", () => {
        expect(() => TripInputSchema.parse({ ...input(), intake: { ...intake(), nights: -1 } })).toThrow();
        expect(() => TripInputSchema.parse({ ...input(), draft: { days: "nope" } })).toThrow();
    });
});

describe("requireUser", () => {
    const req = (auth?: string) => new Request("http://x/api/trips", { headers: auth ? { authorization: auth } : {} });

    it("rejects a request without a bearer token", async () => {
        const { db, getUser } = fakeDb();
        await rejectsWith(requireUser(req(), () => db), 401);
        await rejectsWith(requireUser(req("Basic abc"), () => db), 401);
        expect(getUser).not.toHaveBeenCalled();
    });

    it("rejects a token supabase does not accept", async () => {
        const { db, getUser } = fakeDb();
        getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid JWT" } });
        await rejectsWith(requireUser(req("Bearer bad"), () => db), 401);
        expect(getUser).toHaveBeenCalledWith("bad");
    });

    it("returns the user a valid token belongs to", async () => {
        const { db, getUser } = fakeDb();
        getUser.mockResolvedValue({ data: { user: { id: USER } }, error: null });
        expect(await requireUser(req("Bearer good"), () => db)).toEqual({ id: USER, email: null, anonymous: false, name: null });
        getUser.mockResolvedValue({ data: { user: { id: USER, email: "a@b.c", is_anonymous: false, user_metadata: { name: " Ana " } } }, error: null });
        expect(await requireUser(req("Bearer good"), () => db)).toEqual({ id: USER, email: "a@b.c", anonymous: false, name: "Ana" });
    });
});

describe("the checked sign-in cache", () => {
    const jwt = (exp: number) => `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;
    const ana = { id: USER, email: null, anonymous: false, name: null };

    it("remembers a token for at most its time to live", () => {
        let t = 1_000_000;
        const cache = createUserCache(60_000, 10, () => t);
        const token = jwt(t / 1000 + 3600);
        cache.set(token, ana);
        expect(cache.get(token)).toEqual(ana);
        expect(cache.get(jwt(1))).toBeNull();
        t += 60_001;
        expect(cache.get(token)).toBeNull();
    });

    it("never past the token's own expiry, and not at all once expired", () => {
        let t = 1_000_000;
        const cache = createUserCache(60_000, 10, () => t);
        const soon = jwt(t / 1000 + 5);
        cache.set(soon, ana);
        t += 6_000;
        expect(cache.get(soon)).toBeNull();
        const gone = jwt(t / 1000 - 1);
        cache.set(gone, ana);
        expect(cache.get(gone)).toBeNull();
    });

    it("drops the oldest entry when full", () => {
        const cache = createUserCache(60_000, 2, () => 0);
        cache.set("a", ana);
        cache.set("b", ana);
        cache.set("c", ana);
        expect(cache.get("a")).toBeNull();
        expect(cache.get("c")).toEqual(ana);
    });
});

describe("request helpers", () => {
    it("caps the body size and rejects bodies that are not json", async () => {
        const post = (body: string) => new Request("http://x", { method: "POST", body });
        await rejectsWith(readJson(post("x".repeat(2000)), 1000), 413);
        await rejectsWith(readJson(post("{ nope"), 1000), 400);
        expect(await readJson(post('{"a":1}'), 1000)).toEqual({ a: 1 });
    });

    it("turns failures into json responses with the right status", async () => {
        expect(errorResponse(new ApiError(409, "changed", { version: 2 })).status).toBe(409);
        expect(await errorResponse(new ApiError(409, "changed", { version: 2 })).json()).toEqual({ error: "changed", version: 2 });
        const zod = (() => {
            try {
                TripInputSchema.parse({});
            } catch (e) {
                return e;
            }
        })();
        expect(errorResponse(zod).status).toBe(400);
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        const res = errorResponse(new Error("internal detail"));
        expect(res.status).toBe(500);
        expect(await res.text()).not.toMatch(/internal detail/);
        spy.mockRestore();
    });
});
