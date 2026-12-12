import { haversineKm } from "./distance";
import { addDays } from "./time";
import type { MovesBy } from "./rules";
import type { CityStop, DaySetting, Draft, DraftDay, Intake, MealPick, Place, Registry, Shortlist, ShortlistItem } from "./types";

// a trip that visits several cities (Las Vegas, then San Francisco) is planned as one city at a time: each city is
// an ordinary one-city trip for the scheduler and the checker (lib/legs.ts runs them), whose flight out is the move
// to the next city and whose flight in is the move from the one before. the day of a move belongs to both cities:
// the morning in the first, the evening in the next, joined on one day. pure, safe in the browser
//
// the places of a move are kept in the registry under fixed ids, found once when the trip starts (lib/agent.ts):
// CITY<k> the centre of city k, HOTEL<k> its hotel (the centre when none was given), LEAVE<k> and REACH<k> the
// airport or station the move into city k leaves from and reaches. k counts from 1, the first later city

export interface CityLeg {
    index: number;
    destination: string;
    startDate: string;
    nights: number;
    // the day the traveler leaves this city (its last day, shared with the next city's first)
    endDate: string;
}

export const moreCities = (intake: Intake): CityStop[] => intake.moreCities ?? [];
export const isMultiCity = (intake: Intake) => moreCities(intake).length > 0;

// the nights in the first city: the trip's nights less those in the later ones
export const firstCityNights = (intake: Intake) => intake.nights - moreCities(intake).reduce((a, c) => a + c.nights, 0);

export function cityLegs(intake: Intake): CityLeg[] {
    const legs: CityLeg[] = [];
    let start = intake.startDate;
    const nights = [firstCityNights(intake), ...moreCities(intake).map((c) => c.nights)];
    const names = [intake.destination, ...moreCities(intake).map((c) => c.destination)];
    for (const [index, n] of nights.entries()) {
        legs.push({ index, destination: names[index], startDate: start, nights: n, endDate: addDays(start, n) });
        start = addDays(start, n);
    }
    return legs;
}

const ORDINAL = ["first", "second", "third", "fourth", "fifth", "sixth"];
const sameName = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();

// a stay's name: the city, and which visit when the trip comes back to it ("Rome (second stay)")
export function stayLabel(intake: Intake, k: number): string {
    const legs = cityLegs(intake);
    const name = legs[k]?.destination ?? "";
    const visits = legs.filter((l) => sameName(l.destination, name));
    if (visits.length < 2) return name;
    const n = visits.findIndex((l) => l.index === k);
    return `${name} (${ORDINAL[n] ?? `${n + 1}th`} stay)`;
}

// the stays a traveler's words name: "Rome (second stay)" or "Rome 2" one stay, plain "Rome" every visit to it,
// in trip order; [] when no city has that name
export function staysNamed(intake: Intake, text: string): number[] {
    const legs = cityLegs(intake);
    const exact = legs.filter((l) => sameName(stayLabel(intake, l.index), text)).map((l) => l.index);
    if (exact.length) return exact;
    const m = text.trim().match(/^(.*?)\s*(?:#|\(|,)?\s*(\d+)\)?$/);
    if (m) {
        const visits = legs.filter((l) => sameName(l.destination, m[1]));
        const v = visits[Number(m[2]) - 1];
        if (v) return [v.index];
    }
    return legs.filter((l) => sameName(l.destination, text)).map((l) => l.index);
}

// "Las Vegas → San Francisco"
export const tripCities = (intake: Intake) => [intake.destination, ...moreCities(intake).map((c) => c.destination)].join(" → ");

// what is wrong with the cities, in the traveler's words; empty when they fit the trip
export function cityProblems(intake: Intake): string[] {
    const out: string[] = [];
    const more = moreCities(intake);
    if (!more.length) return out;
    if (firstCityNights(intake) < 1) out.push(`the ${intake.nights} nights leave none for ${intake.destination}: give the later cities fewer nights, or the trip more`);
    for (const c of more) {
        if (!c.destination.trim()) out.push("a later city has no name");
        if (c.nights < 0) out.push(`${c.destination} has fewer than 0 nights`);
        if (!/^\d{2}:\d{2}$/.test(c.leaveTime) || !/^\d{2}:\d{2}$/.test(c.arriveTime)) out.push(`the move to ${c.destination} needs a leaving and an arriving time (HH:MM)`);
        else if (c.arriveTime <= c.leaveTime) out.push(`the move to ${c.destination} arrives (${c.arriveTime}) before it leaves (${c.leaveTime}); give local times on the same day`);
    }
    if (more.length && more[more.length - 1].nights < 1 && !intake.departureAirport.trim()) out.push(`${more[more.length - 1].destination} has no nights`);
    return out;
}

// ---- one city as a one-city trip -------------------------------------------------------------------------------

// the hotel of city k: the first city's from the shortlist or draft, a later one's as chosen, else HOTEL<k>
export function cityHotel(k: number, base: { hotel_place_id: string; hotels?: string[] }): string {
    return k === 0 ? base.hotel_place_id : (base.hotels?.[k - 1] ?? `HOTEL${k}`);
}

// city k's own request: its dates and nights, its stay's price, and the moves in and out as its flights. it also
// says how the city is reached and left (MovesBy in lib/rules.ts), so a train is not given an airport's two hours
export function legIntake(intake: Intake, k: number): Intake & MovesBy {
    const more = moreCities(intake);
    const legs = cityLegs(intake);
    const leg = legs[k];
    const into = k > 0 ? more[k - 1] : undefined;
    const out = k < more.length ? more[k] : undefined;
    const last = k === legs.length - 1;
    return {
        ...intake,
        moreCities: undefined,
        destination: leg.destination,
        startDate: leg.startDate,
        nights: leg.nights,
        hotel: into ? into.hotel : intake.hotel,
        lodgingNight: into ? into.lodgingNight : intake.lodgingNight,
        // the trip's flights are counted once, with the first city; each move's price with the city it reaches
        flightsCost: k === 0 ? intake.flightsCost : (into?.travelCost ?? 0),
        arrivalAirport: into ? into.arriveAt || into.hotel || into.destination : intake.arrivalAirport,
        arrivalTime: into ? into.arriveTime : intake.arrivalTime,
        departureAirport: out ? out.leaveFrom || leg.destination : last ? intake.departureAirport : "",
        departureTime: out ? out.leaveTime : last ? intake.departureTime : "",
        // the car is counted once for the whole trip (lib/legs.ts)
        carDailyRate: intake.carDailyRate,
        // the trip's own flights land in the first city and leave from the last
        arriveBy: into ? into.travel : "flight",
        leaveBy: out ? out.travel : "flight",
    };
}

// the registry as city k sees it: ARR and DEP are the places it is reached at and left from. each keeps its own
// id (REACH1, LEAVE1, a hotel), so the merged days still name the right place
export function legRegistry(registry: Registry, intake: Intake, k: number, hotelId: string): Registry {
    const more = moreCities(intake);
    const out: Registry = { ...registry };
    delete out.ARR;
    delete out.DEP;
    const arr = k === 0 ? registry.ARR : (registry[`REACH${k}`] ?? registry[hotelId]);
    const dep = k < more.length ? (registry[`LEAVE${k + 1}`] ?? (more[k].leaveFrom ? undefined : registry[hotelId])) : registry.DEP;
    if (arr) out.ARR = arr;
    if (dep) out.DEP = dep;
    return out;
}

// the hotel the traveler goes back to at the end of `date`: the city slept in that night, the last city on the
// last day. one-city trips: the trip's hotel
export function hotelOn(draft: { hotel_place_id: string; hotels?: string[] }, intake: Intake, date: string): string {
    if (!isMultiCity(intake)) return draft.hotel_place_id;
    const legs = cityLegs(intake);
    const k = legs.findIndex((l) => date >= l.startDate && date < l.endDate);
    return cityHotel(k < 0 ? (date < legs[0].startDate ? 0 : legs.length - 1) : k, draft);
}

// ---- splitting the trip's own data into cities --------------------------------------------------------------

export interface Anchors {
    // each city's base, to put an undated place in the nearest city
    places: Place[];
    legs: CityLeg[];
}

export function anchors(intake: Intake, registry: Registry, base: { hotel_place_id: string; hotels?: string[] }): Anchors {
    const legs = cityLegs(intake);
    const places = legs.map((l) => registry[cityHotel(l.index, base)] ?? registry[`CITY${l.index}`] ?? Object.values(registry)[0]);
    return { places, legs };
}

const inLeg = (leg: CityLeg, date: string) => date >= leg.startDate && date <= leg.endDate;

// the city a place belongs to: the nearest city's base, among the cities a date allows
export function cityOf(a: Anchors, place: { lat: number; lon: number } | undefined, date?: string): number {
    const allowed = a.legs.filter((l) => !date || inLeg(l, date)).map((l) => l.index);
    const pool = allowed.length ? allowed : a.legs.map((l) => l.index);
    if (!place || pool.length === 1) return pool[0];
    return pool.reduce((best, k) => (a.places[k] && haversineKm(place, a.places[k]) < haversineKm(place, a.places[best]) ? k : best), pool[0]);
}

// ---- a city visited more than once (Rome, Florence, then Rome again) --------------------------------------------

// two stays are the same city when the trip names it again ("Rome" then "Rome") and their bases are this close:
// nearest-base alone would then split the city's sights by a few hundred metres, so they are shared out instead.
// neighbouring cities (San Francisco and Oakland, Tokyo and Yokohama) are never merged, however close: their names
// differ. the distance only keeps apart two places that share a name
export const SAME_CITY_KM = 50;

const cityName = (destination: string) => destination.split(",")[0].trim().toLowerCase();

// the stays in the same city as stay k, k included, in trip order
export function sameCity(a: Anchors, k: number): number[] {
    const here = a.places[k];
    const name = cityName(a.legs[k]?.destination ?? "");
    if (!here || !name) return [k];
    return a.legs
        .map((l) => l.index)
        .filter((j) => j === k || (cityName(a.legs[j].destination) === name && a.places[j] && haversineKm(here, a.places[j]) < SAME_CITY_KM));
}

// how many of a city's sights a stay should take: its nights, a stay of no nights (passing through) half a day
const stayWeight = (leg: CityLeg) => Math.max(0.5, leg.nights);

interface Unit {
    // the shortlist items that go together (a `together` group), the first one's place standing for them
    items: ShortlistItem[];
    at: { lat: number; lon: number };
    minutes: number;
}

// a city's sights shared out between its stays: ordered around the city's middle, then cut into runs, each stay
// taking a run in proportion to its nights, the earlier stay first. a run is a part of town, so each stay's days
// still group nearby places. units already placed (`fixed`, by the stay they were planned in) count toward their
// stay's share and are not moved
function shareOut(units: Unit[], stays: number[], legs: CityLeg[], fixed: Map<Unit, number>): Map<Unit, number> {
    const out = new Map<Unit, number>(fixed);
    const free = units.filter((u) => !fixed.has(u));
    if (!free.length) return out;
    const total = units.reduce((a, u) => a + u.minutes, 0);
    const weights = stays.map((k) => stayWeight(legs[k]));
    const wsum = weights.reduce((a, w) => a + w, 0);
    // what each stay still needs to reach its share
    const need = stays.map((k, i) => Math.max(0, (total * weights[i]) / wsum - [...fixed].filter(([, j]) => j === k).reduce((a, [u]) => a + u.minutes, 0)));
    // around the middle, starting after the widest gap, so a run never wraps across the city
    const mid = { lat: units.reduce((a, u) => a + u.at.lat, 0) / units.length, lon: units.reduce((a, u) => a + u.at.lon, 0) / units.length };
    const angle = (u: Unit) => Math.atan2(u.at.lat - mid.lat, (u.at.lon - mid.lon) * Math.cos((mid.lat * Math.PI) / 180));
    const sorted = free.map((u) => ({ u, a: angle(u) })).sort((x, y) => x.a - y.a);
    let cut = 0;
    let widest = -1;
    for (const [i, x] of sorted.entries()) {
        const next = sorted[(i + 1) % sorted.length];
        const gap = (next.a - x.a + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
        if (gap > widest) [widest, cut] = [gap, (i + 1) % sorted.length];
    }
    const ring = [...sorted.slice(cut), ...sorted.slice(0, cut)].map((x) => x.u);
    const freeTotal = ring.reduce((a, u) => a + u.minutes, 0);
    const needSum = need.reduce((a, n) => a + n, 0);
    // the free sights cover what each stay still needs; with nothing needed, plain shares of nights
    const goal = needSum > 0 ? need.map((n) => (freeTotal * n) / needSum) : weights.map((w) => (freeTotal * w) / wsum);
    let i = 0;
    let filled = 0;
    for (const u of ring) {
        // move on once this stay has its share; the last stay takes whatever is left
        while (i < stays.length - 1 && filled + u.minutes / 2 > goal[i]) {
            filled = 0;
            i++;
        }
        out.set(u, stays[i]);
        filled += u.minutes;
    }
    return out;
}

// the stay each place was planned in by an earlier draft, for keeping it there when the trip is built again
function plannedIn(previous: Draft | undefined, intake: Intake, registry: Registry): Map<string, number> {
    const out = new Map<string, number>();
    if (!previous) return out;
    for (const [k, part] of splitDraft(previous, intake, registry).entries()) for (const d of part.days) for (const st of d.stops) if (!out.has(st.place_id)) out.set(st.place_id, k);
    return out;
}

// `previous`: the plan being rebuilt; a sight keeps the stay it was planned in when its city is visited twice
export function splitShortlist(list: Shortlist, intake: Intake, registry: Registry, previous?: Draft): Shortlist[] {
    const a = anchors(intake, registry, list);
    const out: Shortlist[] = a.legs.map((l) => ({
        ...list,
        hotel_place_id: cityHotel(l.index, list),
        hotels: undefined,
        items: [],
        together: undefined,
        apart: undefined,
        days: [],
    }));
    const leg = new Map<string, number>();
    const before = plannedIn(previous, intake, registry);
    // a city visited more than once: its stays, and the sights that are only "nearest" to one of them by chance
    const shared = new Map<string, { stays: number[]; units: Unit[]; fixed: Map<Unit, number> }>();
    const groupOf = new Map<string, string[]>();
    for (const g of list.together ?? []) for (const id of g) if (!groupOf.has(id)) groupOf.set(id, g);
    const unitOf = new Map<string, Unit>();
    for (const i of list.items) {
        // a pin to a day only one city has decides; otherwise the nearest city
        const pinned = i.day && a.legs.filter((l) => inLeg(l, i.day!)).length === 1 ? i.day : undefined;
        const k = cityOf(a, registry[i.place_id], pinned);
        const stays = sameCity(a, k);
        if (!pinned && !i.meal && stays.length > 1) {
            const key = stays.join(",");
            const city = shared.get(key) ?? { stays, units: [], fixed: new Map<Unit, number>() };
            shared.set(key, city);
            // a `together` group is one unit, so it lands in one stay
            const group = groupOf.get(i.place_id);
            const lead = group?.find((id) => unitOf.has(id));
            const unit = lead ? unitOf.get(lead)! : { items: [], at: registry[i.place_id] ?? a.places[k], minutes: 0 };
            if (!lead) city.units.push(unit);
            unit.items.push(i as ShortlistItem);
            unit.minutes += Math.max(30, i.duration_min);
            unitOf.set(i.place_id, unit);
            const was = before.get(i.place_id);
            if (was !== undefined && stays.includes(was) && !city.fixed.has(unit)) city.fixed.set(unit, was);
            continue;
        }
        leg.set(i.place_id, k);
        out[k].items.push(i as ShortlistItem);
    }
    for (const city of shared.values()) {
        for (const [unit, k] of shareOut(city.units, city.stays, a.legs, city.fixed)) {
            for (const i of unit.items) {
                leg.set(i.place_id, k);
                out[k].items.push(i);
            }
        }
    }
    // each city's items in the shortlist's own order
    const order = new Map(list.items.map((i, n) => [i, n]));
    for (const part of out) part.items.sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0));
    for (const key of ["together", "apart"] as const) {
        for (const group of list[key] ?? []) {
            const k = leg.get(group[0]);
            if (k === undefined) continue;
            const same = group.filter((id) => leg.get(id) === k);
            if (same.length > 1) (out[k][key] ??= []).push(same);
        }
    }
    for (const s of list.days ?? []) for (const k of settingLegs(s, a, registry)) out[k].days!.push(s);
    return out;
}

// the cities a day's setting applies to: its date's city, or on a moving day both (a late start is the morning's,
// an early end the evening's); a day already partly lived belongs to the city it was lived in
function settingLegs(s: DaySetting, a: Anchors, registry: Registry): number[] {
    const ks = a.legs.filter((l) => inLeg(l, s.date)).map((l) => l.index);
    if (ks.length < 2) return ks;
    const at = (s.from && registry[s.from]) || (s.done?.length ? registry[s.done[s.done.length - 1].place_id] : undefined);
    if (at) return [cityOf(a, at, s.date)];
    return ks;
}

export function splitMeals(meals: MealPick[], intake: Intake, registry: Registry, base: { hotel_place_id: string; hotels?: string[] }): MealPick[][] {
    const a = anchors(intake, registry, base);
    const out: MealPick[][] = a.legs.map(() => []);
    for (const m of meals) out[cityOf(a, registry[m.place_id] ?? registry[m.after], m.date)].push(m);
    return out;
}

// a whole trip's draft as one draft per city. a moving day is cut at moveAt; a day without it (a draft from before
// the cities, or edited by hand) puts each stop in the nearest city
export function splitDraft(draft: Draft, intake: Intake, registry: Registry): Draft[] {
    const a = anchors(intake, registry, draft);
    const out: Draft[] = a.legs.map((l) => ({ ...draft, hotel_place_id: cityHotel(l.index, draft), hotels: undefined, days: [] }));
    for (const d of draft.days) {
        const ks = a.legs.filter((l) => inLeg(l, d.date)).map((l) => l.index);
        if (!ks.length) continue;
        if (ks.length === 1) {
            out[ks[0]].days.push({ ...d, moveAt: undefined });
            continue;
        }
        const [first, next] = ks;
        const cut = d.moveAt ?? d.stops.filter((s) => cityOf(a, registry[s.place_id], d.date) === first).length;
        out[first].days.push({ date: d.date, stops: d.stops.slice(0, cut), reason: d.reason });
        out[next].days.push({ date: d.date, stops: d.stops.slice(cut), reason: d.reason });
    }
    return out;
}

// the cities' drafts as one: days in order, a moving day's two halves joined with moveAt where the next city starts
export function joinDrafts(parts: Draft[]): Draft {
    const byDate = new Map<string, DraftDay>();
    for (const part of parts) {
        for (const d of part.days) {
            const had = byDate.get(d.date);
            if (!had) byDate.set(d.date, { ...d });
            else {
                const reason = [had.reason, d.reason].filter(Boolean).join(" Then: ");
                byDate.set(d.date, { date: d.date, stops: [...had.stops, ...d.stops], moveAt: had.stops.length, ...(reason ? { reason } : {}) });
            }
        }
    }
    const first = parts[0];
    return {
        ...first,
        hotels: parts.slice(1).map((p) => p.hotel_place_id),
        days: [...byDate.values()].sort((x, y) => x.date.localeCompare(y.date)),
    };
}

// the nightly price on one night of the trip: that city's own, else the planner's typical night
export function nightRate(intake: Intake, date: string, estimate: number): number {
    if (!isMultiCity(intake)) return typeof intake.lodgingNight === "number" ? intake.lodgingNight : estimate;
    const legs = cityLegs(intake);
    // a night belongs to the city slept in: from its first day to the day before it is left
    const k = legs.findIndex((l) => date >= l.startDate && date < l.endDate);
    const rate = k <= 0 ? intake.lodgingNight : moreCities(intake)[k - 1].lodgingNight;
    return typeof rate === "number" ? rate : estimate;
}

// the moves between cities that cost something, counted with the flights
export const movesCost = (intake: Intake) => moreCities(intake).reduce((a, c) => a + (c.travelCost ?? 0), 0);
