import { describe, expect, it, vi } from "vitest";
import type { Place } from "@/lib/types";

// three hotels around the Back Bay; transit answers by how far west the hotel is, and has no answer for "far"
const H = (id: string, name: string, lat: number, lon: number, kind = "tourism=hotel"): Place => ({ id, name, lat, lon, kind, area: "Back Bay, Boston", source: "nominatim" });
const NEAR = H("h-near", "Near Hotel", 42.3445, -71.088);
const MID = H("h-mid", "Mid Hotel", 42.351, -71.072);
const FAR = H("h-far", "Far Hotel", 42.366, -71.06);
const HOSTEL = H("h-hostel", "Cheap Hostel", 42.349, -71.065, "tourism=hostel");
const SHOP = H("shop", "Hotel Supply Shop", 42.349, -71.07, "shop=hardware");

vi.mock("@/lib/geo", async (original) => {
    const real = await original<typeof import("@/lib/geo")>();
    return { ...real, searchPlaces: vi.fn(async () => [SHOP, NEAR, MID, FAR, HOSTEL, { ...MID, id: "dup" }]) };
});
vi.mock("@/lib/routing", () => ({
    transitDurations: vi.fn(async (one: Place, many: Place[]) => many.map(() => (one.id === FAR.id ? null : one.id === NEAR.id ? 10 : one.id === MID.id ? 20 : 25))),
}));

const { hotelOptions, tripSights } = await import("@/lib/hotelSearch");
const { bookingLink, hotelChosen, withHotel } = await import("@/lib/hotels");
const { routing } = { routing: await import("@/lib/routing") };
const { draft, intake, registry, shortlist, HOTEL, MFA, GARDNER, CAFE } = await import("./fixtures");

const plan = () =>
    draft([
        {
            date: "2027-01-15",
            stops: [
                { place_id: MFA.id, duration_min: 120, cost_per_person: 30 },
                { place_id: CAFE.id, duration_min: 60, cost_per_person: 20, meal: "lunch" },
                { place_id: GARDNER.id, duration_min: 90, cost_per_person: 20 },
            ],
        },
        { date: "2027-01-16", stops: [{ place_id: MFA.id, duration_min: 60, cost_per_person: 0 }] },
    ]);

describe("hotel options", () => {
    it("measures against the sights only, once each: no meals, no base, no airports", () => {
        expect(tripSights(plan(), registry()).map((p) => p.id)).toEqual([MFA.id, GARDNER.id]);
    });

    it("offers the three lodgings with the shortest average ride, fastest first, and scores the current base", async () => {
        const found = await hotelOptions(intake({ hotel: "" }), plan(), registry());
        expect(found.mode).toBe("transit");
        expect(found.stops).toBe(2);
        expect(found.options.map((o) => o.place.id)).toEqual([NEAR.id, MID.id, HOSTEL.id]);
        expect(found.options[0].avgMin).toBe(10);
        expect(found.options[0].estimated).toBe(0);
        // not a lodging, or the same name twice: never offered
        expect(found.options.map((o) => o.place.id)).not.toContain(SHOP.id);
        expect(found.base?.place.id).toBe(HOTEL.id);
        // one batched transit request per candidate plus the base, each to every sight
        const calls = vi.mocked(routing.transitDurations).mock.calls;
        expect(calls.every(([, many]) => many.length === 2)).toBe(true);
    });

    it("falls back to an estimate where transit has no answer, and says so", async () => {
        const found = await hotelOptions(intake({ hotel: "" }), plan(), registry(), { count: 6 });
        const far = found.options.find((o) => o.place.id === FAR.id)!;
        expect(far.estimated).toBe(2);
        expect(far.avgMin).toBeGreaterThan(12);
    });

    it("times a car trip by driving, without transit", async () => {
        vi.mocked(routing.transitDurations).mockClear();
        const found = await hotelOptions(intake({ hotel: "", getAround: "car" }), plan(), registry());
        expect(found.mode).toBe("drive");
        expect(routing.transitDurations).not.toHaveBeenCalled();
    });

    it("refuses a plan with no sights", async () => {
        await expect(hotelOptions(intake(), draft([]), registry())).rejects.toThrow(/no sights/);
    });
});

describe("choosing a hotel", () => {
    it("names it in the request, adds it to the places and makes it every day's base", () => {
        const d = { ...plan(), state: { list: shortlist(), meals: [] } };
        const next = withHotel({ intake: intake({ hotel: "", hotelHelp: true }), draft: d, registry: registry() }, NEAR);
        expect(next.intake.hotel).toBe("Near Hotel");
        expect(next.intake.hotelHelp).toBe(false);
        expect(hotelChosen(next.intake)).toBe(true);
        expect(next.registry[NEAR.id]).toEqual(NEAR);
        expect(next.state?.list.hotel_place_id).toBe(NEAR.id);
        expect(next.draft.hotel_place_id).toBe(NEAR.id);
    });

    it("swaps only the base of a plan with no state", () => {
        const next = withHotel({ intake: intake({ hotel: "" }), draft: plan(), registry: registry() }, MID);
        expect(next.state).toBeUndefined();
        expect(next.draft.hotel_place_id).toBe(MID.id);
        expect(next.draft.days).toEqual(plan().days);
    });

    it("links a booking-site search for the trip's dates and travelers", () => {
        const url = new URL(bookingLink(NEAR, intake({ adults: 2, kids: 1, nights: 3 })));
        expect(url.hostname).toBe("www.booking.com");
        expect(url.searchParams.get("ss")).toBe("Near Hotel, Back Bay, Boston");
        expect(url.searchParams.get("checkin")).toBe("2027-01-15");
        expect(url.searchParams.get("checkout")).toBe("2027-01-18");
        expect(url.searchParams.get("group_children")).toBe("1");
    });
});
