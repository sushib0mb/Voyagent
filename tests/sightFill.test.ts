import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Place } from "@/lib/types";

// no network: straight-line travel estimates, a check that finds nothing, and a map search that returns whatever
// `nearby` holds, plus one restaurant so open meals can be filled
let nearby: Place[] = [];
vi.mock("@/lib/routing", () => ({ walkMatrix: vi.fn(async () => null), osrmRoute: vi.fn(async () => null), transitRoute: vi.fn(async () => null), transitDurations: vi.fn(async (_one: unknown, many: unknown[]) => many.map(() => null)), nearbyStop: vi.fn(async () => null) }));
vi.mock("@/lib/geo", async (original) => {
    const real = await original<typeof import("@/lib/geo")>();
    return {
        ...real,
        searchPlaces: vi.fn(async (c: { lat: number; lon: number }, keyword: string) =>
            keyword === "restaurant" ? [{ id: "rest", name: "Corner Restaurant", kind: "amenity=restaurant", lat: c.lat, lon: c.lon, openingHours: "24/7", source: "overpass" }] : nearby,
        ),
    };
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

const geo = await import("@/lib/geo");
const { buildTrip } = await import("@/lib/trip");
const { pickSights, visitMinutes } = await import("@/lib/sightFill");
const { intake, registry, shortlist, place, MFA, GARDNER, LIBRARY, OLD_STATE, CONSTITUTION } = await import("./fixtures");

// sights a block or two from the MFA
const FENWAY = place("fenway", "Back Bay Fens", "leisure=park", 42.3418, -71.0935, "24/7");
const ARTS = place("arts", "Fenway Arts Gallery", "tourism=gallery", 42.3405, -71.0960, "Mo-Su 10:00-18:00");
const VIEW = place("view", "Fens Lookout", "tourism=viewpoint", 42.3399, -71.0950, "24/7");
const SHOP = place("shop", "Corner Shop", "shop=convenience", 42.3396, -71.0944, "24/7");
const FOREIGN = place("foreign", "美術館", "tourism=museum", 42.3397, -71.0946, "Mo-Su 10:00-17:00");

// a one-day trip that had a long museum day, after the traveler removed the Gardner
function removed() {
    const items = [
        { place_id: MFA.id, priority: "must" as const, duration_min: 120, cost_per_person: 0 },
    ];
    return { trip: intake({ nights: 0 }), places: registry(FENWAY, ARTS, VIEW, SHOP, FOREIGN), state: { list: shortlist({ items }), meals: [], rejected: [GARDNER.id] } };
}

beforeEach(() => {
    nearby = [];
    vi.mocked(geo.searchPlaces).mockClear();
});

describe("filling free time after a free edit", () => {
    it("adds nearby sights as extras and keeps them in the saved state", async () => {
        nearby = [FENWAY, ARTS, VIEW, SHOP, FOREIGN];
        const { trip, places, state } = removed();
        const built = await buildTrip(trip, state, places, { fillMeals: true, fillSights: true });
        const added = built.state.list.items.filter((i) => i.note?.startsWith("added to fill free time"));
        expect(added.length).toBeGreaterThan(0);
        expect(added.every((i) => i.priority === "nice")).toBe(true);
        // never a shop, never a name the traveler cannot read
        expect(added.map((i) => i.place_id)).not.toContain(SHOP.id);
        expect(added.map((i) => i.place_id)).not.toContain(FOREIGN.id);
        expect(built.adjustments.some((a) => a.includes("nearby for free time"))).toBe(true);
        const stops = built.draft.days.flatMap((d) => d.stops.map((s) => s.place_id));
        expect(stops.some((id) => added.some((i) => i.place_id === id))).toBe(true);
    });

    it("never brings back a sight the traveler removed", async () => {
        nearby = [GARDNER, FENWAY];
        const { trip, places, state } = removed();
        const built = await buildTrip(trip, state, places, { fillSights: true });
        expect(built.state.list.items.map((i) => i.place_id)).not.toContain(GARDNER.id);
    });

    it("searches nothing unless asked", async () => {
        nearby = [FENWAY, ARTS];
        const { trip, places, state } = removed();
        const built = await buildTrip(trip, state, places, {});
        expect(built.state.list.items).toHaveLength(1);
        expect(geo.searchPlaces).not.toHaveBeenCalled();
    });

    it("searches nothing when the shortlist still has enough sights", async () => {
        nearby = [FENWAY, ARTS];
        const { trip, places } = removed();
        const items = [MFA, GARDNER, LIBRARY, OLD_STATE, CONSTITUTION].map((p) => ({ place_id: p.id, priority: "nice" as const, duration_min: 180, cost_per_person: 0 }));
        const built = await buildTrip(trip, { list: shortlist({ items }), meals: [] }, places, { fillSights: true });
        expect(built.scheduled.pool.short).toBe(false);
        expect(built.state.list.items).toHaveLength(items.length);
        expect(vi.mocked(geo.searchPlaces).mock.calls.filter(([, k]) => k !== "restaurant")).toHaveLength(0);
    });
});

describe("pickSights", () => {
    const gap = { date: "2027-01-15", after: MFA, afterName: MFA.name, at: 720, minutes: 180 };

    it("ranks places with more to go on first, then the nearest, once per name", () => {
        const far = { ...ARTS, id: "far", name: "Known Museum", kind: "tourism=museum", lat: 42.35, notable: true };
        const twin = { ...FENWAY, id: "twin" };
        const picked = pickSights([VIEW, FENWAY, twin, far], gap, new Set(), new Set());
        expect(picked.map((p) => p.id)).toEqual(["far", "view", "fenway"]);
    });

    it("knows how long a visit takes by kind, and skips what is not a sight", () => {
        expect(visitMinutes("tourism=museum")).toBe(90);
        expect(visitMinutes("leisure=park")).toBe(45);
        expect(visitMinutes("shop=convenience")).toBeUndefined();
        expect(visitMinutes("amenity=restaurant")).toBeUndefined();
    });
});
