import { describe, expect, it } from "vitest";
import { DEMO_INTAKE, matchesDemo, replayTimes } from "@/lib/demo";
import { sampleSpending } from "@/lib/demoSpending";
import type { Evaluation } from "@/lib/types";

describe("the class demo", () => {
    it("plays back only the demo trip: Tokyo, its dates, no hotel", () => {
        expect(matchesDemo(DEMO_INTAKE)).toBe(true);
        expect(matchesDemo({ ...DEMO_INTAKE, destination: " tokyo ", budget: 900 })).toBe(true);
        expect(matchesDemo({ ...DEMO_INTAKE, hotel: "Shinjuku Station" })).toBe(false);
        expect(matchesDemo({ ...DEMO_INTAKE, startDate: "2027-01-21" })).toBe(false);
        expect(matchesDemo(undefined)).toBe(false);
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
