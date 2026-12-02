import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { ApiError } = await import("@/lib/auth");
const { createStore, ExpenseInputSchema } = await import("@/lib/store");

type Result = { data: unknown; error: unknown; count?: number };

// a stand-in for the supabase client with storage: every query records its calls, and awaiting one returns the
// next scripted result
function fakeDb(results: Result[] = []) {
    const queries: { table: string; calls: [string, ...unknown[]][] }[] = [];
    const storage = {
        upload: vi.fn(async () => ({ data: {}, error: null })),
        remove: vi.fn(async () => ({ data: [], error: null })),
        createSignedUrls: vi.fn(async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://signed/${p}`, error: null })), error: null })),
    };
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
        storage: { from: () => storage },
    };
    return { db: db as unknown as SupabaseClient, queries, storage };
}

const filters = (q: { calls: [string, ...unknown[]][] }) => q.calls.filter((c) => c[0] === "eq").map((c) => [c[1], c[2]]);

const USER = "11111111-1111-4111-8111-111111111111";
const TRIP = "22222222-2222-4222-8222-222222222222";
const EXP = "33333333-3333-4333-8333-333333333333";

const row = (over: Record<string, unknown> = {}) => ({
    id: EXP,
    trip_id: TRIP,
    amount: "12.50",
    currency: "USD",
    category: "activity",
    note: null,
    day: "2027-01-15",
    place_id: null,
    spent_at: "2027-01-15T12:00:00Z",
    split_count: 2,
    receipt_path: null,
    ...over,
});

const input = ExpenseInputSchema.parse({ amount: 12.5, currency: "usd", category: "activity", day: "2027-01-15", split: 2 });

const rejectsWith = async (p: Promise<unknown>, status: number) => {
    const e = await p.catch((err: unknown) => err);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as InstanceType<typeof ApiError>).status).toBe(status);
};

describe("expense input", () => {
    it("upper-cases the currency and fills the optional fields", () => {
        expect(input).toMatchObject({ currency: "USD", note: null, placeId: null, day: "2027-01-15", split: 2 });
        expect(ExpenseInputSchema.parse({ amount: 1, currency: "EUR", category: "other" }).split).toBe(1);
    });

    it("refuses a bad currency, a negative amount and an unknown category", () => {
        expect(() => ExpenseInputSchema.parse({ amount: 1, currency: "dollars", category: "food" })).toThrow();
        expect(() => ExpenseInputSchema.parse({ amount: -1, currency: "USD", category: "food" })).toThrow();
        expect(() => ExpenseInputSchema.parse({ amount: 1, currency: "USD", category: "gifts" })).toThrow();
        // food is a category again (migration 0007), kept outside the budget
        expect(ExpenseInputSchema.parse({ amount: 1, currency: "USD", category: "food" }).category).toBe("food");
        expect(() => ExpenseInputSchema.parse({ amount: 1, currency: "USD", category: "other", split: 0 })).toThrow();
    });
});

describe("expenses in the store", () => {
    it("adds an expense to a trip the user is on, and records who did it", async () => {
        const { db, queries } = fakeDb([{ data: { user_id: USER }, error: null }, { data: null, error: null, count: 0 }, { data: row(), error: null }]);
        const e = await createStore(db).createExpense({ id: USER, name: "Ana" }, TRIP, input);
        expect(filters(queries[0])).toEqual([["id", TRIP]]);
        const insert = queries[2].calls.find((c) => c[0] === "insert")![1] as Record<string, unknown>;
        expect(insert).toMatchObject({ user_id: USER, trip_id: TRIP, amount: 12.5, currency: "USD", split_count: 2 });
        expect(e.amount).toBe(12.5);
        expect(e.split).toBe(2);
        const logged = queries[3];
        expect(logged.table).toBe("trip_activity");
        expect(logged.calls.find((c) => c[0] === "insert")![1]).toMatchObject({ trip_id: TRIP, actor: USER, actor_name: "Ana", action: "expense_added", summary: "added 12.50 USD for activity on 2027-01-15" });
    });

    it("answers 404 for someone else's trip", async () => {
        const { db, queries } = fakeDb([{ data: null, error: null }]);
        await rejectsWith(createStore(db).createExpense(USER, TRIP, input), 404);
        expect(queries).toHaveLength(1);
    });

    it("lists with short-lived receipt links", async () => {
        const { db, queries, storage } = fakeDb([{ data: { user_id: USER }, error: null }, { data: [row({ receipt_path: `${USER}/${TRIP}/a.jpg` }), row({ id: "x" })], error: null }]);
        const list = await createStore(db).listExpenses(USER, TRIP);
        // the trip's own expenses, once the user is known to be its owner or a member
        expect(filters(queries[1])).toEqual([["trip_id", TRIP]]);
        expect(storage.createSignedUrls).toHaveBeenCalledWith([`${USER}/${TRIP}/a.jpg`], 3600);
        expect(list.map((e) => e.receiptUrl)).toEqual([`https://signed/${USER}/${TRIP}/a.jpg`, null]);
    });

    it("stores a receipt in the user's folder and removes the old one", async () => {
        const old = `${USER}/${TRIP}/old.jpg`;
        // the trip, twice (whose folder, then may this user change it), the expense, then the update
        const { db, storage } = fakeDb([{ data: { user_id: USER }, error: null }, { data: { user_id: USER }, error: null }, { data: row({ receipt_path: old }), error: null }, { data: row({ receipt_path: "new" }), error: null }]);
        await createStore(db).setReceipt(USER, TRIP, EXP, new Uint8Array([0xff, 0xd8, 0xff]), "image/jpeg");
        const [path, , opts] = storage.upload.mock.calls[0] as unknown as [string, Uint8Array, { contentType: string }];
        expect(path.startsWith(`${USER}/${TRIP}/${EXP}-`)).toBe(true);
        expect(path.endsWith(".jpg")).toBe(true);
        expect(opts.contentType).toBe("image/jpeg");
        expect(storage.remove).toHaveBeenCalledWith([old]);
    });

    it("refuses a receipt that is not an image", async () => {
        const { db, storage } = fakeDb();
        await rejectsWith(createStore(db).setReceipt(USER, TRIP, EXP, new Uint8Array([1]), "application/pdf"), 400);
        expect(storage.upload).not.toHaveBeenCalled();
    });

    it("removes the receipt photo with its expense", async () => {
        const { db, queries, storage } = fakeDb([{ data: { user_id: USER }, error: null }, { data: row({ receipt_path: "p.jpg" }), error: null }, { data: [{ receipt_path: "p.jpg" }], error: null }]);
        await createStore(db).removeExpense(USER, TRIP, EXP);
        expect(filters(queries[2])).toEqual([
            ["trip_id", TRIP],
            ["id", EXP],
        ]);
        expect(queries[3].calls.find((c) => c[0] === "insert")![1]).toMatchObject({ action: "expense_deleted" });
        expect(storage.remove).toHaveBeenCalledWith(["p.jpg"]);
    });

    it("removes a deleted trip's receipt photos", async () => {
        const { db, storage } = fakeDb([{ data: [{ receipt_path: "a.jpg" }, { receipt_path: "b.jpg" }], error: null }, { data: [{ id: TRIP }], error: null }]);
        await createStore(db).remove(USER, TRIP);
        expect(storage.remove).toHaveBeenCalledWith(["a.jpg", "b.jpg"]);
    });
});
