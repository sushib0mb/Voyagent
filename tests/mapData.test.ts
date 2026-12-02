import { describe, expect, it } from "vitest";
import { buildMapData, daySteps, declutter, fanOut, stepOfStop, type MarkerSpec } from "@/lib/mapData";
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

    it("shows stops as small unnumbered pins for all days and numbered for one day", () => {
        const all = buildMapData(evaluation([day]), registry(), HOTEL.id, null).markers.filter((m) => m.day >= 0);
        const one = buildMapData(evaluation([day]), registry(), HOTEL.id, 0).markers.filter((m) => m.day >= 0);
        expect(all.every((m) => m.pin)).toBe(true);
        expect(one.some((m) => m.pin)).toBe(false);
    });

    it("draws only the selected day", () => {
        const other: TimedDay = { ...day, date: "2027-01-16" };
        const { lines, markers } = buildMapData(evaluation([day, other]), registry(), HOTEL.id, 1);
        expect(markers.filter((m) => m.day >= 0).every((m) => m.day === 1)).toBe(true);
        expect(lines.features.every((f) => f.properties?.day === 1)).toBe(true);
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

describe("declutter", () => {
    const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

    it("spreads markers that touch on screen until each is a full gap apart", () => {
        const at: [number, number][] = [[100, 100], [105, 102], [110, 98], [300, 300]];
        const moves = declutter(at, 26);
        const after = at.map((p, i) => [p[0] + moves[i][0], p[1] + moves[i][1]] as [number, number]);
        for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(dist(after[i], after[j])).toBeGreaterThanOrEqual(25);
        // the group stays around where it was, and a marker far away is not moved
        expect(dist(after[0], [105, 100])).toBeLessThan(26);
        expect(moves[3]).toEqual([0, 0]);
    });

    it("moves nothing when no markers touch", () => {
        expect(declutter([[0, 0], [40, 0], [0, 40]], 26)).toEqual([[0, 0], [0, 0], [0, 0]]);
    });

    it("keeps a marker on its own side of the group", () => {
        const moves = declutter([[100, 100], [110, 100]], 26);
        expect(100 + moves[0][0]).toBeLessThan(110 + moves[1][0]);
    });
});
