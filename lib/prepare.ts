// where a trip stands and what to do next. pure: the store gathers the facts (lib/store.ts, facts), the trip's
// head shows the next step on every tab and the Prepare tab lists the whole checklist

import { addDays } from "./time";
import type { Phase } from "./money";
import type { Role } from "./store";

export type TripTab = "plan" | "prepare" | "money" | "people";

export interface Payment {
    from: string;
    to: string;
    amount: number;
}

// what the checklist needs to know about a trip, cheap to read (no plan, no receipt links)
export interface TripFacts {
    role: Role;
    // today in the trip's own time zone, YYYY-MM-DD
    today: string;
    startDate: string;
    nights: number;
    // the traveler named a hotel; when not, the planner chose a base
    hotel: string;
    flights: boolean;
    budget: number;
    currency: string;
    errors: number;
    warnings: number;
    // how many are traveling, from the request
    travelers: number;
    // people on the trip's list (who expenses are paid by and shared between)
    people: number;
    members: number;
    expenses: number;
    // spent today, in the trip's currency
    spentToday: number;
    // the fewest payments that settle the trip, by name
    payments: Payment[];
}

export interface CheckItem {
    id: string;
    title: string;
    detail: string;
    done: boolean;
    tab: TripTab;
    // a place on that tab to go straight to, e.g. the Plan tab's "Choose your base" card
    anchor?: string;
}

export interface NextStep {
    text: string;
    tab: TripTab;
    anchor?: string;
}

// the Plan tab's "Choose your base" card (components/ChooseBase.tsx)
export const BASE_ANCHOR = "choose-base";

// before the first day, during, or after the last. a trip with no dates yet is still being planned
export function tripPhase(today: string, startDate: string, nights: number): Phase {
    if (!startDate) return "before";
    if (today < startDate) return "before";
    return today > addDays(startDate, nights) ? "after" : "during";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const money = (n: number, currency: string) => `${n.toFixed(2)} ${currency}`;

// the things to settle before leaving, in the order they matter. the plan, stay, flights and budget are the
// owner's to change, so a member sees only what they can act on
export function checklist(f: TripFacts): CheckItem[] {
    const owner = f.role === "owner";
    const items: CheckItem[] = [];
    if (owner) {
        items.push(
            f.errors > 0
                ? { id: "plan", title: `Fix ${plural(f.errors, "problem")} in the plan`, detail: "The real-world check found legs or visits that do not work as planned.", done: false, tab: "plan" }
                : {
                      id: "plan",
                      title: "The plan passes the real-world check",
                      detail: "Every leg and visit fits real transit and opening hours.",
                      done: true,
                      tab: "plan",
                  },
        );
        items.push(
            f.hotel.trim()
                ? { id: "stay", title: "Where you stay", detail: f.hotel.trim(), done: true, tab: "plan" }
                : {
                      id: "stay",
                      title: "Choose where to stay",
                      detail: "No hotel yet, so each day starts from a central spot the planner picked. The Plan tab suggests three hotels near your sights, timed by transit.",
                      done: false,
                      tab: "plan",
                      anchor: BASE_ANCHOR,
                  },
        );
        items.push(
            f.flights
                ? { id: "flights", title: "Flights", detail: "The first and last days fit your flight times.", done: true, tab: "plan" }
                : { id: "flights", title: "Add your flights", detail: "With flight times, the first and last days are planned around landing and leaving.", done: false, tab: "plan" },
        );
        items.push(
            f.budget > 0
                ? { id: "budget", title: "Budget", detail: `${money(f.budget, f.currency)} for sights, tickets and getting around.`, done: true, tab: "money" }
                : { id: "budget", title: "Set a budget", detail: "Spending is then tracked against it during the trip.", done: false, tab: "money" },
        );
    }
    if (f.travelers > 1) {
        const listed = Math.max(f.people, 1);
        items.push(
            listed >= f.travelers
                ? { id: "people", title: "Everyone traveling is on the trip", detail: "Expenses can be split between them.", done: true, tab: "people" }
                : {
                      id: "people",
                      title: "Add the people you travel with",
                      detail: `${listed} of ${f.travelers} on the list. Add them, or send an invite link, so expenses can be split.`,
                      done: false,
                      tab: "people",
                  },
        );
    }
    return items;
}

// the one thing the trip's head points at, on every tab
export function nextStep(f: TripFacts): NextStep | null {
    const phase = tripPhase(f.today, f.startDate, f.nights);
    if (phase === "after") {
        const [first, ...rest] = f.payments;
        if (first) return { text: `Settle up: ${first.from} pays ${first.to} ${money(first.amount, f.currency)}${rest.length ? ` and ${plural(rest.length, "more payment")}` : ""}`, tab: "money" };
        return f.expenses > 0 ? { text: "See your trip recap", tab: "money" } : { text: "Add what you spent to see the recap", tab: "money" };
    }
    if (phase === "during") {
        const day = Math.round((Date.parse(f.today) - Date.parse(f.startDate)) / 86_400_000) + 1;
        if (f.spentToday === 0) return { text: `Day ${day} of ${f.nights + 1}: add what you spend today`, tab: "money" };
        return { text: `Day ${day} of ${f.nights + 1}: ${money(f.spentToday, f.currency)} spent today`, tab: "plan" };
    }
    const todo = checklist(f).find((i) => !i.done);
    if (todo) return { text: todo.title, tab: todo.tab, ...(todo.anchor ? { anchor: todo.anchor } : {}) };
    if (!f.startDate) return null;
    const days = Math.round((Date.parse(f.startDate) - Date.parse(f.today)) / 86_400_000);
    return { text: days === 1 ? "Ready to go: the trip starts tomorrow" : `Ready to go: the trip starts in ${days} days`, tab: "prepare" };
}
