import { describe, expect, it } from "vitest";
import { EXACT_UP_TO, fewestPayments, settle, type Person, type Shared } from "../lib/settle";

const people: Person[] = ["ana", "ben", "cy", "dee"].map((id) => ({ id, name: id, userId: null }));
const usd = (amount: number, paidBy: string | null, sharedWith: string[] | null = null): Shared => ({ amount, currency: "USD", paidBy, sharedWith });

// every balance ends at zero once the payments are made
function settles(nets: Record<string, number>, transfers: { from: string; to: string; amount: number }[]) {
    const left = { ...nets };
    for (const t of transfers) {
        left[t.from] += t.amount;
        left[t.to] -= t.amount;
    }
    return Object.values(left).every((v) => Math.abs(v) < 1e-9);
}

describe("settle", () => {
    it("counts payments already made, so only what is left is asked for", () => {
        const spent = [usd(100, "ana")];
        // everyone owes ana 25; ben has paid her back
        const s = settle(people, spent, "USD", [{ from: "ben", to: "ana", amount: 25, currency: "USD" }]);
        const by = Object.fromEntries(s.balances.map((b) => [b.personId, b]));
        expect(by.ben).toMatchObject({ sent: 25, net: 0 });
        expect(by.ana).toMatchObject({ received: 25, net: 50 });
        expect(s.transfers.map((t) => t.from).sort()).toEqual(["cy", "dee"]);
        // a payment in another currency is left out, like an expense
        expect(settle(people, spent, "USD", [{ from: "ben", to: "ana", amount: 25, currency: "EUR" }]).transfers).toHaveLength(3);
    });

    it("splits among everyone by default and among the chosen people otherwise", () => {
        const s = settle(people, [usd(100, "ana"), usd(30, "ben", ["ben", "cy"])], "USD");
        const by = Object.fromEntries(s.balances.map((b) => [b.personId, b]));
        expect(by.ana).toMatchObject({ paid: 100, share: 25, net: 75 });
        expect(by.ben).toMatchObject({ paid: 30, share: 40, net: -10 });
        expect(by.cy).toMatchObject({ paid: 0, share: 40, net: -40 });
        expect(by.dee).toMatchObject({ paid: 0, share: 25, net: -25 });
        expect(s.total).toBe(130);
        expect(settles(Object.fromEntries(s.balances.map((b) => [b.personId, b.net])), s.transfers)).toBe(true);
        expect(s.transfers).toHaveLength(3);
    });

    it("splits odd cents so the shares add up exactly", () => {
        const s = settle(people.slice(0, 3), [usd(10, "ana")], "USD");
        expect(s.balances.map((b) => b.share)).toEqual([3.34, 3.33, 3.33]);
        expect(s.balances.reduce((a, b) => a + b.net, 0)).toBeCloseTo(0, 10);
    });

    it("leaves out expenses with no payer, another currency, or nobody left to share", () => {
        const s = settle(people, [usd(50, null), { amount: 9, currency: "EUR", paidBy: "ana", sharedWith: null }, usd(40, "ana", ["gone"])], "usd");
        expect(s.unassigned).toBe(1);
        expect(s.otherCurrency).toBe(1);
        // the one sharer was removed from the trip, so everyone shares it
        expect(s.balances.find((b) => b.personId === "dee")!.share).toBe(10);
    });

    it("needs no payments when everyone paid their part", () => {
        const s = settle(people.slice(0, 2), [usd(20, "ana"), usd(20, "ben")], "USD");
        expect(s.transfers).toEqual([]);
    });
});

describe("fewestPayments", () => {
    it("finds pairs that cancel instead of chaining through one person", () => {
        // two pairs that cancel settle in 2 payments
        const nets = { a: 500, b: -500, c: 300, d: -300 };
        const t = fewestPayments(Object.entries(nets).map(([id, net]) => ({ id, net })));
        expect(t).toHaveLength(2);
        expect(settles(nets, t)).toBe(true);
    });

    it("uses the most zero-sum groups", () => {
        // {a,b,c} and {d,e} each cancel: 2 + 1 payments
        const nets = { a: 600, b: -200, c: -400, d: 150, e: -150 };
        const t = fewestPayments(Object.entries(nets).map(([id, net]) => ({ id, net })));
        expect(t).toHaveLength(3);
        expect(settles(nets, t)).toBe(true);
    });

    it("stays within one payment fewer than the people for a large group", () => {
        const n = EXACT_UP_TO + 5;
        const nets = Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, i === n - 1 ? -((n - 1) * n) / 2 : i + 1]));
        const t = fewestPayments(Object.entries(nets).map(([id, net]) => ({ id, net })));
        expect(t.length).toBeLessThanOrEqual(n - 1);
        expect(settles(nets, t)).toBe(true);
    });
});
