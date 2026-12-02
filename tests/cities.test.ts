import { describe, expect, it } from "vitest";
import { cityLegs, cityProblems, joinDrafts, legIntake, legRegistry, nightRate, splitDraft, splitShortlist, tripCities } from "../lib/cities";
import { evaluateCities, scheduleCities } from "../lib/legs";
import { fixedCosts } from "../lib/money";
import { fromFields, missingQuestions, toIntake } from "../lib/intakeQuestions";
import type { CityStop, Draft, Evaluation, Intake, Place, Registry, Shortlist } from "../lib/types";
import { costs, intake as baseIntake } from "./fixtures";

// Las Vegas Mar 7-9, then a flight to San Francisco, Mar 9-11; 4 nights in all
const place = (id: string, lat: number, lon: number, kind = "tourism=attraction"): Place => ({ id, name: id, lat, lon, kind, source: "nominatim" });
const VEGAS = place("vegas", 36.17, -115.14);
const SF = place("sf", 37.77, -122.42);

const toSF: CityStop = {
    destination: "San Francisco",
    nights: 2,
    hotel: "Union Square",
    lodgingNight: 300,
    travel: "flight",
    leaveFrom: "LAS",
    leaveTime: "11:00",
    arriveAt: "SFO",
    arriveTime: "12:40",
    travelCost: 700,
};

const trip = (over: Partial<Intake> = {}): Intake =>
    baseIntake({
        destination: "Las Vegas",
        startDate: "2027-03-07",
        nights: 4,
        arrivalAirport: "LAS",
        arrivalTime: "12:00",
        departureAirport: "SFO",
        departureTime: "17:00",
        hotel: "the Strip",
        lodgingNight: 350,
        flightsCost: 2100,
        budget: 7000,
        moreCities: [toSF],
        ...over,
    });

const registry = (): Registry => ({
    vegas: VEGAS,
    hotel: place("hotel", 36.11, -115.17, "tourism=hotel"),
    ARR: place("ARR", 36.08, -115.15, "aeroway=aerodrome"),
    DEP: place("DEP", 37.62, -122.38, "aeroway=aerodrome"),
    CITY0: { ...VEGAS, id: "CITY0" },
    CITY1: { ...SF, id: "CITY1" },
    HOTEL1: place("HOTEL1", 37.788, -122.407, "tourism=hotel"),
    LEAVE1: place("LEAVE1", 36.08, -115.15, "aeroway=aerodrome"),
    REACH1: place("REACH1", 37.62, -122.38, "aeroway=aerodrome"),
    bellagio: place("bellagio", 36.113, -115.176),
    fremont: place("fremont", 36.17, -115.144),
    bridge: place("bridge", 37.82, -122.478),
    alcatraz: place("alcatraz", 37.827, -122.423),
});

const list = (): Shortlist => ({
    hotel_place_id: "hotel",
    local_costs: costs,
    summary: "casinos and the city",
    items: ["bellagio", "fremont", "bridge", "alcatraz"].map((id) => ({ place_id: id, priority: "must" as const, duration_min: 90, cost_per_person: 10 })),
});

describe("cities", () => {
    it("cuts the trip into cities that share the day of a move", () => {
        const legs = cityLegs(trip());
        expect(legs.map((l) => [l.destination, l.startDate, l.endDate, l.nights])).toEqual([
            ["Las Vegas", "2027-03-07", "2027-03-09", 2],
            ["San Francisco", "2027-03-09", "2027-03-11", 2],
        ]);
        expect(tripCities(trip())).toBe("Las Vegas → San Francisco");
        expect(cityProblems(trip())).toEqual([]);
    });

    it("names cities that do not fit", () => {
        expect(cityProblems(trip({ nights: 2 }))[0]).toMatch(/none for Las Vegas/);
        expect(cityProblems(trip({ moreCities: [{ ...toSF, arriveTime: "10:00" }] }))[0]).toMatch(/arrives/);
    });

    it("gives each city its own flights: the move out of one is the flight into the next", () => {
        const vegas = legIntake(trip(), 0);
        expect([vegas.nights, vegas.arrivalAirport, vegas.departureAirport, vegas.departureTime, vegas.flightsCost]).toEqual([2, "LAS", "LAS", "11:00", 2100]);
        const sf = legIntake(trip(), 1);
        expect([sf.startDate, sf.hotel, sf.arrivalAirport, sf.arrivalTime, sf.departureAirport, sf.lodgingNight, sf.flightsCost]).toEqual(["2027-03-09", "Union Square", "SFO", "12:40", "SFO", 300, 700]);
        const r = registry();
        expect(legRegistry(r, trip(), 0, "hotel").DEP.id).toBe("LEAVE1");
        expect(legRegistry(r, trip(), 1, "HOTEL1").ARR.id).toBe("REACH1");
        expect(legRegistry(r, trip(), 1, "HOTEL1").DEP.id).toBe("DEP");
    });

    it("a drive leaves from the hotel and reaches the next one", () => {
        const drive = trip({ moreCities: [{ ...toSF, travel: "drive", leaveFrom: "", arriveAt: "" }] });
        const r = registry();
        delete r.LEAVE1;
        delete r.REACH1;
        expect(legRegistry(r, drive, 0, "hotel").DEP.id).toBe("hotel");
        expect(legRegistry(r, drive, 1, "HOTEL1").ARR.id).toBe("HOTEL1");
    });

    it("puts each sight in its nearest city", () => {
        const [vegas, sf] = splitShortlist(list(), trip(), registry());
        expect(vegas.items.map((i) => i.place_id)).toEqual(["bellagio", "fremont"]);
        expect(sf.items.map((i) => i.place_id)).toEqual(["bridge", "alcatraz"]);
        expect([vegas.hotel_place_id, sf.hotel_place_id]).toEqual(["hotel", "HOTEL1"]);
    });

    it("joins the cities' drafts and cuts them again at the move", () => {
        const parts: Draft[] = [
            { hotel_place_id: "hotel", local_costs: costs, summary: "", days: [{ date: "2027-03-07", stops: [] }, { date: "2027-03-08", stops: [] }, { date: "2027-03-09", stops: [{ place_id: "bellagio", duration_min: 60, cost_per_person: 0 }] }] },
            { hotel_place_id: "HOTEL1", local_costs: costs, summary: "", days: [{ date: "2027-03-09", stops: [{ place_id: "bridge", duration_min: 60, cost_per_person: 0 }] }, { date: "2027-03-10", stops: [] }, { date: "2027-03-11", stops: [] }] },
        ];
        const joined = joinDrafts(parts);
        expect(joined.days.map((d) => d.date)).toEqual(["2027-03-07", "2027-03-08", "2027-03-09", "2027-03-10", "2027-03-11"]);
        const move = joined.days[2];
        expect([move.moveAt, move.stops.map((s) => s.place_id)]).toEqual([1, ["bellagio", "bridge"]]);
        expect(joined.hotels).toEqual(["HOTEL1"]);
        const again = splitDraft(joined, trip(), registry());
        expect(again[0].days.at(-1)!.stops.map((s) => s.place_id)).toEqual(["bellagio"]);
        expect(again[1].days[0].stops.map((s) => s.place_id)).toEqual(["bridge"]);
    });

    it("prices each night in its own city, and counts the move with the flights", () => {
        expect(nightRate(trip(), "2027-03-08", 0)).toBe(350);
        expect(nightRate(trip(), "2027-03-09", 0)).toBe(300);
        const f = fixedCosts(trip());
        expect(f.lodging).toBe(2 * 350 + 2 * 300);
        expect(f.flights).toBe(2100 + 700);
    });

    it("asks for the cities and reads an agent's list", () => {
        const answers = fromFields({
            more_cities: [{ destination: "San Francisco", nights: 2, hotel: "", travel: "flight", leave_from: "LAS", leave_time: "11:00", arrive_at: "SFO", arrive_time: "12:40" }],
        });
        expect(answers.moreCities?.[0]).toMatchObject({ destination: "San Francisco", leaveFrom: "LAS", lodgingNight: null, travelCost: null });
        // never asked as missing: left out, the trip is one city
        expect(missingQuestions({}).some((q) => q.field === "more_cities")).toBe(false);
        const one = toIntake({ ...trip(), moreCities: undefined });
        expect(one?.moreCities).toEqual([]);
    });
});

describe("planning city by city", () => {
    it("schedules each city on its own and joins the days", async () => {
        const seen: { destination: string; hotel: string; arr?: string; dep?: string; budget: number }[] = [];
        const result = await scheduleCities(trip(), list(), registry(), {}, async (i, l, r) => {
            seen.push({ destination: i.destination, hotel: l.hotel_place_id, arr: r.ARR?.id, dep: r.DEP?.id, budget: i.budget });
            const dates = Array.from({ length: i.nights + 1 }, (_, n) => new Date(Date.UTC(2027, 2, Number(i.startDate.slice(8)) + n)).toISOString().slice(0, 10));
            const draft: Draft = { hotel_place_id: l.hotel_place_id, local_costs: costs, summary: "", days: dates.map((date, n) => ({ date, stops: n === 0 ? l.items.slice(0, 1).map((x) => ({ place_id: x.place_id, duration_min: 60, cost_per_person: 10 })) : [] })) };
            return { draft, report: "ok", problems: [], dropped: [], slots: [], gaps: [], meals: [], mealCost: 20, pool: { offeredMin: 100, roomMin: 200, short: false } };
        });
        expect(seen.map((s) => [s.destination, s.hotel, s.arr, s.dep])).toEqual([
            ["Las Vegas", "hotel", "ARR", "LEAVE1"],
            ["San Francisco", "HOTEL1", "REACH1", "DEP"],
        ]);
        // the budget is shared: each city keeps its own stay and flights, the rest goes by nights
        expect(seen[0].budget + seen[1].budget).toBe(7000);
        expect(result.draft.days).toHaveLength(5);
        expect(result.draft.days[2].moveAt).toBe(0);
        expect(result.draft.days[2].stops.map((s) => s.place_id)).toEqual(["bridge"]);
    });

    it("checks each city and joins the move into one day, with the trip's own budget", async () => {
        const draft: Draft = {
            hotel_place_id: "hotel",
            hotels: ["HOTEL1"],
            local_costs: costs,
            summary: "",
            days: [
                { date: "2027-03-07", stops: [] },
                { date: "2027-03-08", stops: [] },
                { date: "2027-03-09", stops: [{ place_id: "bellagio", duration_min: 60, cost_per_person: 10 }, { place_id: "bridge", duration_min: 60, cost_per_person: 10 }], moveAt: 1 },
                { date: "2027-03-10", stops: [] },
                { date: "2027-03-11", stops: [] },
            ],
        };
        const ev = await evaluateCities(trip(), draft, registry(), {}, async (i, d, r): Promise<Evaluation> => ({
            days: d.days.map((day) => ({
                date: day.date,
                stops: day.stops.map((s, index) => ({ index, placeId: s.place_id, name: s.place_id, arriveMin: 600, startMin: 600, endMin: 660, cost: 20, hours: "open" as const })),
                legs: [],
            })),
            issues: [{ level: "error", code: "over_budget", message: "a city's share" }],
            totals: { activities: 20, transport: 0, car: 0, food: 0, lodging: fixedCosts(i).lodging, flights: fixedCosts(i).flights, total: 0, budget: i.budget },
            timezone: r.DEP ? "America/Los_Angeles" : "",
            transitCalls: 1,
        }));
        expect(ev.days.map((d) => d.date)).toEqual(["2027-03-07", "2027-03-08", "2027-03-09", "2027-03-10", "2027-03-11"]);
        const move = ev.days[2];
        expect(move.stops.map((s) => [s.placeId, s.index])).toEqual([
            ["bellagio", 0],
            ["bridge", 1],
        ]);
        expect(move.legs).toHaveLength(1);
        expect(move.legs[0]).toMatchObject({ fromId: "LEAVE1", toId: "REACH1", mode: "flight", departMin: 660, arriveMin: 760 });
        expect(ev.totals.lodging).toBe(1300);
        expect(ev.totals.flights).toBe(2800);
        expect(ev.totals.budget).toBe(7000);
        // the cities' own over-budget notes are replaced by the trip's: 40 + 1300 + 2800 is within 7000
        expect(ev.issues.some((i) => i.code === "over_budget")).toBe(false);
    });
});
