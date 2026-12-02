import { describe, expect, it } from "vitest";
import type { Expense } from "../lib/money";
import { expenseHash, paidAt, paidPrefill, paidText, payerFor, payHash, readMoneyHash } from "../lib/paid";
import type { Person } from "../lib/settle";

const intake = { currency: " usd", adults: 2, kids: 1 };
const people: Person[] = [
    { id: "p-owner", name: "Ana", userId: "u-owner" },
    { id: "p-sam", name: "Sam", userId: "u-sam" },
    { id: "p-kid", name: "Kim", userId: null },
];

const expense = (over: Partial<Expense>): Expense => ({
    id: "e1",
    tripId: "t",
    amount: 24,
    currency: "USD",
    category: "activity",
    note: null,
    day: "2026-12-10",
    placeId: "museum",
    spentAt: "2026-12-10T10:00:00Z",
    split: 1,
    paidBy: "p-owner",
    sharedWith: null,
    receiptUrl: null,
    ...over,
});

describe("paidPrefill", () => {
    it("fills a sight with its planned price for everyone, the day, the place and the signed-in payer", () => {
        const f = paidPrefill(intake, "2026-12-10", { placeId: "museum", cost: 75 }, people, "u-sam");
        expect(f).toEqual({ amount: 75, currency: "USD", category: "activity", note: null, day: "2026-12-10", placeId: "museum", split: 1, paidBy: "p-sam", sharedWith: null });
    });

    it("files a meal as food (outside the budget), named in the note", () => {
        const f = paidPrefill(intake, "2026-12-10", { placeId: "diner", cost: 45.456, meal: "lunch" }, people, "u-owner");
        expect(f.category).toBe("food");
        expect(f.note).toBe("lunch");
        expect(f.amount).toBe(45.46);
    });

    it("splits by a count of travelers when the trip has no list of people", () => {
        const f = paidPrefill(intake, "2026-12-10", { placeId: "park", cost: 0 }, [], "u-owner");
        expect(f.split).toBe(3);
        expect(f.paidBy).toBeNull();
        expect(f.amount).toBe(0);
    });
});

describe("payerFor", () => {
    it("is the signed-in person, else the owner listed first", () => {
        expect(payerFor(people, "u-sam")).toBe("p-sam");
        expect(payerFor(people, "u-stranger")).toBe("p-owner");
        expect(payerFor(people, null)).toBe("p-owner");
        expect(payerFor([], "u-sam")).toBeNull();
    });
});

describe("paidAt", () => {
    it("finds the expenses on the stop's day and place and adds them up", () => {
        const list = [expense({}), expense({ id: "e2", amount: 6.5 }), expense({ id: "e3", day: "2026-12-11" }), expense({ id: "e4", placeId: "park" })];
        const p = paidAt(list, "2026-12-10", "museum")!;
        expect(p.expenses.map((e) => e.id)).toEqual(["e1", "e2"]);
        expect(p.total).toBe(30.5);
        expect(paidText(p)).toBe("paid 30.50 USD");
    });

    it("is null when nothing was paid there", () => {
        expect(paidAt([expense({ placeId: null })], "2026-12-10", "museum")).toBeNull();
    });

    it("gives no total across currencies", () => {
        const p = paidAt([expense({}), expense({ id: "e2", currency: "EUR" })], "2026-12-10", "museum")!;
        expect(p.total).toBeNull();
        expect(paidText(p)).toBe("paid ×2");
    });

    it("shows a whole amount without cents", () => {
        expect(paidText(paidAt([expense({})], "2026-12-10", "museum")!)).toBe("paid 24 USD");
    });
});

describe("money links", () => {
    it("round-trips a stop to pay and an expense to show", () => {
        expect(readMoneyHash(payHash("2026-12-10", 3))).toEqual({ pay: { date: "2026-12-10", index: 3 } });
        expect(readMoneyHash(expenseHash("0b6c-11aa"))).toEqual({ expense: "0b6c-11aa" });
    });

    it("ignores other hashes", () => {
        expect(readMoneyHash("")).toBeNull();
        expect(readMoneyHash("#day-2")).toBeNull();
        expect(readMoneyHash("#pay=tomorrow.1")).toBeNull();
    });
});
