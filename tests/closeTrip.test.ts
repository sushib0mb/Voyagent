import { describe, expect, it } from "vitest";
import { BOM, closing, closingText, csvText, splitCsv, splitFileName, type MadePayment, type SplitExpense } from "../lib/closeTrip";
import { settle, type Person } from "../lib/settle";

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C = "00000000-0000-0000-0000-00000000000c";
const people: Person[] = [
    { id: A, name: "Ana", userId: "u-a" },
    { id: B, name: "Ben", userId: "u-b" },
    { id: C, name: "Zoë, the third", userId: null },
];

const spend = (amount: number, paidBy: string | null, extra: Partial<SplitExpense> = {}): SplitExpense => ({
    day: "2026-11-02",
    spentAt: "2026-11-02T10:00:00Z",
    note: null,
    category: "activity",
    amount,
    currency: "EUR",
    paidBy,
    sharedWith: null,
    ...extra,
});

const pay = (from: string, to: string, amount: number, confirmed: boolean): MadePayment => ({ from, to, amount, currency: "EUR", confirmedAt: confirmed ? "2026-11-05T09:00:00Z" : null, createdAt: "2026-11-04T18:00:00Z" });

const state = (expenses: SplitExpense[], payments: MadePayment[], who = people) => closing(who.length, settle(who, expenses, "EUR", payments), payments, "EUR");

describe("closing the trip", () => {
    // Ana paid 90 for all three: Ben and Zoë owe her 30 each
    const dinner = [spend(90, A)];

    it("has nothing to settle with one person or no shared spending", () => {
        expect(state(dinner, [], people.slice(0, 1)).state).toBe("none");
        expect(state([], []).state).toBe("none");
        // spending in another currency is left out of the split
        expect(state([spend(50, A, { currency: "JPY" })], []).state).toBe("none");
    });

    it("is open while someone still owes", () => {
        const c = state(dinner, [pay(B, A, 30, true)]);
        expect(c).toMatchObject({ state: "open", toPay: 1 });
        expect(closingText(c)).toBe("Not settled: 1 payment still to make.");
    });

    it("waits until every payment is confirmed by whoever received it", () => {
        const c = state(dinner, [pay(B, A, 30, true), pay(C, A, 30, false)]);
        expect(c).toMatchObject({ state: "waiting", toPay: 0, unconfirmed: 1 });
    });

    it("is settled once everyone is even and every payment is confirmed", () => {
        const c = state(dinner, [pay(B, A, 30, true), pay(C, A, 30, true)]);
        expect(c.state).toBe("settled");
        expect(closingText(c)).toMatch(/^Settled/);
    });

    it("is settled with no payments when everyone paid exactly their share", () => {
        expect(state([spend(30, A), spend(30, B), spend(30, C)], []).state).toBe("settled");
    });

    it("stops being settled when an expense is added afterwards", () => {
        const payments = [pay(B, A, 30, true), pay(C, A, 30, true)];
        expect(state(dinner, payments).state).toBe("settled");
        // Ben buys museum tickets for all three the day after settling
        const later = state([...dinner, spend(45, B)], payments);
        expect(later).toMatchObject({ state: "open", toPay: 2 });
    });

    it("stops being settled when an expense is removed afterwards (someone overpaid)", () => {
        const payments = [pay(B, A, 40, true), pay(C, A, 40, true)];
        expect(state([spend(90, A), spend(30, A)], payments).state).toBe("settled");
        expect(state([spend(90, A)], payments).state).toBe("open");
    });

    it("is not settled while an expense has no payer", () => {
        const c = state([spend(30, A), spend(30, B), spend(30, C), spend(12, null)], []);
        expect(c).toMatchObject({ state: "open", toPay: 0, unassigned: 1 });
        expect(closingText(c)).toBe("Not settled: 1 expense has no payer yet.");
        // even when that is the only expense
        expect(state([spend(12, null)], []).state).toBe("open");
    });

    it("ignores an unconfirmed payment in another currency", () => {
        const payments = [pay(B, A, 30, true), pay(C, A, 30, true), { ...pay(C, B, 5, false), currency: "JPY" }];
        expect(state(dinner, payments).state).toBe("settled");
    });
});

describe("the split as CSV", () => {
    const expenses = [
        spend(90, A, { note: 'Dinner at "Le Coq", Paris', category: "other", day: "2026-11-02" }),
        spend(20, B, { note: "Taxi\nnight", category: "transport", sharedWith: [A, B], day: "2026-11-01" }),
        spend(15, null, { note: "=HYPERLINK(\"x\")", day: null, spentAt: "2026-11-03T08:00:00Z" }),
    ];
    const payments = [pay(B, A, 20, true), pay(C, A, 30, false)];
    const csv = splitCsv({ title: "Paris, at last", currency: "EUR", people, expenses, payments, settlement: settle(people, expenses, "EUR", payments) });
    const lines = csv.slice(BOM.length).split("\r\n");

    it("starts with a BOM and ends lines in CRLF", () => {
        expect(csv.startsWith(BOM)).toBe(true);
        expect(csv.endsWith("\r\n")).toBe(true);
        expect(lines[0]).toBe('Trip,"Paris, at last"');
        expect(lines[2]).toBe("Status,Not settled: 1 expense has no payer yet.");
    });

    it("lists every expense by date with its payer and who shares it", () => {
        const at = lines.indexOf("Date,What,Category,Amount,Currency,Paid by,Shared by");
        expect(at).toBeGreaterThan(0);
        // the taxi's note holds a line break, kept inside one quoted cell (rows end in CRLF, so it splits nothing)
        expect(lines[at + 1]).toBe('2026-11-01,"Taxi\nnight",transport,20.00,EUR,Ben,Ana; Ben');
        expect(lines[at + 2]).toBe('2026-11-02,"Dinner at ""Le Coq"", Paris",other,90.00,EUR,Ana,everyone');
        // a cell that would run as a formula in a spreadsheet is kept as text; no payer is said
        expect(lines[at + 3]).toBe(`2026-11-03,"'=HYPERLINK(""x"")",activity,15.00,EUR,nobody yet,everyone`);
    });

    it("gives each person's totals and balance", () => {
        const at = lines.indexOf("Person,Paid,Their share,Sent,Received,Balance,Stands");
        // Ana paid 90, shares 30 + 10, received 50 → owed 0; Ben paid 20, shares 30 + 10, sent 20 → owes 0
        expect(lines[at + 1]).toBe("Ana,90.00,40.00,0.00,50.00,0.00,even");
        expect(lines[at + 2]).toBe("Ben,20.00,40.00,20.00,0.00,0.00,even");
        expect(lines[at + 3]).toBe('"Zoë, the third",0.00,30.00,30.00,0.00,0.00,even');
    });

    it("lists the payments with their status", () => {
        const at = lines.indexOf("From,To,Amount,Currency,Status,Recorded on");
        expect(lines[at + 1]).toBe("Ben,Ana,20.00,EUR,confirmed 2026-11-05,2026-11-04");
        expect(lines[at + 2]).toBe('"Zoë, the third",Ana,30.00,EUR,waiting for Ana to confirm,2026-11-04');
    });

    it("adds what is still to pay when the trip is not settled", () => {
        const open = splitCsv({ title: "T", currency: "EUR", people, expenses: [spend(90, A)], payments: [], settlement: settle(people, [spend(90, A)], "EUR") });
        const rows = open.split("\r\n");
        const at = rows.indexOf("Still to pay");
        expect(rows.slice(at + 2, at + 4).sort()).toEqual(["Ben,Ana,30.00,EUR", '"Zoë, the third",Ana,30.00,EUR'].sort());
        expect(open).not.toContain("Still to pay\r\nFrom,To,Amount,Currency\r\n\r\n");
    });

    it("escapes text cells", () => {
        expect(csvText("plain")).toBe("plain");
        expect(csvText("a,b")).toBe('"a,b"');
        expect(csvText('say "hi"')).toBe('"say ""hi"""');
        expect(csvText(" padded")).toBe('" padded"');
        expect(csvText("-1")).toBe("'-1");
        expect(csvText("@me")).toBe("'@me");
    });

    it("names the file after the trip", () => {
        expect(splitFileName("Zürich & the Alps!")).toBe("zurich-the-alps-split.csv");
        expect(splitFileName("東京")).toBe("trip-split.csv");
    });
});
