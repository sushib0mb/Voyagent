import { describe, expect, it } from "vitest";
import { buildMapData, daySteps, fanOut, stepOfStop, type MarkerSpec } from "@/lib/mapData";
import type { TimedDay, TimedStop } from "@/lib/types";
import { AIRPORT, evaluation, HOTEL, leg, LIBRARY, MFA, registry } from "./fixtures";

const stop = (index: number, placeId: string, meal?: "lunch"): TimedStop => ({ index, placeId, name: placeId, arriveMin: 0, startMin: 0, endMin: 0, cost: 0, hours: "open", meal });

// arrival, a sight, lunch held at the same sight, a second sight, back to the hotel
const day: TimedDay = {
    date: "2027-01-15",
    stops: [stop(0, MFA.id), stop(1, MFA.id, "lunch"), stop(2, LIBRARY.id)],
    legs: [leg("ARR", HOTEL.id, 600, 40), leg(HOTEL.id, MFA.id, 660, 20), leg(MFA.id, MFA.id, 800, 0, "walk", "routed"), leg(MFA.id, LIBRARY.id, 900, 15), leg(LIBRARY.id, HOTEL.id, 1000, 10)],
};

describe("daySteps", () => {
    it("pairs each move with the stop it reaches", () => {
        expect(daySteps(day)).toEqual([
            { leg: 0, stop: null },
            { leg: 1, stop: 0 },
            { leg: 2, stop: 1 },
            { leg: 3, stop: 2 },
            { leg: 4, stop: null },
        ]);
        expect(stepOfStop(day, 1)).toBe(2);
        expect(stepOfStop(day, 9)).toBe(-1);
    });
});

describe("buildMapData", () => {
    it("numbers stops per day and shows a shared airport once", () => {
        const reg = { ...registry(), ARR: { ...AIRPORT, id: "ARR" }, DEP: AIRPORT };
        const { markers } = buildMapData(evaluation([day]), reg, HOTEL.id, null);
        const stops = markers.filter((m) => m.day === 0);
        expect(stops.map((m) => m.label)).toEqual(["1", "2", "3"]);
        expect(stops.map((m) => m.kind)).toEqual(["stop", "meal", "stop"]);
        expect(markers.filter((m) => m.kind === "airport")).toHaveLength(1);
        expect(markers.filter((m) => m.kind === "hotel")).toHaveLength(1);
    });

    it("draws only the selected day", () => {
        const other: TimedDay = { ...day, date: "2027-01-16" };
        const { lines, markers } = buildMapData(evaluation([day, other]), registry(), HOTEL.id, 1);
        expect(markers.filter((m) => m.day >= 0).every((m) => m.day === 1)).toBe(true);
        expect(lines.features.every((f) => f.properties?.day === 1)).toBe(true);
    });

    it("on a trip of several cities, a day shows only its own stays' hotels and airports", () => {
        // Rome, Florence, Rome again: one airport (FCO) for arriving and leaving, a station each way
        const at = (id: string, name: string, lat: number, lon: number) => ({ ...MFA, id, name, lat, lon });
        const reg = {
            ...registry(),
            [HOTEL.id]: at(HOTEL.id, "Rome hotel 1", 41.9, 12.49),
            HOTEL1: at("HOTEL1", "Florence hotel", 43.77, 11.25),
            HOTEL2: at("HOTEL2", "Rome hotel 2", 41.902, 12.48),
            ARR: at("ARR", "FCO", 41.8, 12.25),
            DEP: at("DEP", "FCO", 41.8, 12.25),
            LEAVE1: at("LEAVE1", "Roma Termini", 41.901, 12.5),
            REACH1: at("REACH1", "Firenze SMN", 43.776, 11.248),
            LEAVE2: at("LEAVE2", "Firenze SMN", 43.776, 11.248),
            REACH2: at("REACH2", "Roma Termini", 41.901, 12.5),
        };
        const d = (date: string, ...legs: TimedDay["legs"]): TimedDay => ({ date, stops: [], legs });
        const days = [
            d("2027-04-12", leg("ARR", HOTEL.id, 600, 40), leg(HOTEL.id, MFA.id, 700, 20), leg(MFA.id, HOTEL.id, 1000, 20)),
            d("2027-04-13", leg(HOTEL.id, MFA.id, 600, 20), leg(MFA.id, HOTEL.id, 1000, 20)),
            d("2027-04-14", leg(HOTEL.id, "LEAVE1", 540, 20), { ...leg("LEAVE1", "REACH1", 600, 90), move: true }, leg("REACH1", "HOTEL1", 700, 10)),
            d("2027-04-15", leg("HOTEL1", MFA.id, 600, 20), leg(MFA.id, "HOTEL1", 1000, 20)),
            d("2027-04-16", leg("HOTEL1", "LEAVE2", 540, 20), { ...leg("LEAVE2", "REACH2", 600, 90), move: true }, leg("REACH2", "HOTEL2", 700, 10)),
            d("2027-04-17", leg("HOTEL2", MFA.id, 600, 20), leg(MFA.id, "DEP", 1000, 40)),
        ];
        const shown = (k: number | null) =>
            buildMapData(evaluation(days), reg, HOTEL.id, k)
                .markers.filter((m) => m.kind === "hotel" || m.kind === "airport")
                .map((m) => m.title.replace("Hotel: ", ""))
                .sort();
        expect(shown(0)).toEqual(["FCO", "Roma Termini", "Rome hotel 1"]);
        expect(shown(1)).toEqual(["FCO", "Roma Termini", "Rome hotel 1"]);
        // the move day: both cities
        expect(shown(2)).toEqual(["FCO", "Firenze SMN", "Florence hotel", "Roma Termini", "Rome hotel 1"]);
        expect(shown(3)).toEqual(["Firenze SMN", "Florence hotel"]);
        expect(shown(4)).toEqual(["FCO", "Firenze SMN", "Florence hotel", "Roma Termini", "Rome hotel 2"]);
        // back in Rome: the second stay's hotel, never the first's
        expect(shown(5)).toEqual(["FCO", "Roma Termini", "Rome hotel 2"]);
        // all days: everything
        expect(shown(null)).toHaveLength(6);
    });
});

describe("fanOut", () => {
    it("spreads markers on the same spot and leaves lone markers alone", () => {
        const m = (key: string, lat: number): MarkerSpec => ({ key, kind: "stop", day: 0, stop: 0, label: "", lat, lon: -71, color: "#000000", title: "", offset: [0, 0] });
        const markers = [m("a", 42), m("b", 42.0001), m("c", 42.5)];
        fanOut(markers);
        expect(markers[0].offset).not.toEqual(markers[1].offset);
        expect(markers[2].offset).toEqual([0, 0]);
    });
});
