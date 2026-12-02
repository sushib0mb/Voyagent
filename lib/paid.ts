import type { Category, Expense } from "./money";
import type { Person } from "./settle";
import type { Intake, TimedStop } from "./types";

// "I paid" on a stop of the plan: the expense form opened with what the plan already knows (the day, the place,
// the planned price for everyone, the trip's currency, who pays and who shares), so a planned cost becomes a
// confirmed expense in two taps. pure: the pages (Plan, Today, Money) and /dev share it

// the expense form's fields this fills in (components/moneyClient.ts ExpenseFields has the same shape)
export interface PaidPrefill {
    amount: number;
    currency: string;
    category: Category;
    note: string | null;
    day: string;
    placeId: string;
    split: number;
    paidBy: string | null;
    sharedWith: null;
}

// who pays by default: the signed-in person, or the owner (listed first) when they are not on the trip's list
export function payerFor(people: Person[], me: string | null): string | null {
    // a person without an account (userId null) is never "me"
    return ((me ? people.find((p) => p.userId === me) : undefined) ?? people[0])?.id ?? null;
}

// a stop's cost is already for every traveler (cost per person × adults and kids, lib/checker.ts). meals have no
// category of their own (food is not tracked, lib/money.ts), so a meal paid for is "other", named in the note
export function paidPrefill(intake: Pick<Intake, "currency" | "adults" | "kids">, date: string, stop: Pick<TimedStop, "placeId" | "cost" | "meal">, people: Person[], me: string | null): PaidPrefill {
    const travelers = Math.max(1, intake.adults + intake.kids);
    return {
        amount: Math.max(0, Math.round(stop.cost * 100) / 100),
        currency: intake.currency.trim().toUpperCase(),
        category: stop.meal ? "other" : "activity",
        note: stop.meal ?? null,
        day: date,
        placeId: stop.placeId,
        // with a list of people the split is by name (everyone, sharedWith null); without one it is a count
        split: people.length ? 1 : travelers,
        paidBy: payerFor(people, me),
        sharedWith: null,
    };
}

// what was already paid at a stop: the expenses tied to its day and place, and their total when they share one
// currency (null otherwise), so the stop shows "paid 24 USD" and is not paid twice
export interface PaidAt {
    expenses: Expense[];
    total: number | null;
    currency: string;
}

export function paidAt(expenses: Expense[], date: string, placeId: string): PaidAt | null {
    const here = expenses.filter((e) => e.day === date && e.placeId === placeId);
    if (!here.length) return null;
    const currency = here[0].currency.toUpperCase();
    const one = here.every((e) => e.currency.toUpperCase() === currency);
    return { expenses: here, total: one ? Math.round(here.reduce((a, e) => a + e.amount, 0) * 100) / 100 : null, currency };
}

// the links between the pages: the Money tab opens the form for one stop (#pay=<date>.<stop index>) or shows one
// expense (#expense-<id>). a hash, not a query, so nothing about it is read at request time
export const payHash = (date: string, index: number) => `#pay=${date}.${index}`;
export const expenseHash = (id: string) => `#expense-${id}`;

export type MoneyLink = { pay: { date: string; index: number } } | { expense: string };

export function readMoneyHash(hash: string): MoneyLink | null {
    const pay = /^#pay=(\d{4}-\d{2}-\d{2})\.(\d+)$/.exec(hash);
    if (pay) return { pay: { date: pay[1], index: Number(pay[2]) } };
    const ex = /^#expense-([\w-]+)$/.exec(hash);
    return ex ? { expense: ex[1] } : null;
}

// the amount in a few characters: 24 USD, 12.50 EUR
export const paidText = (p: PaidAt) => (p.total === null ? `paid ×${p.expenses.length}` : `paid ${Number.isInteger(p.total) ? p.total : p.total.toFixed(2)} ${p.currency}`);
