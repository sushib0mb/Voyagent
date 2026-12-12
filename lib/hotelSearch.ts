import { cityLegs, isMultiCity, legRegistry, splitDraft, stayLabel } from "./cities";
import { haversineKm, localToUtc, searchPlaces, timezoneAt } from "./geo";
import { stayIntake, type HotelOption, type HotelOptions } from "./hotels";
import { transitDurations } from "./routing";
import { estimate } from "./rules";
import { addDays, timetableDate } from "./time";
import type { Draft, Intake, Place, Registry } from "./types";

// hotel candidates near the trip's sights, from the free map search, each scored by its average transit time
// to those sights with Transitous's batched one-to-many endpoint (the scheduler's transitDurations). no model
// call: the whole thing is a few map searches and one transit request per candidate

const LODGING = /^tourism=(hotel|hostel|guest_house|motel|apartment)$/;
// candidates nearest the sights' middle that get a transit score; the best `count` of them are offered
const SCORED = 6;

// a trip of several cities' own places: each city's centre, hotel and the stops of the moves (lib/cities.ts)
const CITY_PLACE = /^(CITY|HOTEL|LEAVE|REACH)\d+$/;

// the plan's sights: every stop that is not a meal, the base or an airport, once each
export function tripSights(draft: Draft, registry: Registry): Place[] {
    const seen = new Set([draft.hotel_place_id, "ARR", "DEP"]);
    const out: Place[] = [];
    for (const d of draft.days)
        for (const s of d.stops) {
            if (s.meal || seen.has(s.place_id) || CITY_PLACE.test(s.place_id) || !registry[s.place_id]) continue;
            seen.add(s.place_id);
            out.push(registry[s.place_id]);
        }
    return out;
}

const middle = (ps: Place[]) => ({ lat: ps.reduce((a, p) => a + p.lat, 0) / ps.length, lon: ps.reduce((a, p) => a + p.lon, 0) / ps.length });

// hotels for the trip, or on a trip of several cities for city k (0 the first): measured against that city's own
// sights only, so a hotel in San Francisco is never scored by the rides to Las Vegas
export async function hotelOptions(trip: Intake, whole: Draft, all: Registry, opts: { count?: number; city?: number; signal?: AbortSignal } = {}): Promise<HotelOptions> {
    const multi = isMultiCity(trip);
    const k = multi ? (opts.city ?? 0) : 0;
    const legs = cityLegs(trip);
    if (!legs[k]) throw new Error(`the trip has no city ${k + 1}`);
    const intake = stayIntake(trip, k);
    const draft = multi ? splitDraft(whole, trip, all)[k] : whole;
    const registry = multi ? legRegistry(all, trip, k, draft.hotel_place_id) : all;
    const count = opts.count ?? 3;
    const sights = tripSights(draft, registry);
    if (!sights.length) throw new Error(multi ? `the plan has no sights in ${stayLabel(trip, k)} yet, so there is nothing to measure hotels against` : "the plan has no sights yet, so there is nothing to measure hotels against");
    const center = middle(sights);
    const spread = Math.max(...sights.map((s) => haversineKm(center, s)));
    const mode = intake.getAround === "car" ? "drive" : "transit";

    // hotels around the middle of the sights; a wider box when the first finds too few
    const found = new Map<string, Place>();
    const current = registry[draft.hotel_place_id];
    // the base itself is offered apart (as `base`), also when it sits under a city's fixed id
    const names = new Set<string>(current ? [current.name.trim().toLowerCase()] : []);
    const radius = Math.min(4000, Math.max(1200, spread * 600));
    for (const r of [radius, radius * 2.5]) {
        opts.signal?.throwIfAborted();
        for (const p of await searchPlaces(center, "hotel", r)) {
            const name = p.name.trim().toLowerCase();
            if (!LODGING.test(p.kind) || found.has(p.id) || names.has(name) || p.id === draft.hotel_place_id) continue;
            found.set(p.id, p);
            names.add(name);
        }
        if (found.size >= SCORED) break;
    }
    const candidates = [...found.values()].sort((a, b) => haversineKm(center, a) - haversineKm(center, b)).slice(0, SCORED);

    // one typical weekday morning within the published timetables, as the scheduler measures
    const tz = timezoneAt(center);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    const day = intake.nights > 0 ? addDays(intake.startDate, 1) : intake.startDate;
    const departUtc = localToUtc(timetableDate(day, today, 7), 10 * 60, tz);

    async function score(p: Place): Promise<HotelOption> {
        opts.signal?.throwIfAborted();
        const real = mode === "transit" ? await transitDurations(p, sights, departUtc).catch(() => sights.map(() => null)) : [];
        let estimated = 0;
        const minutes = sights.map((s, i) => {
            const km = haversineKm(p, s);
            if (mode === "drive") return estimate.driveMin(km);
            const walk = estimate.walkMin(km);
            const ride = real[i];
            if (walk <= intake.maxWalkMin) return Math.min(walk, ride ?? Infinity);
            if (ride !== null && ride !== undefined) return ride;
            estimated++;
            return estimate.transitMin(km);
        });
        return { place: p, avgMin: minutes.reduce((a, m) => a + m, 0) / minutes.length, estimated: mode === "drive" ? 0 : estimated };
    }

    // one after another: the transit api asks for a gap between requests (lib/http.ts paces them anyway)
    const scored: HotelOption[] = [];
    for (const c of candidates) scored.push(await score(c));
    const base = current ? await score(current) : null;
    scored.sort((a, b) => a.avgMin - b.avgMin);
    return { options: scored.slice(0, count), base, stops: sights.length, mode, ...(multi ? { city: k, cityName: stayLabel(trip, k) } : {}) };
}
