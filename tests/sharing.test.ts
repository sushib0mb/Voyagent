import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { ApiError } = await import("@/lib/auth");
const { createStore, ExpenseInputSchema } = await import("@/lib/store");
const { hashInvite, isInviteToken, newInvite, INVITE_DAYS } = await import("@/lib/invites");

type Result = { data: unknown; error: unknown; count?: number };

// a stand-in for the supabase client: every query records its calls, and awaiting one returns the next scripted
// result
function fakeDb(results: Result[] = []) {
    const queries: { table: string; calls: [string, ...unknown[]][] }[] = [];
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
        storage: { from: () => ({ remove: async () => ({ error: null }), createSignedUrls: async () => ({ data: [], error: null }) }) },
    };
    return { db: db as unknown as SupabaseClient, queries };
}

const USER = "11111111-1111-4111-8111-111111111111";
const OWNER = "44444444-4444-4444-8444-444444444444";
const TRIP = "22222222-2222-4222-8222-222222222222";
const PERSON = "55555555-5555-4555-8555-555555555555";
const HASH = "a".repeat(64);
const future = new Date(Date.now() + 86_400_000).toISOString();

const rejectsWith = async (p: Promise<unknown>, status: number) => {
    const e = await p.catch((err: unknown) => err);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as InstanceType<typeof ApiError>).status).toBe(status);
};

// the invite lookup: the link, then the trip behind it
const inviteFound = (owner = OWNER): Result[] => [
    { data: { trip_id: TRIP, expires_at: future, revoked_at: null }, error: null },
    { data: { id: TRIP, user_id: owner, title: "Boston", intake: { destination: "Boston", startDate: "2027-01-15" } }, error: null },
];

describe("invite links", () => {
    it("are long random tokens, stored only as a hash, open for a fixed time", () => {
        const now = new Date("2027-01-01T00:00:00Z");
        const { token, hash, expiresAt } = newInvite(now);
        expect(isInviteToken(token)).toBe(true);
        expect(hash).toBe(hashInvite(token));
        expect(hash).not.toContain(token.slice(4));
        expect(expiresAt.getTime() - now.getTime()).toBe(INVITE_DAYS * 86_400_000);
        expect(isInviteToken("inv_short")).toBe(false);
        expect(newInvite().token).not.toBe(token);
    });
});

describe("joining a shared trip", () => {
    it("adds an account as a viewer and puts them on the list of people", async () => {
        const { db, queries } = fakeDb([...inviteFound(), { data: null, error: null, count: 0 }, { data: null, error: null }, { data: null, error: null }, { data: null, error: null }]);
        const trip = await createStore(db).acceptInvite({ id: USER, email: "sam@example.com", name: null, anonymous: false }, HASH);
        expect(trip).toBe(TRIP);
        const member = queries.find((q) => q.table === "trip_members" && q.calls.some((c) => c[0] === "upsert"))!;
        expect(member.calls.find((c) => c[0] === "upsert")![1]).toEqual({ trip_id: TRIP, user_id: USER, role: "viewer" });
        const person = queries.find((q) => q.table === "trip_people")!;
        expect(person.calls.find((c) => c[0] === "upsert")![1]).toEqual({ trip_id: TRIP, user_id: USER, name: "sam" });
    });

    it("asks a guest to create an account first", async () => {
        const { db } = fakeDb(inviteFound());
        await rejectsWith(createStore(db).acceptInvite({ id: USER, anonymous: true }, HASH), 403);
    });

    it("sends the owner straight to their own trip", async () => {
        const { db, queries } = fakeDb(inviteFound(USER));
        expect(await createStore(db).acceptInvite({ id: USER, anonymous: false }, HASH)).toBe(TRIP);
        expect(queries.some((q) => q.table === "trip_members")).toBe(false);
    });

    it("refuses an expired or turned-off link", async () => {
        const past = fakeDb([{ data: { trip_id: TRIP, expires_at: "2020-01-01T00:00:00Z", revoked_at: null }, error: null }]);
        await rejectsWith(createStore(past.db).inviteTrip(HASH), 404);
        const off = fakeDb([{ data: { trip_id: TRIP, expires_at: future, revoked_at: "2027-01-01T00:00:00Z" }, error: null }]);
        await rejectsWith(createStore(off.db).inviteTrip(HASH), 404);
        const none = fakeDb([{ data: null, error: null }]);
        await rejectsWith(createStore(none.db).inviteTrip(HASH), 404);
    });
});

describe("reads that run alongside the access check", () => {
    const OTHER = "33333333-3333-4333-8333-333333333333";
    const rows = { data: [{ id: "x", user_id: USER, name: "n", role: "viewer", created_at: "now", title: "t", version: 1, updated_at: "now" }], error: null };
    const reads = (store: ReturnType<typeof createStore>) => [
        ["head", () => store.head(USER, TRIP)],
        ["version", () => store.version(USER, TRIP)],
        ["listExpenses", () => store.listExpenses(USER, TRIP)],
        ["listActivity", () => store.listActivity(USER, TRIP)],
        ["listPeople", () => store.listPeople({ id: USER }, TRIP)],
        ["listMembers", () => store.listMembers(USER, TRIP)],
    ] as const;

    it("answer 404 to someone who is neither the owner nor a member, whatever was read", async () => {
        for (const i of [0, 1, 2, 3, 4, 5]) {
            // the trip belongs to someone else, the read finds rows, and there is no member row for this user
            const { db } = fakeDb([{ data: { user_id: OTHER }, error: null }, rows, { data: null, error: null }]);
            const [name, read] = reads(createStore(db))[i];
            const e = await read().catch((err: unknown) => err);
            expect(e, name).toBeInstanceOf(ApiError);
            expect((e as InstanceType<typeof ApiError>).status, name).toBe(404);
        }
    });

    it("answer 404 for a trip that does not exist, and never query for a malformed id", async () => {
        for (const i of [0, 1, 2, 3, 4, 5]) {
            const { db } = fakeDb([{ data: null, error: null }, rows]);
            await rejectsWith(reads(createStore(db))[i][1](), 404);
            const none = fakeDb();
            const store = createStore(none.db);
            const bad = [() => store.head(USER, "nope"), () => store.version(USER, "nope"), () => store.listExpenses(USER, "nope"), () => store.listActivity(USER, "nope"), () => store.listPeople({ id: USER }, "nope"), () => store.listMembers(USER, "nope")];
            await rejectsWith(bad[i](), 404);
            expect(none.queries).toHaveLength(0);
        }
    });

    it("keep invite links from members and outsiders, and give them to the owner", async () => {
        const OTHER = "33333333-3333-4333-8333-333333333333";
        const links = { data: [{ id: "i", created_at: "now", expires_at: "later" }], error: null };
        const member = fakeDb([{ data: { user_id: OTHER }, error: null }, links, { data: { role: "viewer" }, error: null }]);
        await rejectsWith(createStore(member.db).listInvites(USER, TRIP), 404);
        const outsider = fakeDb([{ data: { user_id: OTHER }, error: null }, links, { data: null, error: null }]);
        await rejectsWith(createStore(outsider.db).listInvites(USER, TRIP), 404);
        const owner = fakeDb([{ data: { user_id: USER }, error: null }, links]);
        expect(await createStore(owner.db).listInvites(USER, TRIP)).toEqual([{ id: "i", createdAt: "now", expiresAt: "later" }]);
    });

    it("rename only the user's own trip, and only its title", async () => {
        const mine = fakeDb([{ data: [{ id: TRIP }], error: null }]);
        await createStore(mine.db).rename(USER, TRIP, "Winter in Boston");
        const update = mine.queries[0].calls.find((c) => c[0] === "update");
        expect(update?.[1]).toEqual({ title: "Winter in Boston" });
        expect(mine.queries[0].calls.filter((c) => c[0] === "eq").map((c) => [c[1], c[2]])).toEqual([
            ["user_id", USER],
            ["id", TRIP],
        ]);
        // someone else's trip, a member's view of it, or none at all: nothing matched
        await rejectsWith(createStore(fakeDb([{ data: [], error: null }]).db).rename(USER, TRIP, "x"), 404);
        const none = fakeDb();
        await rejectsWith(createStore(none.db).rename(USER, "nope", "x"), 404);
        expect(none.queries).toHaveLength(0);
    });

    it("give the owner the trip's head without its plan", async () => {
        const { db, queries } = fakeDb([{ data: { user_id: USER }, error: null }, { data: { id: TRIP, title: "t", version: 3, updated_at: "now", intake: { startDate: "2027-01-15", nights: 5 } }, error: null }]);
        expect(await createStore(db).head(USER, TRIP)).toEqual({ role: "owner", id: TRIP, title: "t", version: 3, updatedAt: "now", startDate: "2027-01-15", nights: 5 });
        expect(String(queries[1].calls.find((c) => c[0] === "select")?.[1])).not.toMatch(/draft|registry|evaluation/);
    });
});

describe("what a viewer may do", () => {
    it("reads the trip's expenses", async () => {
        // the expenses are read while membership is checked: owner, expenses, member row
        const { db, queries } = fakeDb([{ data: { user_id: OWNER }, error: null }, { data: [], error: null }, { data: { role: "viewer" }, error: null }]);
        expect(await createStore(db).listExpenses(USER, TRIP)).toEqual([]);
        expect(queries[2].table).toBe("trip_members");
    });

    it("adds an expense, kept with the owner's trip and logged under the member's name", async () => {
        const input = ExpenseInputSchema.parse({ amount: 5, currency: "USD", category: "other" });
        const row = { id: "x", trip_id: TRIP, amount: "5", currency: "USD", category: "other", note: null, day: null, place_id: null, spent_at: "now", split_count: 1, paid_by: null, shared_with: null, receipt_path: null };
        const { db, queries } = fakeDb([{ data: { user_id: OWNER }, error: null }, { data: { role: "viewer" }, error: null }, { data: null, error: null, count: 0 }, { data: row, error: null }]);
        await createStore(db).createExpense({ id: USER, email: "sam@example.com" }, TRIP, input);
        expect(queries[3].calls.find((c) => c[0] === "insert")![1]).toMatchObject({ user_id: OWNER, trip_id: TRIP });
        expect(queries[4].calls.find((c) => c[0] === "insert")![1]).toMatchObject({ actor: USER, actor_name: "sam@example.com", action: "expense_added" });
    });

    it("cannot change the plan's sharing: no links, no removing someone else", async () => {
        await rejectsWith(createStore(fakeDb([{ data: null, error: null }]).db).createInvite(USER, TRIP, HASH, new Date()), 404);
        const other = "66666666-6666-4666-8666-666666666666";
        await rejectsWith(createStore(fakeDb([{ data: { user_id: OWNER }, error: null }, { data: { role: "viewer" }, error: null }]).db).removeMember(USER, TRIP, other), 403);
    });

    it("can leave, keeping their place on the list of people for past expenses", async () => {
        const { db, queries } = fakeDb([{ data: { user_id: OWNER }, error: null }, { data: { role: "viewer" }, error: null }, { data: [{ user_id: USER }], error: null }, { data: null, error: null }]);
        await createStore(db).removeMember(USER, TRIP, USER);
        const unlink = queries.find((q) => q.table === "trip_people")!;
        expect(unlink.calls.find((c) => c[0] === "update")![1]).toEqual({ user_id: null });
    });
});

describe("people and expenses", () => {
    it("refuses a payer who is not on the trip", async () => {
        const input = ExpenseInputSchema.parse({ amount: 5, currency: "USD", category: "other", paidBy: PERSON, sharedWith: [PERSON, PERSON] });
        // the same person twice counts once
        expect(input.sharedWith).toEqual([PERSON]);
        const { db } = fakeDb([{ data: { user_id: USER }, error: null }, { data: null, error: null, count: 0 }, { data: [], error: null }]);
        await rejectsWith(createStore(db).createExpense(USER, TRIP, input), 400);
    });

    it("stores who paid and who shares it, with the split as their number", async () => {
        const input = ExpenseInputSchema.parse({ amount: 30, currency: "USD", category: "other", paidBy: PERSON, sharedWith: [PERSON, OWNER] });
        const row = { id: "x", trip_id: TRIP, amount: "30", currency: "USD", category: "other", note: null, day: null, place_id: null, spent_at: "now", split_count: 2, paid_by: PERSON, shared_with: [PERSON, OWNER], receipt_path: null };
        const { db, queries } = fakeDb([{ data: { user_id: USER }, error: null }, { data: null, error: null, count: 0 }, { data: [{ id: PERSON }, { id: OWNER }], error: null }, { data: row, error: null }]);
        const e = await createStore(db).createExpense(USER, TRIP, input);
        const insert = queries[3].calls.find((c) => c[0] === "insert")![1] as Record<string, unknown>;
        expect(insert).toMatchObject({ paid_by: PERSON, shared_with: [PERSON, OWNER], split_count: 2 });
        expect(e).toMatchObject({ paidBy: PERSON, sharedWith: [PERSON, OWNER] });
    });

    it("keeps someone on the list while an expense names them", async () => {
        const { db } = fakeDb([{ data: { id: TRIP }, error: null }, { data: null, error: null, count: 2 }]);
        await rejectsWith(createStore(db).removePerson(USER, TRIP, PERSON), 409);
    });

    it("adds the owner to the list of people the first time it is read", async () => {
        const { db, queries } = fakeDb([
            { data: { user_id: USER }, error: null },
            { data: [], error: null },
            { data: null, error: null },
            { data: [{ id: PERSON, name: "Ana", user_id: USER }], error: null },
        ]);
        const list = await createStore(db).listPeople({ id: USER, name: "Ana", email: "ana@example.com" }, TRIP);
        expect(list).toEqual([{ id: PERSON, name: "Ana", userId: USER }]);
        const add = queries.find((q) => q.calls.some((c) => c[0] === "upsert"))!;
        expect(add.calls.find((c) => c[0] === "upsert")![1]).toEqual({ trip_id: TRIP, user_id: USER, name: "Ana" });
    });
});

describe("settle-up payments", () => {
    const SAM = "66666666-6666-4666-8666-666666666666";
    const PAY = "77777777-7777-4777-8777-777777777777";
    const payRow = (over: Record<string, unknown> = {}) => ({ id: PAY, from_person: SAM, to_person: PERSON, amount: "40", currency: "USD", recorded_by: OWNER, confirmed_at: null, created_at: "now", ...over });

    it("a member records that one person paid another, logged in the history", async () => {
        const { db, queries } = fakeDb([
            { data: { user_id: OWNER }, error: null },
            { data: { role: "viewer" }, error: null },
            { data: [{ id: SAM, name: "Sam" }, { id: PERSON, name: "Alex" }], error: null },
            { data: null, error: null, count: 0 } as Result,
            { data: payRow({ recorded_by: USER }), error: null },
        ]);
        const p = await createStore(db).recordPayment({ id: USER, name: "Sam" }, TRIP, { from: SAM, to: PERSON, amount: 40, currency: "usd" });
        expect(p).toMatchObject({ from: SAM, to: PERSON, amount: 40, confirmedAt: null });
        expect(queries[4].calls.find((c) => c[0] === "insert")![1]).toMatchObject({ trip_id: TRIP, from_person: SAM, to_person: PERSON, currency: "USD", recorded_by: USER });
        expect(queries[5].calls.find((c) => c[0] === "insert")![1]).toMatchObject({ action: "payment_recorded", summary: "recorded that Sam paid Alex 40.00 USD" });
    });

    it("refuses someone who is not on the trip", async () => {
        const { db } = fakeDb([{ data: { user_id: USER }, error: null }, { data: [{ id: SAM, name: "Sam" }], error: null }]);
        await rejectsWith(createStore(db).recordPayment(USER, TRIP, { from: SAM, to: PERSON, amount: 40, currency: "USD" }), 400);
    });

    it("is confirmed only by the account of the person who received it", async () => {
        const confirm = (payee: string | null) => {
            const { db } = fakeDb([{ data: { user_id: OWNER }, error: null }, { data: { role: "viewer" }, error: null }, { data: payRow(), error: null }, { data: { name: "Alex", user_id: payee }, error: null }, { data: payRow({ confirmed_at: "later" }), error: null }]);
            return createStore(db).confirmPayment(USER, TRIP, PAY);
        };
        await rejectsWith(confirm(OWNER), 403);
        expect(await confirm(USER)).toMatchObject({ confirmedAt: "later" });
    });

    it("is undone only by whoever recorded it, or the owner", async () => {
        const { db } = fakeDb([{ data: { user_id: OWNER }, error: null }, { data: { role: "viewer" }, error: null }, { data: payRow({ recorded_by: OWNER }), error: null }]);
        await rejectsWith(createStore(db).removePayment(USER, TRIP, PAY), 403);
    });
});
