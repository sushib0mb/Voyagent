import { describe, expect, it, vi } from "vitest";

// no network: straight-line travel estimates, one restaurant at any spot searched, and a real check that finds nothing
vi.mock("@/lib/routing", () => ({ walkMatrix: vi.fn(async () => null), osrmRoute: vi.fn(async () => null), transitRoute: vi.fn(async () => null), transitDurations: vi.fn(async (_one: unknown, many: unknown[]) => many.map(() => null)), nearbyStop: vi.fn(async () => null) }));
vi.mock("@/lib/geo", async (original) => {
    const real = await original<typeof import("@/lib/geo")>();
    let n = 0;
    return { ...real, searchPlaces: vi.fn(async (c: { lat: number; lon: number }) => [{ id: `rest${++n}`, name: `Restaurant ${n}`, kind: "amenity=restaurant", lat: c.lat, lon: c.lon, openingHours: "24/7", source: "overpass" }]) };
});
vi.mock("@/lib/checker", () => ({
    evaluatePlan: vi.fn(async (intake: import("@/lib/types").Intake, draft: import("@/lib/types").Draft) => ({
        days: draft.days.map((d) => ({ date: d.date, legs: [], stops: [] })),
        issues: [],
        totals: { activities: 0, transport: 0, car: 0, total: 0, budget: intake.budget },
        timezone: "America/New_York",
        transitCalls: 0,
    })),
}));

const { PlanSession } = await import("@/lib/planSession");
const { schedule } = await import("@/lib/scheduler");
const { intake, registry, shortlist, MFA, GARDNER, CONSTITUTION, OLD_STATE, LIBRARY } =await import("./fixtures");

// a one-day trip whose sights fill the day, then a revision of it
async function revision() {
    const trip = intake({ nights: 0 });
    const places = registry();
    const list = shortlist({
        items: [
            { place_id: MFA.id, priority: "must", duration_min: 240, cost_per_person: 0 },
            { place_id: GARDNER.id, priority: "must", duration_min: 120, cost_per_person: 0 },
        ],
    });
    const { draft } = await schedule(trip, list, places);
    return new PlanSession(trip, places, { previous: draft, state: { list, meals: [] }, requireFull: true });
}

describe("revisions", () => {
    it("must fill the time a change frees before meals and the final check", async () => {
        const session = await revision();
        // "cut museum time to an hour" leaves most of the day empty
        const edited = await session.editTrip({ update: [{ place_id: MFA.id, duration_min: 60 }, { place_id: GARDNER.id, duration_min: 60 }] });
        expect(edited.error).toBe(false);
        expect(edited.text).toContain("free");
        const refused = await session.finalizeTrip();
        expect(refused.error).toBe(true);
        expect(refused.text).toContain("edit_trip");
        expect(refused.text).toContain("keep_free_time");
    });

    it("lets the traveler keep the freed time when they asked for it", async () => {
        const session = await revision();
        await session.editTrip({ update: [{ place_id: MFA.id, duration_min: 60 }, { place_id: GARDNER.id, duration_min: 60 }], keep_free_time: true });
        expect((await session.finalizeTrip()).error).toBe(false);
    });

    it("stops asking once the edit_trip calls run out, so a run is never stuck", async () => {
        const session = await revision();
        for (let i = 0; i < 4; i++) await session.editTrip({ update: [{ place_id: MFA.id, duration_min: 60 }] });
        expect((await session.finalizeTrip()).error).toBe(false);
    });

    it("goes on once the agent adds sights for the free time", async () => {
        const session = await revision();
        await session.editTrip({ update: [{ place_id: MFA.id, duration_min: 60 }, { place_id: GARDNER.id, duration_min: 60 }] });
        await session.editTrip({
            add: [
                { place_id: CONSTITUTION.id, priority: "nice", duration_min: 120, cost_per_person: 0 },
                { place_id: OLD_STATE.id, priority: "nice", duration_min: 90, cost_per_person: 0 },
                { place_id: LIBRARY.id, priority: "nice", duration_min: 120, cost_per_person: 0 },
            ],
        });
        expect(session.scheduled!.pool.short && session.scheduled!.gaps.length > 0).toBe(false);
        expect((await session.finalizeTrip()).error).toBe(false);
    });
});
