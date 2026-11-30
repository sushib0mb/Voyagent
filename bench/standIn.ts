import { autoMeals } from "../lib/meals";
import { gapSuggestions } from "../lib/planSession";
import { schedule } from "../lib/scheduler";
import { buildTrip, checkSchedule, fromSaved, type Built } from "../lib/trip";
import type { Intake, Registry, Shortlist, ShortlistItem, TripState } from "../lib/types";

// the planner's flow with fixed rules where claude would choose, so the scheduler and the checks can be measured
// for free: sights near free time are added from the suggestions, restaurants are picked by bestRestaurant

const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;

export interface Taste {
    mealCost: { lunch: number; dinner: number };
    // the destination's own cooking, favoured when picking restaurants
    local?: RegExp;
}

export async function standIn(intake: Intake, start: Shortlist, registry: Registry, taste: Taste): Promise<Built> {
    let list = start;
    let r = await schedule(intake, list, registry);
    // what claude is told to do with free time: add a sight near it, as a spare
    for (let round = 0; round < 2 && r.gaps.length; round++) {
        const ideas = await gapSuggestions(r, list, registry);
        const added: ShortlistItem[] = [];
        for (const { places } of ideas) {
            const p = places.find((x) => LATIN.test(x.name) && !added.some((a) => a.place_id === x.id));
            if (p) added.push({ place_id: p.id, priority: "nice", duration_min: p.kind.startsWith("leisure=park") ? 45 : 75, cost_per_person: 0 });
        }
        if (!added.length) break;
        list = { ...list, items: [...list.items, ...added] };
        r = await schedule(intake, list, registry, { previous: r.draft });
    }
    // the real transit check before meals, as schedule_trip runs it once the shortlist is big enough
    const checked = await checkSchedule(intake, list, registry, r);
    r = checked.result;
    // what claude does in choose_meals, with fixed taste instead of reviews
    const meals = (await autoMeals(r, registry, [], taste.local)).map((m) => ({ ...m, auto: undefined, cost_per_person: taste.mealCost[m.kind] }));
    return buildTrip(intake, { list, meals }, registry, { previous: r.draft, fillMeals: true, feedback: checked.feedback });
}

// a revision as the planner's edit tool makes it: the changed trip is scheduled with the times the plan was arranged
// with, checked with real transit before meals, open meals get a restaurant, then the final check
export async function revise(intake: Intake, before: Built, registry: Registry, edit: (s: TripState) => TripState): Promise<Built> {
    const state = edit(before.state);
    const feedback = fromSaved(state.times);
    const r = await schedule(intake, state.list, registry, { previous: before.draft, meals: state.meals, feedback });
    const checked = await checkSchedule(intake, state.list, registry, r, { meals: r.meals, feedback });
    const extra = await autoMeals(checked.result, registry, state.rejected ?? []);
    return buildTrip(intake, { ...state, meals: [...checked.result.meals, ...extra] }, registry, { previous: checked.result.draft, fillMeals: true, feedback: checked.feedback });
}
