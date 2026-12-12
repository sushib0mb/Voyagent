import { describe, expect, it } from "vitest";
import { legIntake, splitShortlist, stayLabel, staysNamed } from "../lib/cities";
import { arrivalExitMin, departBeforeMin } from "../lib/rules";
import { cityStays } from "../lib/hotels";
import type { CityStop, Draft, Intake, Place, Registry, Shortlist } from "../lib/types";
import { costs, intake as baseIntake } from "./fixtures";

// Rome 3 nights, Florence 2, Rome again 2: the two Rome stays' bases are a few hundred metres apart, so the nearest
// base alone would put Rome's sights in whichever stay is a little closer
const place = (id: string, lat: number, lon: number): Place => ({ id, name: id, lat, lon, kind: "tourism=attraction", source: "nominatim" });
const train = (destination: string, nights: number): CityStop => ({ destination, nights, hotel: "", lodgingNight: null, travel: "train", leaveFrom: "", leaveTime: "10:00", arriveAt: "", arriveTime: "11:40", travelCost: 40 });
const trip = (): Intake => baseIntake({ destination: "Rome", startDate: "2027-04-01", nights: 7, hotel: "Hotel Artemide", arrivalAirport: "", departureAirport: "", moreCities: [train("Florence", 2), train("Rome", 2)] });

const ROME = ["colosseum", "forum", "vatican", "stpeters", "trevi", "pantheon", "borghese", "trastevere"];
const registry = (): Registry => ({
    hotel: place("hotel", 41.8995, 12.4948),
    CITY0: place("CITY0", 41.8933, 12.4829),
    CITY1: place("CITY1", 43.7696, 11.2558),
    HOTEL1: place("HOTEL1", 43.7696, 11.2558),
    CITY2: place("CITY2", 41.8933, 12.4829),
    HOTEL2: place("HOTEL2", 41.8933, 12.4829),
    colosseum: place("colosseum", 41.8902, 12.4922),
    forum: place("forum", 41.8925, 12.4853),
    vatican: place("vatican", 41.9065, 12.4536),
    stpeters: place("stpeters", 41.9022, 12.4539),
    trevi: place("trevi", 41.9009, 12.4833),
    pantheon: place("pantheon", 41.8986, 12.4769),
    borghese: place("borghese", 41.9142, 12.4921),
    trastevere: place("trastevere", 41.8897, 12.4698),
    uffizi: place("uffizi", 43.7678, 11.2553),
    duomo: place("duomo", 43.7731, 11.256),
});
const list = (over: Partial<Shortlist> = {}): Shortlist => ({
    hotel_place_id: "hotel",
    local_costs: costs,
    items: [...ROME, "uffizi", "duomo"].map((place_id) => ({ place_id, priority: "must" as const, duration_min: 90, cost_per_person: 0 })),
    summary: "",
    ...over,
});
const ids = (s: Shortlist) => s.items.map((i) => i.place_id);

describe("a city visited twice", () => {
    it("shares its sights between the stays by nights, and keeps the other city's to itself", () => {
        const [first, florence, again] = splitShortlist(list(), trip(), registry());
        expect(ids(florence)).toEqual(["uffizi", "duomo"]);
        // 3 nights and 2: 8 sights of the same length split about 5 and 3, never all in one stay
        expect(ids(first).length).toBeGreaterThanOrEqual(4);
        expect(ids(again).length).toBeGreaterThanOrEqual(3);
        expect([...ids(first), ...ids(again)].sort()).toEqual([...ROME].sort());
    });

    it("gives each stay a part of town: the Vatican and St Peter's stay together", () => {
        const parts = splitShortlist(list(), trip(), registry());
        const stayOf = (id: string) => parts.findIndex((p) => ids(p).includes(id));
        expect(stayOf("vatican")).toBe(stayOf("stpeters"));
    });

    it("keeps a sight pinned to a day in that day's stay", () => {
        const pinned = list();
        pinned.items = pinned.items.map((i) => (i.place_id === "borghese" ? { ...i, day: "2027-04-07" } : i));
        const [, , again] = splitShortlist(pinned, trip(), registry());
        expect(ids(again)).toContain("borghese");
    });

    it("keeps a `together` group in one stay", () => {
        const parts = splitShortlist(list({ together: [["colosseum", "vatican"]] }), trip(), registry());
        const stayOf = (id: string) => parts.findIndex((p) => ids(p).includes(id));
        expect(stayOf("colosseum")).toBe(stayOf("vatican"));
        expect(parts[stayOf("colosseum")].together).toEqual([["colosseum", "vatican"]]);
    });

    it("keeps each sight in the stay it was planned in when the trip is built again", () => {
        const stop = (place_id: string) => ({ place_id, duration_min: 90, cost_per_person: 0 });
        // an earlier plan with the Colosseum in the second stay and the Vatican in the first
        const previous: Draft = {
            hotel_place_id: "hotel",
            local_costs: costs,
            summary: "",
            days: [
                { date: "2027-04-02", stops: [stop("vatican")] },
                { date: "2027-04-07", stops: [stop("colosseum")] },
            ],
        };
        const parts = splitShortlist(list(), trip(), registry(), previous);
        expect(ids(parts[0])).toContain("vatican");
        expect(ids(parts[2])).toContain("colosseum");
    });

    it("names each stay, and finds a stay by its name", () => {
        expect(stayLabel(trip(), 0)).toBe("Rome (first stay)");
        expect(stayLabel(trip(), 1)).toBe("Florence");
        expect(stayLabel(trip(), 2)).toBe("Rome (second stay)");
        expect(staysNamed(trip(), "Rome (second stay)")).toEqual([2]);
        expect(staysNamed(trip(), "rome 2")).toEqual([2]);
        expect(staysNamed(trip(), "Rome")).toEqual([0, 2]);
        expect(staysNamed(trip(), "Florence")).toEqual([1]);
        expect(staysNamed(trip(), "Milan")).toEqual([]);
        expect(cityStays(trip()).map((s) => s.city)).toEqual(["Rome (first stay)", "Florence", "Rome (second stay)"]);
    });

    it("gives a train move a station's few minutes, not an airport's two hours", () => {
        const rome = legIntake(trip(), 0);
        const florence = legIntake(trip(), 1);
        // the trip's own flight lands in the first Rome stay; the move out of it is a train
        expect([arrivalExitMin(rome), departBeforeMin(rome)]).toEqual([45, 15]);
        expect([arrivalExitMin(florence), departBeforeMin(florence)]).toEqual([10, 15]);
        // the last stay leaves by the trip's own flight
        expect(departBeforeMin(legIntake(trip(), 2))).toBe(120);
        // a plain trip flies
        expect([arrivalExitMin(baseIntake()), departBeforeMin(baseIntake())]).toEqual([45, 120]);
    });

    it("never merges neighbouring cities with different names, however close", () => {
        // San Francisco, then Oakland 13 km away: each sight stays in its nearest city
        const reg: Registry = {
            hotel: place("hotel", 37.788, -122.407),
            CITY0: place("CITY0", 37.7749, -122.4194),
            CITY1: place("CITY1", 37.8044, -122.2712),
            HOTEL1: place("HOTEL1", 37.8044, -122.2712),
            ferry: place("ferry", 37.7955, -122.3937),
            lake: place("lake", 37.8024, -122.2581),
            jack: place("jack", 37.7955, -122.2786),
        };
        const t = baseIntake({ destination: "San Francisco", startDate: "2027-04-01", nights: 4, hotel: "x", arrivalAirport: "", departureAirport: "", moreCities: [train("Oakland", 2)] });
        const l: Shortlist = { hotel_place_id: "hotel", local_costs: costs, summary: "", items: ["ferry", "lake", "jack"].map((place_id) => ({ place_id, priority: "must" as const, duration_min: 90, cost_per_person: 0 })) };
        const [sf, oakland] = splitShortlist(l, t, reg);
        expect(ids(sf)).toEqual(["ferry"]);
        expect(ids(oakland)).toEqual(["lake", "jack"]);
    });
});
