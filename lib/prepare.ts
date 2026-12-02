// where a trip stands and what to do next. pure: the store gathers the facts (lib/store.ts, facts), the trip's
// head shows the next step on every tab and the Prepare tab lists the whole checklist

import { addDays } from "./time";
import type { Phase } from "./money";
import type { Role } from "./store";

export type TripTab = "plan" | "prepare" | "money" | "people";

// one error the real-world check found, as stored with the plan (lib/types.ts, Issue)
export interface Problem {
    code: string;
    // the trip day it is on, YYYY-MM-DD, when it belongs to one
    day: string | null;
    message: string;
}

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
    // the check's errors (warnings are not shown to the traveler)
    problems: Problem[];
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
    // more lines under the detail, e.g. each problem in the plan
    lines?: string[];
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

// the Plan tab's flights card (components/FlightsCard.tsx)
export const FLIGHTS_ANCHOR = "flights";

// before the first day, during, or after the last. a trip with no dates yet is still being planned
export function tripPhase(today: string, startDate: string, nights: number): Phase {
    if (!startDate) return "before";
    if (today < startDate) return "before";
    return today > addDays(startDate, nights) ? "after" : "during";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const dayNumber = (startDate: string, day: string) => Math.round((Date.parse(day) - Date.parse(startDate)) / 86_400_000) + 1;
const shortDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

// the Plan tab's section for one day (components/Itinerary.tsx); the plan opens that day when linked to it
export const dayAnchor = (n: number) => `day-${n}`;

// the checker's message, said for the traveler: the checker words some of them for the planning agent
// (place ids, instructions to add a restaurant), which mean nothing on the Prepare tab
export function problemText(p: Problem): string {
    const m = p.message.trim();
    switch (p.code) {
        case "closed":
            return m.replace(/ is closed during ([\d:]+)-([\d:]+) \(hours: (.+)\)$/, " is closed when you would be there ($1–$2); its hours are $3");
        case "missed_start":
            return m.replace(/^(.+): planned for ([\d:]+) but arrives ([\d:]+)$/, "$1 is planned for $2, but you would only get there at $3");
        case "misses_flight":
            return `Too late for your flight: the plan ${m}`;
        case "no_dinner":
            return "No dinner is planned";
        case "dinner_time":
            return m.split(";")[0].replace(/^dinner at/, "Dinner at") + ", outside the usual dinner hours";
        case "day_too_long":
            return `The day runs long: ${m}`;
        case "unknown_place":
        case "unknown_hotel":
            return "A stop could not be matched to a real place";
        case "date_out_of_range":
            return "A day falls outside the trip's dates";
        default:
            return m.charAt(0).toUpperCase() + m.slice(1);
    }
}

// a problem with the day it is on, e.g. "Day 3 (Sun, Jan 17): No dinner is planned"
export function problemLine(p: Problem, startDate: string): string {
    if (!p.day || !startDate) return problemText(p);
    return `Day ${dayNumber(startDate, p.day)} (${shortDate(p.day)}): ${problemText(p)}`;
}

function planItem(f: TripFacts): CheckItem {
    const [first] = f.problems;
    if (!first) return { id: "plan", title: "The plan passes the real-world check", detail: "Every leg and visit fits real transit and opening hours.", done: true, tab: "plan" };
    // straight to the day of the first problem
    const anchor = first.day && f.startDate ? dayAnchor(dayNumber(f.startDate, first.day)) : undefined;
    const fix = "Change or remove the stop on the Plan tab, or ask for a change there.";
    if (f.problems.length === 1)
        return { id: "plan", title: first.day && f.startDate ? `Fix a problem on day ${dayNumber(f.startDate, first.day)}` : "Fix a problem in the plan", detail: `${problemText(first)}. ${fix}`, done: false, tab: "plan", anchor };
    return { id: "plan", title: `Fix ${plural(f.problems.length, "problem")} in the plan`, detail: fix, lines: f.problems.map((p) => problemLine(p, f.startDate)), done: false, tab: "plan", anchor };
}

export const money = (n: number, currency: string) => `${n.toFixed(2)} ${currency}`;

// the things to settle before leaving, in the order they matter. the plan, stay, flights and budget are the
// owner's to change, so a member sees only what they can act on
export function checklist(f: TripFacts): CheckItem[] {
    const owner = f.role === "owner";
    const items: CheckItem[] = [];
    if (owner) {
        items.push(planItem(f));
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
                ? { id: "flights", title: "Flights", detail: "The first and last days fit your flight times.", done: true, tab: "plan", anchor: FLIGHTS_ANCHOR }
                : { id: "flights", title: "Add your flights", detail: "With your flight times, the first and last days are planned around landing and leaving. Free: no new plan is needed.", done: false, tab: "plan", anchor: FLIGHTS_ANCHOR },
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

// the tab's name and list for each part of the trip: getting ready before it, the day at hand during it, and
// wrapping up (expenses, settling up, the recap) after it. one tab, so the trip's tabs never move
export interface PhaseView {
    phase: Phase;
    // the tab's name in this phase
    tab: string;
    heading: string;
    items: CheckItem[];
}

export const PHASE_TABS: Record<Phase, string> = { before: "Prepare", during: "Today", after: "Wrap up" };

function duringItems(f: TripFacts): CheckItem[] {
    const day = dayNumber(f.startDate, f.today);
    const items: CheckItem[] = [
        { id: "today", title: `Day ${day} of ${f.nights + 1}`, detail: "Followed live above: where you are, the next ride and what is left. The whole trip is on the Plan tab.", done: false, tab: "plan", anchor: dayAnchor(day) },
        f.spentToday > 0
            ? { id: "spent", title: `${money(f.spentToday, f.currency)} spent today`, detail: "Add more as you go; the Money tab shows it against the plan.", done: true, tab: "money" }
            : { id: "spent", title: "Add what you spend today", detail: "Tickets, rides, shopping: kept against the budget and split between the people on the trip.", done: false, tab: "money" },
    ];
    // problems on the days still ahead are worth fixing now; past days are what they were
    const ahead = f.problems.filter((p) => !p.day || p.day >= f.today);
    if (f.role === "owner" && ahead.length) items.push(planItem({ ...f, problems: ahead }));
    if (f.hotel.trim()) items.push({ id: "stay", title: "Where you stay", detail: f.hotel.trim(), done: true, tab: "plan" });
    return items;
}

function afterItems(f: TripFacts): CheckItem[] {
    const items: CheckItem[] = [
        f.expenses > 0
            ? { id: "expenses", title: `${plural(f.expenses, "expense")} recorded`, detail: "Anything missing can still be added on the Money tab.", done: true, tab: "money" }
            : { id: "expenses", title: "Add what you spent", detail: "The recap and the settle-up are worked out from the expenses.", done: false, tab: "money" },
    ];
    if (f.people > 1)
        items.push(
            f.payments.length
                ? {
                      id: "settle",
                      title: `Settle up: ${plural(f.payments.length, "payment")} to make`,
                      detail: "The fewest payments that even everyone out:",
                      lines: f.payments.map((p) => `${p.from} pays ${p.to} ${money(p.amount, f.currency)}`),
                      done: false,
                      tab: "money",
                  }
                : { id: "settle", title: "Everyone is settled up", detail: "Nobody owes anyone anything for this trip.", done: true, tab: "money" },
        );
    if (f.expenses > 0) items.push({ id: "recap", title: "See your trip recap", detail: "Spent against the budget and the plan, day by day, and the biggest expenses.", done: false, tab: "money" });
    return items;
}

export function phaseView(f: TripFacts): PhaseView {
    const phase = tripPhase(f.today, f.startDate, f.nights);
    if (phase === "during") return { phase, tab: PHASE_TABS.during, heading: "During the trip", items: duringItems(f) };
    if (phase === "after") return { phase, tab: PHASE_TABS.after, heading: "Wrapping up", items: afterItems(f) };
    return { phase, tab: PHASE_TABS.before, heading: "Before you go", items: checklist(f) };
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
