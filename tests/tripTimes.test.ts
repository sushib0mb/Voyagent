import { describe, expect, it, vi } from "vitest";

// the arrive and leave times picked with the dates, for a trip with no flights: the first day starts when the
// traveler reaches the hotel and the last ends when they leave it. no network: rides are straight-line estimates
vi.mock("@/lib/routing", () => ({
    walkMatrix: vi.fn(async () => null),
    osrmRoute: vi.fn(async () => null),
    transitRoute: vi.fn(async () => null),
    transitDurations: vi.fn(async (_one: unknown, many: unknown[]) => many.map(() => null)),
    nearbyStop: vi.fn(async () => null),
}));

const { schedule } = await import("@/lib/scheduler");
const { evaluatePlan } = await import("@/lib/checker");
const { dayEnd } = await import("@/lib/rules");
const { draft, intake, registry, shortlist, MFA, LIBRARY } = await import("./fixtures");

describe("dayEnd", () => {
    it("ends the last day at the leave time only when no flight leaves", () => {
        const trip = intake({ nights: 2, departureTime: "13:00" });
        expect(dayEnd(trip, 2, undefined, false)).toBe(13 * 60);
        expect(dayEnd(trip, 2, undefined, true)).toBeNull();
        expect(dayEnd(trip, 1, undefined, false)).toBeNull();
    });

    it("keeps the earlier of an asked early end and the leave time", () => {
        const trip = intake({ nights: 1, departureTime: "15:00" });
        expect(dayEnd(trip, 1, "12:30", false)).toBe(12 * 60 + 30);
        expect(dayEnd(trip, 1, "16:00", false)).toBe(15 * 60);
        expect(dayEnd(intake({ nights: 1 }), 1, "16:00", false)).toBe(16 * 60);
    });
});

describe("arrive and leave times without flights", () => {
    it("starts the first day after arriving and ends the last by the leave time", async () => {
        const result = await schedule(intake({ nights: 1, arrivalTime: "14:00", departureTime: "12:00" }), shortlist(), registry());
        expect(result.report).toContain("2027-01-15 (");
        expect(result.report).toMatch(/2027-01-15 \([^)]*\), from 14:15:/);
        const last = result.report.split("\n").findIndex((l) => l.startsWith("2027-01-16"));
        expect(result.report.split("\n").slice(last).find((l) => l.includes("back at"))).toContain("must be there by 12:00");
    });

    it("leaves the days alone when no times are given", async () => {
        const result = await schedule(intake({ nights: 1 }), shortlist(), registry());
        expect(result.report).not.toMatch(/from 14:15:/);
        expect(result.report).not.toContain("must be there by");
    });

    it("checks the first stop from the arrive time and the last day against the leave time", async () => {
        const plan = draft([
            { date: "2027-01-15", stops: [{ place_id: LIBRARY.id, duration_min: 60, cost_per_person: 0 }] },
            { date: "2027-01-16", stops: [{ place_id: MFA.id, duration_min: 180, cost_per_person: 0 }] },
        ]);
        const ev = await evaluatePlan(intake({ nights: 1, arrivalTime: "15:00", departureTime: "11:00" }), plan, registry());
        expect(ev.days[0].stops[0].arriveMin).toBeGreaterThanOrEqual(15 * 60 + 15);
        const late = ev.issues.find((i) => i.code === "day_too_long" && i.day === "2027-01-16");
        expect(late?.message).toContain("asked to be back by 11:00");
    });
});
