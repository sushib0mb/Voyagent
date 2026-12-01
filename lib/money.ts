import type { Draft, Evaluation, Intake, Registry, TripState } from "./types";

// what a trip costs: what was spent (the traveler's expenses), what the plan expects, and how to bring the rest
// of the trip back within the budget. no network and no model: everything here is arithmetic on the saved plan

export const CATEGORIES = ["food", "transport", "activity", "lodging", "shopping", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Expense {
    id: string;
    tripId: string;
    amount: number;
    currency: string;
    category: Category;
    note: string | null;
    // the trip day it belongs to, YYYY-MM-DD, when known
    day: string | null;
    placeId: string | null;
    spentAt: string;
    // a short-lived link to the receipt photo, when there is one
    receiptUrl: string | null;
}

// the plan's budget covers what the planner prices: sights, meals, local transport and a rented car. lodging and
// flights are booked outside it, so lodging expenses are shown but not held against it
export const BUDGET_CATEGORIES: Category[] = ["food", "transport", "activity", "shopping", "other"];

export type Phase = "before" | "during" | "after";

export interface DayMoney {
    date: string;
    planned: number;
    spent: number;
}

export interface Spending {
    currency: string;
    budget: number;
    phase: Phase;
    today: string;
    // per category, in the trip's currency
    planned: Record<Category, number>;
    spent: Record<Category, number>;
    days: DayMoney[];
    // spent against the budget so far (trip currency, no lodging)
    spentBudget: number;
    plannedTotal: number;
    // what the whole trip will have cost if the rest goes as planned
    projected: number;
    // above zero: how far the projection is over the budget
    over: number;
    // expenses in another currency: listed, but not added up
    otherCurrency: Expense[];
    // spent before the trip, or on no day in particular
    undated: number;
}

// the date in the trip's own time zone, YYYY-MM-DD
export function tripToday(timezone: string, now = new Date()): string {
    try {
        return new Intl.DateTimeFormat("en-CA", { timeZone: timezone || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    } catch {
        return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    }
}

const zero = (): Record<Category, number> => ({ food: 0, transport: 0, activity: 0, lodging: 0, shopping: 0, other: 0 });
const round = (n: number) => Math.round(n * 100) / 100;

// what the plan expects to spend on one day: sights and meals at their stops, rides on the legs, and the car
function plannedDay(intake: Intake, day: Evaluation["days"][number]): Record<Category, number> {
    const out = zero();
    for (const s of day.stops) out[s.meal ? "food" : "activity"] += s.cost;
    for (const l of day.legs) out.transport += l.cost;
    if (intake.getAround === "car") out.transport += intake.carDailyRate;
    return out;
}

const sum = (r: Record<Category, number>, only: Category[] = BUDGET_CATEGORIES) => only.reduce((a, c) => a + r[c], 0);

export function spending(intake: Intake, evaluation: Evaluation, expenses: Expense[], now = new Date()): Spending {
    const currency = intake.currency.trim().toUpperCase();
    const today = tripToday(evaluation.timezone, now);
    const dates = evaluation.days.map((d) => d.date);
    const start = dates[0] ?? intake.startDate;
    const end = dates[dates.length - 1] ?? intake.startDate;
    const phase: Phase = today < start ? "before" : today > end ? "after" : "during";

    const planned = zero();
    const days: DayMoney[] = evaluation.days.map((d) => {
        const p = plannedDay(intake, d);
        for (const c of CATEGORIES) planned[c] += p[c];
        return { date: d.date, planned: sum(p), spent: 0 };
    });

    const spent = zero();
    const otherCurrency: Expense[] = [];
    let undated = 0;
    for (const e of expenses) {
        if (e.currency.trim().toUpperCase() !== currency) {
            otherCurrency.push(e);
            continue;
        }
        spent[e.category] += e.amount;
        if (e.category === "lodging") continue;
        const day = e.day ? days.find((d) => d.date === e.day) : undefined;
        if (day) day.spent += e.amount;
        else undated += e.amount;
    }

    const spentBudget = sum(spent);
    const plannedTotal = sum(planned);
    // the days still to come count at their plan; today counts at whichever is more, its plan or what is already
    // spent on it, since part of today's plan may not have been paid yet
    let ahead = 0;
    for (const d of days) {
        if (phase === "after") break;
        if (d.date > today) ahead += d.planned;
        else if (d.date === today) ahead += Math.max(0, d.planned - d.spent);
    }
    const projected = spentBudget + ahead;
    const budget = intake.budget;
    return {
        currency,
        budget,
        phase,
        today,
        planned: roundAll(planned),
        spent: roundAll(spent),
        days: days.map((d) => ({ ...d, planned: round(d.planned), spent: round(d.spent) })),
        spentBudget: round(spentBudget),
        plannedTotal: round(plannedTotal),
        projected: round(projected),
        over: budget > 0 ? round(Math.max(0, projected - budget)) : 0,
        otherCurrency,
        undated: round(undated),
    };
}

function roundAll(r: Record<Category, number>): Record<Category, number> {
    const out = zero();
    for (const c of CATEGORIES) out[c] = round(r[c]);
    return out;
}

// ---- staying within the budget ----------------------------------------------------------------------------

export interface Drop {
    placeId: string;
    name: string;
    date: string;
    cost: number;
    // a must-see: offered, never chosen for the traveler
    must: boolean;
}

export interface BudgetFit {
    // the first day that may change: tomorrow during the trip, the first day before it
    from: string;
    // every paid sight still ahead: optional ones first, then must-sees, each costliest first
    options: Drop[];
    // the optional sights that bring the trip back within the budget, or as close as they can
    suggested: string[];
    saves: number;
    // still over by this much after the suggestion
    short: number;
    // the meals still ahead and what the plan expects them to cost: the plan's estimates, not real prices
    meals: { count: number; cost: number };
}

// what could be left out of the rest of the trip so it ends within the budget. it suggests optional sights that
// cost money, costliest first, until the projection is under; must-see places are offered but left to the
// traveler, and meals and days already lived are never touched. null when there is nothing to fit (no budget,
// not over, or the trip is over)
export function fitBudget(draft: Draft, evaluation: Evaluation, registry: Registry, money: Spending): BudgetFit | null {
    if (money.over <= 0 || money.phase === "after") return null;
    const dates = evaluation.days.map((d) => d.date);
    const from = money.phase === "before" ? dates[0] : (dates.find((d) => d > money.today) ?? "");
    if (!from) return null;

    // a plan without a state has no priorities: every paid sight is optional
    const must = new Set(draft.state?.list.items.filter((i) => i.priority === "must" && !i.meal).map((i) => i.place_id) ?? []);
    const seen = new Set<string>();
    const options: Drop[] = [];
    const meals = { count: 0, cost: 0 };
    for (const day of evaluation.days) {
        if (day.date < from) continue;
        for (const s of day.stops) {
            if (s.meal) {
                meals.count++;
                meals.cost += s.cost;
                continue;
            }
            if (s.cost <= 0 || s.placeId === draft.hotel_place_id || seen.has(s.placeId)) continue;
            seen.add(s.placeId);
            options.push({ placeId: s.placeId, name: registry[s.placeId]?.name ?? s.name, date: day.date, cost: s.cost, must: must.has(s.placeId) });
        }
    }
    options.sort((a, b) => Number(a.must) - Number(b.must) || b.cost - a.cost);

    const suggested: string[] = [];
    let saves = 0;
    for (const o of options) {
        if (o.must || saves >= money.over) break;
        suggested.push(o.placeId);
        saves += o.cost;
    }
    return { from, options, suggested, saves: round(saves), short: round(Math.max(0, money.over - saves)), meals: { count: meals.count, cost: round(meals.cost) } };
}

// the plan without the chosen places from `from` on, to build again: a new state for lib/trip.ts buildTrip (via
// /api/revise), or, for a plan with no state, its days without those stops, to be checked again
export function leaveOut(draft: Draft, evaluation: Evaluation, from: string, placeIds: string[]): { state: TripState } | { draft: Draft } {
    const gone = new Set(placeIds);
    const state = draft.state;
    if (!state) return { draft: { ...draft, days: draft.days.map((d) => (d.date < from ? d : { ...d, stops: d.stops.filter((s) => s.meal || !gone.has(s.place_id)) })) } };
    // where each place is now, so the days already lived stay as they were
    const placed = new Map<string, string>();
    for (const d of evaluation.days) for (const s of d.stops) if (!s.meal && !placed.has(s.placeId)) placed.set(s.placeId, d.date);
    const items = state.list.items
        .filter((i) => i.meal || !gone.has(i.place_id))
        // a spare paid sight would just be put back into the freed time: only free ones stay as spares
        .filter((i) => i.meal || i.priority === "must" || placed.has(i.place_id) || i.cost_per_person <= 0)
        .map((i) => {
            const on = placed.get(i.place_id);
            return !i.meal && on && on < from && !i.day ? { ...i, day: on } : i;
        });
    return { state: { ...state, list: { ...state.list, items } } };
}

// ---- after the trip ---------------------------------------------------------------------------------------

export interface Recap {
    spentBudget: number;
    budget: number;
    plannedTotal: number;
    // spent minus budget: below zero is money left over
    vsBudget: number;
    vsPlan: number;
    lodging: number;
    perDay: number;
    // the day with the most spent, and the biggest single expenses
    topDay: DayMoney | null;
    biggest: Expense[];
    // categories that went over their plan, most over first
    overPlan: { category: Category; planned: number; spent: number }[];
    receipts: number;
    count: number;
}

export function recap(money: Spending, expenses: Expense[]): Recap {
    const counted = expenses.filter((e) => e.currency.trim().toUpperCase() === money.currency);
    const days = money.days.length || 1;
    const topDay = money.days.reduce<DayMoney | null>((a, d) => (d.spent > 0 && (!a || d.spent > a.spent) ? d : a), null);
    const overPlan = BUDGET_CATEGORIES.filter((c) => money.spent[c] > money.planned[c])
        .map((c) => ({ category: c, planned: money.planned[c], spent: money.spent[c] }))
        .sort((a, b) => b.spent - b.planned - (a.spent - a.planned));
    return {
        spentBudget: money.spentBudget,
        budget: money.budget,
        plannedTotal: money.plannedTotal,
        vsBudget: round(money.spentBudget - money.budget),
        vsPlan: round(money.spentBudget - money.plannedTotal),
        lodging: money.spent.lodging,
        perDay: round(money.spentBudget / days),
        topDay,
        biggest: [...counted].sort((a, b) => b.amount - a.amount).slice(0, 3),
        overPlan,
        receipts: expenses.filter((e) => e.receiptUrl).length,
        count: expenses.length,
    };
}
