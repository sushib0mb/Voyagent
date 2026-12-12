import type { Category } from "./money";
import type { Person } from "./settle";
import type { Draft, Evaluation, Intake } from "./types";

// believable spending for a demo trip (the dev drawer's "Add sample spending", the demo seed): the stay, each paid
// sight and meal on the plan at its planned price (already for the whole party), a day's rides and some shopping,
// paid by the trip's people in turn and shared by all, so Money has a budget to compare and a settle-up to show

export interface SampleExpense {
    amount: number;
    currency: string;
    category: Category;
    note: string | null;
    day: string | null;
    placeId: string | null;
    split: number;
    paidBy: string | null;
    sharedWith: string[] | null;
}

// lump: one line per kind of spending instead of one per stop and day, for a trip only seen as a total
export function sampleSpending(plan: { intake: Intake; draft: Draft; evaluation: Evaluation }, people: Person[], upTo?: string, lump = false): SampleExpense[] {
    const { intake, draft, evaluation } = plan;
    const currency = intake.currency;
    const party = Math.max(1, intake.adults + intake.kids);
    const split = Math.max(people.length, 1);
    let turn = 0;
    const payer = () => (people.length ? people[turn++ % people.length].id : null);
    const out: SampleExpense[] = [];
    const add = (amount: number, category: Category, note: string, day: string | null, placeId: string | null = null) =>
        amount > 0 && out.push({ amount: Math.round(amount * 100) / 100, currency, category, note, day, placeId, split, paidBy: payer(), sharedWith: null });

    const night = intake.lodgingNight ?? (draft.local_costs as { lodging_night?: number }).lodging_night ?? 0;
    add(night * intake.nights, "lodging", `${intake.nights} nights`, intake.startDate);
    for (const day of evaluation.days) {
        if (upTo && day.date > upTo) break;
        for (const s of day.stops) {
            if (s.cost <= 0) continue;
            add(s.cost, s.meal ? "food" : "activity", s.name, day.date, s.placeId);
        }
        add(6 * party, "transport", "day passes and rides", day.date);
    }
    const last = evaluation.days.filter((d) => !upTo || d.date <= upTo).at(-1);
    if (last) add(48, "shopping", "souvenirs", last.date);
    if (!lump) return out;
    const kinds = new Map<Category, SampleExpense>();
    for (const e of out) {
        const had = kinds.get(e.category);
        if (had) had.amount = Math.round((had.amount + e.amount) * 100) / 100;
        else kinds.set(e.category, { ...e, note: e.category === "lodging" ? e.note : null, placeId: null });
    }
    return [...kinds.values()];
}
