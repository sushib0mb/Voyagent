import { haversineKm, searchPlaces } from "./geo";
import type { Gap, ScheduleResult } from "./scheduler";
import type { Place, Registry, Shortlist, ShortlistItem } from "./types";

// sights for the free time a free edit leaves (the remove button, MCP remove_stop), when the shortlist has no spares
// left to fill it. the same idea as lib/meals.ts for restaurants: a few free map searches around the stop before each
// gap, ranked without reviews, no model call. the new sights are extras ("nice"), so the scheduler puts them where
// they fit best and leaves them out if they do not

// kinds of place worth a visit, and how long a visit takes when nobody said
const VISIT: [RegExp, number][] = [
    [/^tourism=(zoo|aquarium|theme_park)$/, 120],
    [/^tourism=museum$/, 90],
    [/^tourism=gallery$|^amenity=arts_centre$/, 60],
    [/^leisure=(park|garden|nature_reserve)$/, 45],
    [/^tourism=attraction$|^amenity=marketplace$/, 45],
    [/^tourism=viewpoint$|^amenity=place_of_worship$|^historic=(castle|monument|memorial|ruins|building|fort)$/, 30],
];
const KEYWORDS = ["museum", "attraction", "park", "gallery", "viewpoint"];
const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;
export const SIGHT_RADIUS_M = 1200;
// gaps searched per edit, largest first: each one costs a few map searches
const MAX_GAPS = 3;
// a gap counts as filled once its new visits plus travel add up to this much of it
const TRAVEL_MIN = 20;

export const visitMinutes = (kind: string) => VISIT.find(([re]) => re.test(kind))?.[1];

// the stops around a gap that are sights the traveler could take instead, best first: places with more to go on (a
// wikipedia entry, a website), then the nearest to where the gap starts. never one already on the trip, one the
// traveler removed, the base, or one whose name they could not read
export function pickSights(candidates: Place[], gap: Gap, taken: Set<string>, takenNames: Set<string>): Place[] {
    const rank = (p: Place) => (p.notable ? 2 : 0) + (p.website ? 1 : 0);
    const seen = new Set<string>();
    return candidates
        .filter((p) => {
            const name = p.name.trim().toLowerCase();
            if (taken.has(p.id) || takenNames.has(name) || seen.has(name) || !LATIN.test(p.name) || visitMinutes(p.kind) === undefined) return false;
            seen.add(name);
            return true;
        })
        .sort((a, b) => rank(b) - rank(a) || haversineKm(gap.after, a) - haversineKm(gap.after, b));
}

async function around(gap: Gap): Promise<Place[]> {
    const found = new Map<string, Place>();
    for (const k of KEYWORDS) for (const p of await searchPlaces(gap.after, k, SIGHT_RADIUS_M).catch(() => [] as Place[])) found.set(p.id, p);
    return [...found.values()];
}

// extras for the schedule's free time, added to `registry` so the plan can show them. empty when the shortlist
// still has room to spare (the free time is then about fit, not a lack of sights) or nothing suitable is near
export async function nearbySights(result: ScheduleResult, list: Shortlist, registry: Registry, avoid: string[] = []): Promise<ShortlistItem[]> {
    if (!result.pool.short || !result.gaps.length) return [];
    const taken = new Set([list.hotel_place_id, ...list.items.map((i) => i.place_id), ...avoid]);
    const takenNames = new Set(list.items.map((i) => (i.name_en ?? registry[i.place_id]?.name ?? "").trim().toLowerCase()).filter(Boolean));
    const out: ShortlistItem[] = [];
    for (const gap of [...result.gaps].sort((a, b) => b.minutes - a.minutes).slice(0, MAX_GAPS)) {
        let filled = 0;
        for (const p of pickSights(await around(gap), gap, taken, takenNames)) {
            if (filled >= gap.minutes) break;
            const minutes = visitMinutes(p.kind)!;
            registry[p.id] ??= p;
            taken.add(p.id);
            takenNames.add(p.name.trim().toLowerCase());
            out.push({ place_id: p.id, priority: "nice", duration_min: minutes, cost_per_person: 0, note: "added to fill free time; entry price not known" });
            filled += minutes + TRAVEL_MIN;
        }
    }
    return out;
}
