import { cityHotel, cityLegs, isMultiCity, legIntake, moreCities, stayLabel } from "./cities";
import { addDays, travelTime } from "./time";
import type { Draft, Intake, Place, Registry, TripState } from "./types";

// choosing where to stay when the traveler named no hotel. pure and safe in the browser: the search and the
// transit scoring are in lib/hotelSearch.ts (server only); the Plan tab's "Choose your base" card and the MCP
// tools hotel_options / choose_hotel both use these

// one place to stay, scored by how long it takes to reach the trip's stops from it
export interface HotelOption {
    place: Place;
    // average door-to-door minutes from here to each of the trip's sights, waiting for the first ride included
    avgMin: number;
    // how many of those minutes came from the rough estimate because transit had no answer
    estimated: number;
}

export interface HotelOptions {
    // the best few, fastest first
    options: HotelOption[];
    // the base the plan starts from now (the planner's pick), scored the same way, for comparison
    base: HotelOption | null;
    // how many sights the average is over
    stops: number;
    // transit for most trips; a car trip is scored by driving estimates
    mode: "transit" | "drive";
    // on a trip of several cities, the city these are for (0 the first) and its name
    city?: number;
    cityName?: string;
}

// the hotel the traveler named for city k (0 the first city, the trip's own hotel)
export const cityHotelName = (intake: Intake, k = 0) => (k === 0 ? intake.hotel : (moreCities(intake)[k - 1]?.hotel ?? ""));

// the traveler named where they stay in city k (in the form, or by picking one of the options)
export const hotelChosen = (intake: Intake, k = 0) => cityHotelName(intake, k).trim() !== "";

// the cities with no hotel named yet, by index; [0] or [] on a one-city trip
export const citiesWithoutHotel = (intake: Intake): number[] => cityLegs(intake).map((l) => l.index).filter((k) => !hotelChosen(intake, k));

// each city, its first day and where the traveler stays there ("" when not chosen yet). a city visited twice is
// named by its stay ("Rome (second stay)")
export const cityStays = (intake: Intake) => cityLegs(intake).map((l) => ({ city: stayLabel(intake, l.index), startDate: l.startDate, hotel: cityHotelName(intake, l.index).trim() }));

// the request as the stay in city k sees it: that city's own dates, nights and travel (the whole trip on one city)
export const stayIntake = (intake: Intake, k = 0): Intake => (isMultiCity(intake) ? legIntake(intake, k) : intake);

// the place each day of city k starts from now
export const cityBaseId = (draft: Draft, k = 0) => cityHotel(k, draft);

// a search for the hotel on a booking site, for the trip's dates and travelers. only a link: the map data has no
// prices, so nothing about the price or availability is checked here. on a trip of several cities, the dates of
// the stay in city k
export function bookingLink(place: Place, trip: Intake, k = 0): string {
    const intake = stayIntake(trip, k);
    const q = new URLSearchParams({
        ss: [place.name, place.area ?? intake.destination].filter(Boolean).join(", "),
        group_adults: String(Math.max(1, intake.adults)),
        group_children: String(intake.kids),
        no_rooms: "1",
    });
    if (intake.startDate) {
        q.set("checkin", intake.startDate);
        q.set("checkout", addDays(intake.startDate, Math.max(1, intake.nights)));
    }
    return `https://www.booking.com/searchresults.html?${q}`;
}

// the trip with `place` as where the traveler stays (in city k on a trip of several): the request names it, the
// registry has it, and every day in that city starts and ends there. `state` is what to rebuild from (lib/trip.ts
// buildTrip); a plan with no state only gets its hotel swapped in `draft`, to be checked again as it is
//
// a later city's hotel always lives under its fixed id HOTEL<k> (lib/cities.ts), so the moves in and out of that
// city, which fall back to the hotel when no airport or station was found, follow the new hotel too
export function withHotel(plan: { intake: Intake; draft: Draft; registry: Registry }, place: Place, k = 0): { intake: Intake; registry: Registry; draft: Draft; state?: TripState } {
    const s = plan.draft.state;
    if (k === 0) {
        const intake: Intake = { ...plan.intake, hotel: place.name };
        intake.hotelHelp = citiesWithoutHotel(intake).length ? plan.intake.hotelHelp : false;
        const registry: Registry = { ...plan.registry, [place.id]: place };
        const state = s && { ...s, list: { ...s.list, hotel_place_id: place.id } };
        return { intake, registry, state, draft: { ...plan.draft, hotel_place_id: place.id, state } };
    }
    const more = moreCities(plan.intake);
    if (!more[k - 1]) throw new Error(`the trip has no city ${k + 1}`);
    const id = `HOTEL${k}`;
    const intake: Intake = { ...plan.intake, moreCities: more.map((c, i) => (i === k - 1 ? { ...c, hotel: place.name } : c)) };
    intake.hotelHelp = citiesWithoutHotel(intake).length ? plan.intake.hotelHelp : false;
    const registry: Registry = { ...plan.registry, [id]: { ...place, id } };
    const pinned = (hotels: string[] | undefined) => (hotels ? hotels.map((h, i) => (i === k - 1 ? id : h)) : undefined);
    const state = s && { ...s, list: { ...s.list, hotels: pinned(s.list.hotels) } };
    return { intake, registry, state, draft: { ...plan.draft, hotels: pinned(plan.draft.hotels), state } };
}

// "about 18 min" or "about ~18 min" when part of it is the rough estimate
export function hotelMinutes(o: HotelOption) {
    return `${o.estimated ? "~" : ""}${travelTime(o.avgMin)}`;
}
