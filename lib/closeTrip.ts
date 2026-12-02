// closing a shared trip: whether it is settled, and the final split as a CSV file. pure, so the Money tab, the
// trip's checklist (lib/prepare.ts via store.facts), My trips and MCP's settle_up all say the same thing.
//
// "settled" is worked out from the data, never stored: everyone's balance is zero once the payments recorded so far
// are counted, and the person who received each of those payments confirmed it. so an expense added (or removed,
// or changed) after settling simply makes the trip not settled again, with the payments still owed shown as usual

import type { Person, Settlement, Settled } from "./settle";

// the Money tab's settle-up, with the split's download (components/Expenses.tsx); the checklist links to it
export const SETTLE_ANCHOR = "settle-up";

export type SettleState =
    // nothing shared to settle: fewer than two people, or no expense in the trip's currency with a payer
    | "none"
    // someone still owes someone, or an expense has no payer yet
    | "open"
    // balances are even, but a recorded payment waits for the person who received it to confirm it
    | "waiting"
    // even, and every payment confirmed: the trip is closed
    | "settled";

// a recorded settle-up payment, as far as closing the trip needs it
export interface MadePayment extends Settled {
    confirmedAt: string | null;
    // when it was recorded, ISO
    createdAt?: string;
}

export interface Closing {
    state: SettleState;
    // payments still to make (from the settlement)
    toPay: number;
    // recorded payments in the trip's currency the receiver has not confirmed
    unconfirmed: number;
    // expenses with no payer, which keep the split from being final
    unassigned: number;
}

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

export function closing(people: number, s: Settlement, payments: MadePayment[], currency: string): Closing {
    // payments in another currency are left out of the settlement, so they do not hold the trip open either
    const unconfirmed = payments.filter((p) => same(p.currency, currency) && !p.confirmedAt).length;
    const base = { toPay: s.transfers.length, unconfirmed, unassigned: s.unassigned };
    if (people < 2 || (s.total === 0 && !s.unassigned)) return { state: "none", ...base };
    if (s.transfers.length || s.unassigned) return { state: "open", ...base };
    return { state: unconfirmed ? "waiting" : "settled", ...base };
}

// one line for the traveler, e.g. on the Money tab's settle-up and in MCP's reply
export function closingText(c: Closing): string {
    switch (c.state) {
        case "settled":
            return "Settled: everyone is even and every payment is confirmed. The trip is closed.";
        case "waiting":
            return `Even, but ${c.unconfirmed === 1 ? "1 payment waits" : `${c.unconfirmed} payments wait`} for the person who received it to confirm.`;
        case "open":
            if (!c.toPay) return `Not settled: ${c.unassigned === 1 ? "1 expense has" : `${c.unassigned} expenses have`} no payer yet.`;
            return `Not settled: ${c.toPay === 1 ? "1 payment" : `${c.toPay} payments`} still to make.`;
        default:
            return "Nothing to settle yet.";
    }
}

// ---- the final split as CSV ----

// the parts of an expense the file lists
export interface SplitExpense {
    day: string | null;
    spentAt: string;
    note: string | null;
    category: string;
    amount: number;
    currency: string;
    paidBy: string | null;
    sharedWith: string[] | null;
}

export interface SplitInput {
    title: string;
    currency: string;
    people: Person[];
    expenses: SplitExpense[];
    payments: MadePayment[];
    settlement: Settlement;
}

// a text cell: quoted when it holds a comma, quote, line break or edge space, and kept from being read as a formula
// by a spreadsheet (a cell starting with = + - @ runs as one in Excel)
export function csvText(v: string): string {
    let s = v;
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// a number cell, always with two decimals and a plain minus, never quoted
const csvAmount = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

// the UTF-8 byte order mark, so Excel reads names like "Zoë" or "東京" as written
export const BOM = "﻿";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// the whole split: every expense, each person's totals and balance, the payments recorded and any still to make.
// sections are separated by a blank line, each with its own header row. starts with the BOM; lines end in CRLF
export function splitCsv(input: SplitInput): string {
    const { title, currency, people, expenses, payments, settlement } = input;
    const name = (id: string | null) => (id ? (people.find((p) => p.id === id)?.name ?? "someone not on the trip") : "");
    const state = closing(people.length, settlement, payments, currency);
    const rows: (string | number)[][] = [];
    const add = (cells: (string | number)[]) => rows.push(cells);
    add(["Trip", title]);
    add(["Currency", currency]);
    add(["Status", closingText(state)]);
    add([]);

    add(["Expenses"]);
    add(["Date", "What", "Category", "Amount", "Currency", "Paid by", "Shared by"]);
    const sorted = [...expenses].sort((a, b) => (a.day ?? a.spentAt.slice(0, 10)).localeCompare(b.day ?? b.spentAt.slice(0, 10)) || a.spentAt.localeCompare(b.spentAt));
    for (const e of sorted) {
        const among = (e.sharedWith ?? []).filter((id) => people.some((p) => p.id === id));
        add([e.day ?? e.spentAt.slice(0, 10), e.note?.trim() || cap(e.category), e.category, e.amount, e.currency.toUpperCase(), name(e.paidBy) || "nobody yet", among.length ? among.map(name).join("; ") : "everyone"]);
    }
    add([]);

    add(["People"]);
    add(["Person", "Paid", "Their share", "Sent", "Received", "Balance", "Stands"]);
    for (const b of settlement.balances) {
        const stands = Math.abs(b.net) < 0.005 ? "even" : b.net > 0 ? "is owed" : "owes";
        add([name(b.personId), b.paid, b.share, b.sent, b.received, b.net, stands]);
    }
    add([]);

    add(["Settle-up payments"]);
    add(["From", "To", "Amount", "Currency", "Status", "Recorded on"]);
    for (const p of payments) add([name(p.from), name(p.to), p.amount, p.currency.toUpperCase(), p.confirmedAt ? `confirmed ${p.confirmedAt.slice(0, 10)}` : `waiting for ${name(p.to)} to confirm`, (p.createdAt ?? "").slice(0, 10)]);
    if (settlement.transfers.length) {
        add([]);
        add(["Still to pay"]);
        add(["From", "To", "Amount", "Currency"]);
        for (const t of settlement.transfers) add([name(t.from), name(t.to), t.amount, currency]);
    }
    const cell = (v: string | number) => (typeof v === "number" ? csvAmount(v) : csvText(v));
    return BOM + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

// a file name from the trip's title, e.g. "Tokyo in spring" -> "tokyo-in-spring-split.csv"
export function splitFileName(title: string): string {
    const slug = title
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60);
    return `${slug || "trip"}-split.csv`;
}
