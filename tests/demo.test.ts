import { describe, expect, it } from "vitest";
import { DEMO_CHANGE_HOTEL, DEMO_INTAKE, demoKey, matchesDemo, matchesDemoChange, replayTimes } from "@/lib/demo";
import { sampleSpending } from "@/lib/demoSpending";
import type { Evaluation, TripState } from "@/lib/types";

describe("the class demo", () => {
    it("plays back only the demo trip: Tokyo, its dates, no hotel", () => {
        expect(matchesDemo(DEMO_INTAKE)).toBe(true);
        expect(matchesDemo({ ...DEMO_INTAKE, destination: " tokyo ", budget: 900 })).toBe(true);
        expect(matchesDemo({ ...DEMO_INTAKE, hotel: "Shinjuku Station" })).toBe(false);
        expect(matchesDemo({ ...DEMO_INTAKE, startDate: "2027-01-21" })).toBe(false);
        expect(matchesDemo(undefined)).toBe(false);
    });

    it("plays back the change only for the demo trip at the recorded hotel, whatever was typed", () => {
        const at = (hotel: string) => ({ draft: { hotel_place_id: hotel, state: { list: { hotel_place_id: hotel } } as unknown as TripState } });
        const picked = { ...DEMO_INTAKE, hotel: "Hotel Villa Fontaine", hotelHelp: false, interests: "anything" };
        expect(matchesDemoChange(picked, at(DEMO_CHANGE_HOTEL))).toBe(true);
        expect(matchesDemoChange(picked, at("w1"))).toBe(false);
        expect(matchesDemoChange({ ...picked, startDate: "2027-01-21" }, at(DEMO_CHANGE_HOTEL))).toBe(false);
        expect(matchesDemoChange(picked, undefined)).toBe(false);
    });

    it("knows the demo trip again after a save, by everything but its hotel", () => {
        const state = {
            list: { hotel_place_id: "H0", items: [{ place_id: "a", must: true }], summary: "s" },
            meals: [],
            times: { legs: [["H0>a", { walk: false, minutes: 7.2283333333333335 }]], transitFactor: 1.32 },
        } as unknown as TripState;
        const key = demoKey(DEMO_INTAKE, state);
        // the database's copy: keys reordered, the last digit of a long fraction changed
        const saved = JSON.parse(JSON.stringify({ times: { transitFactor: 1.32, legs: [["H0>a", { minutes: 7.228333333333333, walk: false }]] }, meals: [], list: { summary: "s", items: [{ must: true, place_id: "a" }], hotel_place_id: "H0" } }));
        expect(demoKey({ ...DEMO_INTAKE, destination: " tokyo " }, saved)).toBe(key);
        // a hotel picked: still the same trip
        expect(demoKey({ ...DEMO_INTAKE, hotel: "Koko Hotel", hotelHelp: false }, { ...state, list: { ...state.list, hotel_place_id: "H1" } })).toBe(key);
        // an edit, or another budget: not the recording's trip any more
        expect(demoKey(DEMO_INTAKE, { ...state, list: { ...state.list, items: [] } })).not.toBe(key);
        expect(demoKey({ ...DEMO_INTAKE, budget: 900 }, state)).not.toBe(key);
        expect(demoKey(DEMO_INTAKE, undefined)).toBeNull();
    });

    it("spreads the recording over the replay in order, each line a little apart", () => {
        const t = replayTimes([0, 10, 10, 300_000], 20_000, 120);
        expect(t[0]).toBe(0);
        expect(t[2]).toBeGreaterThanOrEqual(t[1] + 120);
        expect(t[3]).toBe(20_000);
    });

    it("spends the plan's prices up to a date, paid by the people in turn", () => {
        const day = (date: string) => ({ date, legs: [], stops: [{ index: 0, placeId: "p", name: "Museum", arriveMin: 0, startMin: 0, endMin: 60, cost: 20, hours: "open" as const }] });
        const evaluation = { days: [day("2027-01-20"), day("2027-01-21")], issues: [], totals: {} } as unknown as Evaluation;
        const draft = { hotel_place_id: "h", local_costs: { lodging_night: 100 }, days: [], summary: "" } as never;
        const people = [{ id: "a", name: "A", userId: null }, { id: "b", name: "B", userId: null }];
        const spent = sampleSpending({ intake: DEMO_INTAKE, draft, evaluation }, people, "2027-01-20");
        expect(spent.find((e) => e.category === "lodging")?.amount).toBe(300);
        expect(spent.filter((e) => e.category === "activity")).toHaveLength(1);
        expect(new Set(spent.map((e) => e.paidBy))).toEqual(new Set(["a", "b"]));
    });
});
