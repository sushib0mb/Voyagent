import { describe, expect, it, vi } from "vitest";
import type { CityStop, Draft, Intake, Place, Registry } from "@/lib/types";

// hotels for each city of a Las Vegas → San Francisco trip: found near that city's own sights, timed against them
// only, and a pick that becomes that city's base (HOTEL1) without touching the first city's
const place = (id: string, lat: number, lon: number, kind = "tourism=attraction"): Place => ({ id, name: id, lat, lon, kind, source: "nominatim" });
const SF_HOTEL = { ...place("sf-hotel", 37.79, -122.41, "tourism=hotel"), name: "Nob Hill Inn", area: "San Francisco" };
const SF_HOSTEL = { ...place("sf-hostel", 37.8, -122.42, "tourism=hostel"), name: "Bay Hostel" };

vi.mock("@/lib/geo", async (original) => {
    const real = await original<typeof import("@/lib/geo")>();
    return { ...real, searchPlaces: vi.fn(async () => [SF_HOTEL, SF_HOSTEL]) };
});
vi.mock("@/lib/routing", () => ({ transitDurations: vi.fn(async (_one: Place, many: Place[]) => many.map(() => 15)) }));

const { hotelOptions } = await import("@/lib/hotelSearch");
const { bookingLink, citiesWithoutHotel, cityStays, hotelChosen, withHotel } = await import("@/lib/hotels");
const { hotelOn } = await import("@/lib/cities");
const routing = await import("@/lib/routing");
const { intake: baseIntake, costs } = await import("./fixtures");

const toSF: CityStop = {
    destination: "San Francisco",
    nights: 2,
    hotel: "",
    lodgingNight: 300,
    travel: "flight",
    leaveFrom: "LAS",
    leaveTime: "11:00",
    arriveAt: "SFO",
    arriveTime: "12:40",
    travelCost: 700,
};

const trip = (over: Partial<Intake> = {}): Intake =>
    baseIntake({ destination: "Las Vegas", startDate: "2027-03-07", nights: 4, hotel: "", hotelHelp: true, arrivalAirport: "LAS", arrivalTime: "12:00", departureAirport: "SFO", departureTime: "17:00", moreCities: [toSF], ...over });

const registry = (): Registry => ({
    hotel: place("hotel", 36.11, -115.17, "place=square"),
    ARR: place("ARR", 36.08, -115.15, "aeroway=aerodrome"),
    DEP: place("DEP", 37.62, -122.38, "aeroway=aerodrome"),
    CITY0: place("CITY0", 36.17, -115.14),
    CITY1: place("CITY1", 37.77, -122.42),
    HOTEL1: place("HOTEL1", 37.77, -122.42, "place=city"),
    LEAVE1: place("LEAVE1", 36.08, -115.15, "aeroway=aerodrome"),
    REACH1: place("REACH1", 37.62, -122.38, "aeroway=aerodrome"),
    bellagio: place("bellagio", 36.113, -115.176),
    fremont: place("fremont", 36.17, -115.144),
    bridge: place("bridge", 37.82, -122.478),
    alcatraz: place("alcatraz", 37.827, -122.423),
});

const stop = (place_id: string) => ({ place_id, duration_min: 90, cost_per_person: 0 });
const draft = (): Draft => ({
    hotel_place_id: "hotel",
    local_costs: costs,
    summary: "",
    days: [
        { date: "2027-03-07", stops: [stop("bellagio")] },
        { date: "2027-03-08", stops: [stop("fremont")] },
        { date: "2027-03-09", stops: [stop("bellagio"), stop("bridge")], moveAt: 1 },
        { date: "2027-03-10", stops: [stop("alcatraz")] },
        { date: "2027-03-11", stops: [stop("bridge")] },
    ],
});

describe("hotels on a trip of several cities", () => {
    it("knows which cities still need a hotel", () => {
        expect(citiesWithoutHotel(trip())).toEqual([0, 1]);
        expect(citiesWithoutHotel(trip({ hotel: "Bellagio" }))).toEqual([1]);
        expect(citiesWithoutHotel(baseIntake({ hotel: "" }))).toEqual([0]);
        expect(cityStays(trip({ hotel: "Bellagio" }))).toEqual([
            { city: "Las Vegas", startDate: "2027-03-07", hotel: "Bellagio" },
            { city: "San Francisco", startDate: "2027-03-09", hotel: "" },
        ]);
    });

    it("times a later city's hotels against that city's sights only, its centre as the base", async () => {
        vi.mocked(routing.transitDurations).mockClear();
        const found = await hotelOptions(trip(), draft(), registry(), { city: 1 });
        expect(found.city).toBe(1);
        expect(found.cityName).toBe("San Francisco");
        expect(found.stops).toBe(2);
        expect(found.options.map((o) => o.place.id).sort()).toEqual(["sf-hostel", "sf-hotel"]);
        expect(found.base?.place.id).toBe("HOTEL1");
        const asked = vi.mocked(routing.transitDurations).mock.calls.map(([, many]) => (many as Place[]).map((p) => p.id).sort());
        expect(asked.every((ids) => ids.join() === "alcatraz,bridge")).toBe(true);
    });

    it("times the first city against its own sights", async () => {
        vi.mocked(routing.transitDurations).mockClear();
        const found = await hotelOptions(trip(), draft(), registry(), { city: 0 });
        expect(found.cityName).toBe("Las Vegas");
        expect(found.base?.place.id).toBe("hotel");
        const asked = vi.mocked(routing.transitDurations).mock.calls.map(([, many]) => (many as Place[]).map((p) => p.id).sort());
        expect(asked.every((ids) => ids.join() === "bellagio,fremont")).toBe(true);
    });

    it("refuses a city that is not on the trip", async () => {
        await expect(hotelOptions(trip(), draft(), registry(), { city: 5 })).rejects.toThrow(/no city 6/);
    });

    it("makes a pick the later city's hotel under HOTEL1, leaving the first city's base alone", () => {
        const d = { ...draft(), state: { list: { hotel_place_id: "hotel", local_costs: costs, items: [], summary: "" }, meals: [] } };
        const next = withHotel({ intake: trip(), draft: d, registry: registry() }, SF_HOTEL, 1);
        expect(next.intake.moreCities?.[0].hotel).toBe("Nob Hill Inn");
        expect(next.intake.hotel).toBe("");
        expect(hotelChosen(next.intake, 1)).toBe(true);
        expect(hotelChosen(next.intake, 0)).toBe(false);
        // Las Vegas still needs one, so the help stays on
        expect(next.intake.hotelHelp).toBe(true);
        expect(next.registry.HOTEL1).toMatchObject({ id: "HOTEL1", name: "Nob Hill Inn", lat: SF_HOTEL.lat });
        expect(next.state?.list.hotel_place_id).toBe("hotel");
        expect(next.draft.hotel_place_id).toBe("hotel");
    });

    it("turns the help off once every city has a hotel", () => {
        const next = withHotel({ intake: trip({ hotel: "Bellagio" }), draft: draft(), registry: registry() }, SF_HOTEL, 1);
        expect(next.intake.hotelHelp).toBe(false);
    });

    it("links a booking search for the dates in that city", () => {
        const url = new URL(bookingLink(SF_HOTEL, trip(), 1));
        expect(url.searchParams.get("checkin")).toBe("2027-03-09");
        expect(url.searchParams.get("checkout")).toBe("2027-03-11");
        expect(url.searchParams.get("ss")).toBe("Nob Hill Inn, San Francisco");
    });

    it("goes back to the hotel of the city the day ends in", () => {
        expect(hotelOn(draft(), trip(), "2027-03-08")).toBe("hotel");
        expect(hotelOn(draft(), trip(), "2027-03-09")).toBe("HOTEL1");
        expect(hotelOn(draft(), trip(), "2027-03-11")).toBe("HOTEL1");
        expect(hotelOn(draft(), baseIntake(), "2027-03-11")).toBe("hotel");
    });
});
