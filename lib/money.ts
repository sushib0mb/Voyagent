import { cityLegs, isMultiCity, legIntake, nightRate } from "./cities";
import type { Draft, Evaluation, Intake, Issue, LocalCosts, Registry, TripState } from "./types";

// what a trip costs: what was spent (the traveler's expenses), what the plan expects, and how to bring the rest
// of the trip back within the budget. no network and no model: everything here is arithmetic on the saved plan.
// the budget is the whole trip: flights, the stay, food, sights, getting around, shopping and the rest. the plan
// expects the sights and meals at the planner's prices, the rides, the stay at the traveler's nightly price (else the
// planner's estimate of a typical night) and the flights at the traveler's figure (none until known)

export const CATEGORIES = ["flights", "lodging", "transport", "activity", "food", "shopping", "other"] as const;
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
    // how many of the travelers share it; 1 when one person paid only for themselves
    split: number;
    // who paid it and who shares it (people on the trip, lib/settle.ts); null shared means everyone
    paidBy: string | null;
    sharedWith: string[] | null;
    // a short-lived link to the receipt photo, when there is one
    receiptUrl: string | null;
}

// the nightly price the plan counts for the stay: the traveler's own, else the planner's estimate of a typical night
export function stayNight(intake: Intake, local?: Partial<LocalCosts>): { rate: number; estimated: boolean } {
    if (typeof intake.lodgingNight === "number") return { rate: intake.lodgingNight, estimated: false };
    return { rate: local?.lodging_night ?? 0, estimated: true };
}

// what the trip costs before any sight: the nights and the flights
export function fixedCosts(intake: Intake, local?: Partial<LocalCosts>): { lodging: number; lodgingNight: number; lodgingEstimated: boolean; flights: number } {
    // several cities: each city's nights at its own price, and the moves between them with the flights
    if (isMultiCity(intake)) {
        const parts = cityLegs(intake).map((_, k) => fixedCosts(legIntake(intake, k), local));
        const lodging = parts.reduce((a, p) => a + p.lodging, 0);
        return { lodging, lodgingNight: intake.nights > 0 ? lodging / intake.nights : 0, lodgingEstimated: parts.some((p) => p.lodgingEstimated), flights: parts.reduce((a, p) => a + p.flights, 0) };
    }
    const night = stayNight(intake, local);
    return { lodging: night.rate * intake.nights, lodgingNight: night.rate, lodgingEstimated: night.estimated, flights: intake.flightsCost ?? 0 };
}

// the over-budget note, worded the same by the checker and a budget change. it says what the estimate leaves out
export function overBudgetText(total: number, intake: Intake, lodgingEstimated: boolean): string {
    const c = intake.currency;
    const flying = !!(intake.arrivalAirport?.trim() || intake.departureAirport?.trim());
    const notes = [lodgingEstimated && "the stay at a typical night's price", flying && typeof intake.flightsCost !== "number" && "no flights yet"].filter(Boolean);
    return `estimated ${Math.round(total)} ${c} is over the ${intake.budget} ${c} budget (flights, the stay, food, sights and getting around${notes.length ? `; ${notes.join(", ")}` : ""})`;
}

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
    // spent against the budget so far (trip currency, every category)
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
    // one traveler's part of what was spent (each expense divided by the people sharing it)
    share: number;
    // the plan's stay is the planner's estimate of a typical night, not the traveler's price
    stayEstimated: boolean;
    // the trip flies but the flights' price is not known: the plan leaves them out until they are recorded
    flightsUnknown: boolean;
    // the plan has no price for the stay (no nightly price, and planned before the planner estimated one)
    stayUnknown: boolean;
}

// the date in the trip's own time zone, YYYY-MM-DD
export function tripToday(timezone: string, now = new Date()): string {
    try {
        return new Intl.DateTimeFormat("en-CA", { timeZone: timezone || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    } catch {
        return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    }
}

const zero = (): Record<Category, number> => ({ flights: 0, lodging: 0, transport: 0, activity: 0, food: 0, shopping: 0, other: 0 });
const round = (n: number) => Math.round(n * 100) / 100;

// what the plan expects to spend on one day (the i-th): sights and meals at their stops, rides on the legs, the car, a
// night of the stay on every day but the last, and the flights on the first
function plannedDay(intake: Intake, evaluation: Evaluation, i: number): Record<Category, number> {
    const day = evaluation.days[i];
    const out = zero();
    for (const s of day.stops) out[s.meal ? "food" : "activity"] += s.cost;
    for (const l of day.legs) out.transport += l.cost;
    if (intake.getAround === "car") out.transport += intake.carDailyRate;
    if (i < intake.nights) out.lodging += nightRate(intake, day.date, evaluation.totals.lodgingNight ?? 0);
    if (i === 0) out.flights += intake.flightsCost ?? 0;
    // a move between cities on its day
    if (isMultiCity(intake)) for (const [k, leg] of cityLegs(intake).slice(1).entries()) if (leg.startDate === day.date) out.flights += intake.moreCities![k].travelCost ?? 0;
    return out;
}

// paid in one go rather than day by day: projected as a whole (spending)
const LUMP: Category[] = ["flights", "lodging"];
const sum = (r: Record<Category, number>) => CATEGORIES.reduce((a, c) => a + r[c], 0);

export function spending(intake: Intake, evaluation: Evaluation, expenses: Expense[], now = new Date()): Spending {
    const currency = intake.currency.trim().toUpperCase();
    const today = tripToday(evaluation.timezone, now);
    const dates = evaluation.days.map((d) => d.date);
    const start = dates[0] ?? intake.startDate;
    const end = dates[dates.length - 1] ?? intake.startDate;
    const phase: Phase = today < start ? "before" : today > end ? "after" : "during";

    const planned = zero();
    // each day's plan and spending without the stay and the flights, which are projected on their own (below)
    const daily = new Map<string, { planned: number; spent: number }>();
    const days: DayMoney[] = evaluation.days.map((d, i) => {
        const p = plannedDay(intake, evaluation, i);
        for (const c of CATEGORIES) planned[c] += p[c];
        daily.set(d.date, { planned: sum(p) - p.flights - p.lodging, spent: 0 });
        return { date: d.date, planned: sum(p), spent: 0 };
    });

    const spent = zero();
    const otherCurrency: Expense[] = [];
    let undated = 0;
    let share = 0;
    for (const e of expenses) {
        if (e.currency.trim().toUpperCase() !== currency) {
            otherCurrency.push(e);
            continue;
        }
        // a category this version does not know counts as other
        const category: Category = CATEGORIES.includes(e.category) ? e.category : "other";
        spent[category] += e.amount;
        share += e.amount / Math.max(1, e.split || 1);
        const day = e.day ? days.find((d) => d.date === e.day) : undefined;
        if (day) day.spent += e.amount;
        else undated += e.amount;
        if (day && !LUMP.includes(category)) daily.get(day.date)!.spent += e.amount;
    }

    const spentBudget = sum(spent);
    const plannedTotal = sum(planned);
    // the days still to come count at their plan; today counts at whichever is more, its plan or what is already
    // spent on it, since part of today's plan may not have been paid yet. the stay and the flights are usually paid in
    // one go, often before the trip, so they count at whichever is more, their plan or what was recorded, never both
    let ahead = 0;
    for (const d of days) {
        if (phase === "after") break;
        const own = daily.get(d.date)!;
        if (d.date > today) ahead += own.planned;
        else if (d.date === today) ahead += Math.max(0, own.planned - own.spent);
    }
    const lump = LUMP.reduce((a, c) => a + (phase === "after" ? spent[c] : Math.max(spent[c], planned[c])), 0);
    const projected = spentBudget - LUMP.reduce((a, c) => a + spent[c], 0) + ahead + lump;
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
        share: round(share),
        stayEstimated: typeof intake.lodgingNight !== "number" && (evaluation.totals.lodgingNight ?? 0) > 0,
        stayUnknown: intake.nights > 0 && planned.lodging === 0,
        flightsUnknown: !!(intake.arrivalAirport?.trim() || intake.departureAirport?.trim()) && typeof intake.flightsCost !== "number",
    };
}

// what the plan costs against the budget: flights, the stay, sights, meals, rides and the car. worked out from the
// days rather than read from the saved totals, so trips checked before the budget covered everything add up the same
export function plannedTotal(intake: Intake, evaluation: Evaluation): number {
    return round(evaluation.days.reduce((a, _, i) => a + sum(plannedDay(intake, evaluation, i)), 0));
}

// the plan with a new budget, without planning again: the budget, the totals' copy of it and the over-budget
// note (worded as lib/checker.ts words it) change; nothing else does
export function withBudget<P extends { intake: Intake; evaluation: Evaluation }>(plan: P, budget: number): P {
    const { intake, evaluation } = plan;
    const total = plannedTotal(intake, evaluation);
    const issues: Issue[] = evaluation.issues.filter((i) => i.code !== "over_budget");
    if (total > budget) {
        issues.push({ level: "error", code: "over_budget", message: overBudgetText(total, { ...intake, budget }, evaluation.totals.lodgingEstimated ?? false) });
    }
    return { ...plan, intake: { ...intake, budget }, evaluation: { ...evaluation, issues, totals: { ...evaluation.totals, budget } } };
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
}

// what could be left out of the rest of the trip so it ends within the budget. it suggests optional sights that
// cost money, costliest first, until the projection is under; must-see places are offered but left to the
// traveler, and restaurants and days already lived are never touched. null when there is nothing to fit (no budget,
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
    for (const day of evaluation.days) {
        if (day.date < from) continue;
        for (const s of day.stops) {
            if (s.meal || s.cost <= 0 || s.placeId === draft.hotel_place_id || seen.has(s.placeId)) continue;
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
    return { from, options, suggested, saves: round(saves), short: round(Math.max(0, money.over - saves)) };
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
    const overPlan = CATEGORIES.filter((c) => money.spent[c] > money.planned[c])
        .map((c) => ({ category: c, planned: money.planned[c], spent: money.spent[c] }))
        .sort((a, b) => b.spent - b.planned - (a.spent - a.planned));
    return {
        spentBudget: money.spentBudget,
        budget: money.budget,
        plannedTotal: money.plannedTotal,
        vsBudget: round(money.spentBudget - money.budget),
        vsPlan: round(money.spentBudget - money.plannedTotal),
        perDay: round(money.spentBudget / days),
        topDay,
        biggest: [...counted].sort((a, b) => b.amount - a.amount).slice(0, 3),
        overPlan,
        receipts: expenses.filter((e) => e.receiptUrl).length,
        count: expenses.length,
    };
}
