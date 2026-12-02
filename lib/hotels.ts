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
}

// the traveler named where they stay (in the form, or by picking one of the options)
export const hotelChosen = (intake: Intake) => intake.hotel.trim() !== "";

// a search for the hotel on a booking site, for the trip's dates and travelers. only a link: the map data has no
// prices, so nothing about the price or availability is checked here
export function bookingLink(place: Place, intake: Intake): string {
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

// the trip with `place` as where the traveler stays: the request names it, the registry has it, and every day
// starts and ends there. `state` is what to rebuild from (lib/trip.ts buildTrip); a plan with no state only gets
// its hotel swapped in `draft`, to be checked again as it is
export function withHotel(plan: { intake: Intake; draft: Draft; registry: Registry }, place: Place): { intake: Intake; registry: Registry; draft: Draft; state?: TripState } {
    const intake: Intake = { ...plan.intake, hotel: place.name, hotelHelp: false };
    const registry: Registry = { ...plan.registry, [place.id]: place };
    const s = plan.draft.state;
    const state = s && { ...s, list: { ...s.list, hotel_place_id: place.id } };
    return { intake, registry, state, draft: { ...plan.draft, hotel_place_id: place.id, state } };
}

// "about 18 min" or "about ~18 min" when part of it is the rough estimate
export function hotelMinutes(o: HotelOption) {
    return `${o.estimated ? "~" : ""}${travelTime(o.avgMin)}`;
}
