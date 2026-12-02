import { haversineKm } from "./distance";
import { addDays } from "./time";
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

// city k's own request: its dates and nights, its stay's price, and the moves in and out as its flights
export function legIntake(intake: Intake, k: number): Intake {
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

export function splitShortlist(list: Shortlist, intake: Intake, registry: Registry): Shortlist[] {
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
    for (const i of list.items) {
        // a pin to a day only one city has decides; otherwise the nearest city
        const k = cityOf(a, registry[i.place_id], i.day && a.legs.filter((l) => inLeg(l, i.day!)).length === 1 ? i.day : undefined);
        leg.set(i.place_id, k);
        out[k].items.push(i as ShortlistItem);
    }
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
