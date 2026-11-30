import { haversineKm, searchPlaces } from "./geo";
import { mealMisfit, type MealSlotInfo, type ScheduleResult } from "./scheduler";
import type { MealPick, Place, Registry } from "./types";

// restaurants around a meal slot. the agent chooses from these with reviews from web search; when it cannot,
// e.g. a meal lost its restaurant after the final check moved a day, the app picks one itself

const RESTAURANT = /amenity=(restaurant|cafe|pub|food_court)/;
const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;
export const CANDIDATE_RADIUS_M = 700;

// places near the slot that serve food, are open for the whole meal and are not out of the way, nearest first
export async function nearbyRestaurants(slot: MealSlotInfo, radiusM = CANDIDATE_RADIUS_M): Promise<Place[]> {
    const hits = await searchPlaces(slot.center, "restaurant", radiusM).catch(() => [] as Place[]);
    return hits.filter((p) => (RESTAURANT.test(p.kind) || (slot.kind === "lunch" && p.kind === "amenity=fast_food")) && mealMisfit(slot, p) === null);
}

// a pick without reviews: places with more to go on first (a wikipedia entry, a website, a listed cuisine), then the
// nearest. names only in another script are skipped, the traveler could not read them. `local` favours the
// destination's own cooking, e.g. /thai|noodle/
export function bestRestaurant(candidates: Place[], slot: MealSlotInfo, taken: Set<string>, local?: RegExp): Place | undefined {
    const rank = (p: Place) => (local && p.cuisine && local.test(p.cuisine) ? 4 : 0) + (p.notable ? 3 : 0) + (p.website ? 1 : 0) + (p.cuisine ? 1 : 0);
    return candidates
        .filter((p) => !taken.has(p.id) && LATIN.test(p.name))
        .sort((a, b) => rank(b) - rank(a) || haversineKm(slot.center, a) - haversineKm(slot.center, b))[0];
}

export const cuisineNote = (p: Place) => (p.cuisine ? `${p.cuisine.replace(/_/g, " ").replace(/;/g, ", ")} food` : undefined);

// restaurants for the meals a schedule left open, one per slot, never one already used or one the traveler removed
export async function autoMeals(result: ScheduleResult, registry: Registry, avoid: string[] = [], local?: RegExp): Promise<MealPick[]> {
    const taken = new Set([...result.meals.map((m) => m.place_id), ...avoid]);
    const out: MealPick[] = [];
    for (const slot of result.slots) {
        if (slot.chosen) continue;
        const p = bestRestaurant(await nearbyRestaurants(slot), slot, taken, local);
        if (!p) continue;
        registry[p.id] ??= p;
        taken.add(p.id);
        out.push({ kind: slot.kind, place_id: p.id, cost_per_person: result.mealCost, note: cuisineNote(p), date: slot.date, after: slot.from.id, before: slot.to.id, auto: true });
    }
    return out;
}
