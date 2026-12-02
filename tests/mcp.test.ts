import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/routing", () => ({ walkMatrix: vi.fn(async () => null), osrmRoute: vi.fn(async () => null), transitRoute: vi.fn(async () => null), transitDurations: vi.fn(async (_one: unknown, many: unknown[]) => many.map(() => null)), nearbyStop: vi.fn(async () => null) }));
// the map apis answer from the fixtures: geocode finds the place whose name contains the query
vi.mock("@/lib/geo", async (original) => {
    const real = await original<typeof import("@/lib/geo")>();
    const { registry } = await import("./fixtures");
    const all = Object.values(registry());
    let searches = 0;
    return {
        ...real,
        geocode: vi.fn(async (q: string) => all.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()))),
        // one restaurant right at the spot searched, open all day, new each time; for "hotel", three hotels around it
        searchPlaces: vi.fn(async (c: { lat: number; lon: number }, keyword: string) =>
            keyword === "hotel"
                ? [1, 2, 3].map((k) => ({ id: `hotel${k}`, name: `Hotel ${k}`, kind: "tourism=hotel", lat: c.lat + k * 0.002, lon: c.lon, source: "nominatim" }))
                : [{ id: `rest${++searches}`, name: `Restaurant ${searches}`, kind: "amenity=restaurant", lat: c.lat, lon: c.lon, openingHours: "24/7", source: "overpass" }],
        ),
        findAirport: vi.fn(async () => undefined),
    };
});
// the real check is replaced by one that times each stop in order and finds nothing wrong
vi.mock("@/lib/checker", () => ({
    evaluatePlan: vi.fn(async (intake: import("@/lib/types").Intake, draft: import("@/lib/types").Draft, registry: import("@/lib/types").Registry) => ({
        days: draft.days.map((d) => ({
            date: d.date,
            legs: [],
            stops: d.stops.map((s, index) => ({ index, placeId: s.place_id, name: registry[s.place_id]?.name ?? s.place_id, arriveMin: 600 + index * 120, startMin: 600 + index * 120, endMin: 600 + index * 120 + s.duration_min, cost: 0, hours: "open" })),
        })),
        issues: [],
        totals: { activities: 0, transport: 0, car: 0, total: 0, budget: intake.budget },
        timezone: "America/New_York",
        transitCalls: 0,
    })),
}));

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
const { createMcpServer } = await import("@/lib/mcp/server");
const { ApiError } = await import("@/lib/auth");
const { hashToken, newToken, requireAgent } = await import("@/lib/agentTokens");
const { HOTEL, MFA, GARDNER, OLD_STATE, CONSTITUTION, costs } = await import("./fixtures");
import type { Store, Trip, TripInput } from "@/lib/store";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";

// an in-memory stand-in for lib/store.ts with the same ownership and version rules
function memoryStore() {
    const trips = new Map<string, Trip & { userId: string; work: unknown }>();
    let n = 0;
    const own = (userId: string, id: string) => {
        const t = trips.get(id);
        if (!t || t.userId !== userId) throw new ApiError(404, "no such trip");
        return t;
    };
    const store = {
        async list(userId: string) {
            return [...trips.values()].filter((t) => t.userId === userId).map((t) => ({ id: t.id, title: t.title, version: t.version, updatedAt: t.updatedAt, destination: t.intake.destination, startDate: t.intake.startDate, nights: t.intake.nights }));
        },
        async get(userId: string, id: string) {
            const trip: Partial<Trip & { userId: string; work: unknown }> = structuredClone(own(userId, id));
            delete trip.userId;
            delete trip.work;
            return trip as Trip;
        },
        async create(userId: string, input: TripInput) {
            const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
            const trip = { ...(structuredClone(input) as unknown as Trip), id, title: input.title ?? "trip", version: 1, updatedAt: "now", userId, work: null };
            trips.set(id, trip);
            return { id, version: 1, updatedAt: "now" };
        },
        async update(userId: string, id: string, version: number, input: TripInput) {
            const t = own(userId, id);
            if (t.version !== version) throw new ApiError(409, "changed elsewhere", { version: t.version });
            Object.assign(t, structuredClone(input), { version: version + 1 });
            return { id, version: t.version, updatedAt: "now" };
        },
        async getWork(userId: string, id: string) {
            return structuredClone(own(userId, id).work ?? null);
        },
        async saveWork(userId: string, id: string, work: unknown) {
            own(userId, id).work = structuredClone(work);
        },
    };
    return { store: store as unknown as Store, trips };
}

async function connect(userId: string, store: Store) {
    const server = createMcpServer(userId, () => store);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "test", version: "1" });
    await client.connect(b);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
        const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
        return { text: r.content.map((c) => c.text).join("\n"), isError: !!r.isError };
    };
    return { client, call };
}

const tripRequest = { destination: "Boston", start_date: "2027-01-15", nights: 1, hotel: "Back Bay Hotel", budget: 1000 };
const list = {
    hotel_place_id: HOTEL.id,
    local_costs: costs,
    summary: "museums",
    items: [
        { place_id: MFA.id, priority: "must", duration_min: 180, cost_per_person: 30 },
        { place_id: GARDNER.id, priority: "nice", duration_min: 90, cost_per_person: 20 },
        { place_id: CONSTITUTION.id, priority: "must", duration_min: 90, cost_per_person: 0 },
    ],
};

// picks the first listed restaurant for every meal slot in a schedule report
async function chooseAll(call: Awaited<ReturnType<typeof connect>>["call"], id: string, report: string) {
    const choices = [...report.matchAll(/\[(\S+ (?:lunch|dinner))\][^\n]*\n\s+(\S+) \|/g)].map((m) => ({ slot: m[1], place_id: m[2], cost_per_person: 20 }));
    expect(choices.length).toBeGreaterThan(0);
    const r = await call("choose_meals", { trip_id: id, choices });
    expect(r.text).not.toContain("rejected");
}

// creates a trip and looks up the shortlist's sights, as an agent would
async function startTrip(call: Awaited<ReturnType<typeof connect>>["call"], over: Record<string, unknown> = {}) {
    const id = (await call("create_trip", { ...tripRequest, ...over })).text.match(/created trip (\S+)/)![1];
    for (const q of ["Museum of Fine Arts", "Gardner", "USS Constitution"]) expect((await call("find_place", { trip_id: id, query: q })).isError).toBe(false);
    return id;
}

describe("mcp server", () => {
    let mem: ReturnType<typeof memoryStore>;
    beforeEach(() => {
        mem = memoryStore();
    });

    it("lists the tools and the planning prompt", async () => {
        const { client } = await connect(USER, mem.store);
        const names = (await client.listTools()).tools.map((t) => t.name);
        expect(names).toEqual(expect.arrayContaining(["list_trips", "get_trip", "create_trip", "find_place", "search_places", "schedule_trip", "choose_meals", "finalize_trip", "remove_stop", "move_to_day", "add_stop", "check_trip"]));
        const prompt = await client.getPrompt({ name: "plan_trip", arguments: { request: "Boston for a weekend" } });
        expect(JSON.stringify(prompt.messages)).toContain("Boston for a weekend");
    });

    it("plans a trip across calls: create, find, schedule, finalize, then the plan is saved", async () => {
        const { call } = await connect(USER, mem.store);
        const id = await startTrip(call);

        const found = await call("find_place", { trip_id: id, query: "Old State" });
        expect(found.text).toContain(OLD_STATE.id);
        expect(mem.trips.get(id)!.registry[OLD_STATE.id]).toBeUndefined();
        expect((mem.trips.get(id)!.work as { places: Record<string, unknown> }).places[OLD_STATE.id]).toBeDefined();

        const scheduled = await call("schedule_trip", { trip_id: id, ...list, items: [...list.items, { place_id: OLD_STATE.id, priority: "nice", duration_min: 60, cost_per_person: 0 }] });
        expect(scheduled.isError).toBe(false);
        expect(scheduled.text).toContain("schedule_trip calls left: 9");
        const early = await call("finalize_trip", { trip_id: id });
        expect(early.isError).toBe(true);
        expect(early.text).toContain("choose_meals");
        await chooseAll(call, id, scheduled.text);
        expect((await call("get_trip", { trip_id: id })).text).toContain("planning in progress");

        const final = await call("finalize_trip", { trip_id: id, summary: "A museum weekend." });
        expect(final.isError).toBe(false);
        expect(final.text).toContain("saved as version 2");
        const trip = mem.trips.get(id)!;
        expect(trip.work).toBeNull();
        expect(trip.draft.summary).toBe("A museum weekend.");
        const placed = trip.draft.days.flatMap((d) => d.stops.map((s) => s.place_id));
        expect(placed).toContain(MFA.id);
        // a place found while planning is now part of the saved trip
        expect(trip.registry[OLD_STATE.id]).toBeDefined();
    });

    it("edits a saved plan: remove, move and add re-check and bump the version", async () => {
        const { call } = await connect(USER, mem.store);
        const id = await startTrip(call, { nights: 2 });
        await chooseAll(call, id, (await call("schedule_trip", { trip_id: id, ...list })).text);
        expect((await call("finalize_trip", { trip_id: id })).isError).toBe(false);
        const before = structuredClone(mem.trips.get(id)!);
        const day = before.draft.days.find((d) => d.stops.length > 0)!;
        const other = before.draft.days.find((d) => d.date !== day.date)!;
        const first = day.stops[0].place_id;
        const count = () => mem.trips.get(id)!.draft.days.flatMap((d) => d.stops).length;
        const total = count();

        const moved = await call("move_to_day", { trip_id: id, day: day.date, index: 0, to_day: other.date });
        expect(moved.isError).toBe(false);
        expect(mem.trips.get(id)!.draft.days.find((d) => d.date === other.date)!.stops.at(-1)!.place_id).toBe(first);

        const removed = await call("remove_stop", { trip_id: id, day: other.date, index: mem.trips.get(id)!.draft.days.find((d) => d.date === other.date)!.stops.length - 1 });
        expect(removed.isError).toBe(false);
        expect(count()).toBe(total - 1);

        const added = await call("add_stop", { trip_id: id, day: other.date, place_id: first, duration_min: 60, cost_per_person: 0 });
        expect(added.isError).toBe(false);
        expect(count()).toBe(total);
        expect(mem.trips.get(id)!.version).toBe(before.version + 3);

        expect((await call("remove_stop", { trip_id: id, day: other.date, index: 99 })).isError).toBe(true);
        expect((await call("add_stop", { trip_id: id, day: other.date, place_id: "nowhere", duration_min: 60, cost_per_person: 0 })).text).toContain("unknown place id");
    });

    it("suggests three hotels for a trip with none, and rebuilds the plan around the one chosen", async () => {
        const { call } = await connect(USER, mem.store);
        const id = await startTrip(call, { hotel: "", hotel_help: true });
        expect((await call("get_trip", { trip_id: id })).text).toContain("wants help choosing");
        expect((await call("hotel_options", { trip_id: id })).text).toContain("no saved plan yet");
        // the agent picks a central base itself, as the planner does when no hotel is given
        await call("find_place", { trip_id: id, query: HOTEL.name });
        await chooseAll(call, id, (await call("schedule_trip", { trip_id: id, ...list })).text);
        const final = await call("finalize_trip", { trip_id: id });
        expect(final.text).toContain("call hotel_options");

        const options = await call("hotel_options", { trip_id: id });
        expect(options.isError).toBe(false);
        expect(options.text).toContain("no hotel chosen yet");
        expect(options.text).toMatch(/1\. hotel1 \| Hotel 1 \|/);
        expect(options.text).toContain("booking.com");
        expect(options.text).toContain("price not checked");
        expect(options.text).toContain(`current base: ${HOTEL.name}`);

        const before = mem.trips.get(id)!.version;
        const chosen = await call("choose_hotel", { trip_id: id, place_id: "hotel1" });
        expect(chosen.isError).toBe(false);
        expect(chosen.text).toContain(`base: ${HOTEL.name} -> Hotel 1`);
        expect(chosen.text).toContain(`saved as version ${before + 1}`);
        const trip = mem.trips.get(id)!;
        expect(trip.intake.hotel).toBe("Hotel 1");
        expect(trip.draft.hotel_place_id).toBe("hotel1");
        expect(trip.draft.state?.list.hotel_place_id).toBe("hotel1");
        expect(trip.registry.hotel1).toBeDefined();
        expect((await call("get_trip", { trip_id: id })).text).toContain("hotel: Hotel 1");
        expect((await call("choose_hotel", { trip_id: id, place_id: "nowhere" })).text).toContain("unknown place id");
    });

    it("refuses to finalize before scheduling, and never shows another user's trips", async () => {
        const mine = await connect(USER, mem.store);
        const id = (await mine.call("create_trip", tripRequest)).text.match(/created trip (\S+)/)![1];
        const early = await mine.call("finalize_trip", { trip_id: id });
        expect(early.isError).toBe(true);
        expect(early.text).toContain("schedule_trip first");

        const theirs = await connect(OTHER, mem.store);
        expect((await theirs.call("list_trips")).text).toContain("no saved trips");
        const peek = await theirs.call("get_trip", { trip_id: id });
        expect(peek.isError).toBe(true);
        expect(peek.text).toBe("no such trip");
    });

    it("reports invalid input as a tool error", async () => {
        const { call } = await connect(USER, mem.store);
        const r = await call("create_trip", { ...tripRequest, start_date: "next friday" });
        expect(r.isError).toBe(true);
    });
});

describe("agent tokens", () => {
    const req = (auth?: string) => new Request("http://localhost/api/mcp", { method: "POST", headers: auth ? { authorization: auth } : {} });

    it("makes random tokens and stores only their hash", () => {
        const a = newToken();
        const b = newToken();
        expect(a.token).toMatch(/^voy_[A-Za-z0-9_-]{43}$/);
        expect(a.token).not.toBe(b.token);
        expect(a.hash).toBe(hashToken(a.token));
        expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
        expect(a.token.startsWith(a.prefix)).toBe(true);
    });

    it("finds the user for a valid token and refuses anything else", async () => {
        vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://supabase.test");
        vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test");
        const { token, hash } = newToken();
        const tokenUser = vi.fn(async (h: string) => (h === hash ? USER : null));
        const store = () => ({ tokenUser }) as unknown as Store;

        expect(await requireAgent(req(`Bearer ${token}`), store)).toEqual({ id: USER });
        expect(tokenUser).toHaveBeenCalledWith(hash);
        for (const bad of [undefined, "Bearer nope", `Bearer ${newToken().token}`]) {
            const e = await requireAgent(req(bad), store).catch((err: unknown) => err);
            expect(e).toBeInstanceOf(ApiError);
            expect((e as InstanceType<typeof ApiError>).status).toBe(401);
        }
        vi.unstubAllEnvs();
    });
});
