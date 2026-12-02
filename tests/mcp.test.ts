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
const { ElicitRequestSchema } = await import("@modelcontextprotocol/sdk/types.js");
const { createMcpServer } = await import("@/lib/mcp/server");
const { ApiError } = await import("@/lib/auth");
const { hashToken, newToken, requireAgent } = await import("@/lib/agentTokens");
const { HOTEL, MFA, GARDNER, OLD_STATE, CONSTITUTION, costs, draft, intake, registry, shortlist } = await import("./fixtures");
import type { Actor, ExpenseInput, Payment, PaymentInput, Store, Trip, TripInput } from "@/lib/store";
import type { Expense } from "@/lib/money";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
// the people on a trip, for expenses: the user and a friend without an account
const ME = "44444444-4444-4444-8444-444444444444";
const FRIEND = "55555555-5555-4555-8555-555555555555";

// an in-memory stand-in for lib/store.ts with the same ownership and version rules
function memoryStore() {
    const trips = new Map<string, Trip & { userId: string; work: unknown }>();
    const expenses: Expense[] = [];
    const payments: (Payment & { tripId: string })[] = [];
    const actors: Actor[] = [];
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
        async listExpenses(userId: string, id: string) {
            own(userId, id);
            return structuredClone(expenses.filter((e) => e.tripId === id));
        },
        async listPeople(user: { id: string; name?: string | null }, id: string) {
            own(user.id, id);
            return [
                { id: ME, name: user.name ?? "Trip owner", userId: user.id },
                { id: FRIEND, name: "Sam", userId: null },
            ];
        },
        async agentUser(userId: string) {
            return { id: userId, name: "Ana", email: "ana@example.com" };
        },
        async createExpense(actor: Actor, id: string, input: ExpenseInput) {
            own(typeof actor === "string" ? actor : actor.id, id);
            actors.push(actor);
            const e = { ...input, id: `exp${expenses.length + 1}`, tripId: id, spentAt: "now", receiptUrl: null } as Expense;
            expenses.push(e);
            return structuredClone(e);
        },
        async updateExpense(actor: Actor, id: string, expenseId: string, input: ExpenseInput) {
            own(typeof actor === "string" ? actor : actor.id, id);
            const e = expenses.find((x) => x.id === expenseId && x.tripId === id);
            if (!e) throw new ApiError(404, "no such expense");
            Object.assign(e, input);
            return structuredClone(e);
        },
        async removeExpense(actor: Actor, id: string, expenseId: string) {
            own(typeof actor === "string" ? actor : actor.id, id);
            expenses.splice(
                expenses.findIndex((x) => x.id === expenseId),
                1,
            );
        },
        async listPayments(userId: string, id: string) {
            own(userId, id);
            return structuredClone(payments.filter((p) => p.tripId === id));
        },
        async recordPayment(actor: Actor, id: string, input: PaymentInput) {
            const userId = typeof actor === "string" ? actor : actor.id;
            own(userId, id);
            const p = { ...input, currency: input.currency.toUpperCase(), id: `pay${payments.length + 1}`, tripId: id, recordedBy: userId, confirmedAt: null, createdAt: "now" };
            payments.push(p);
            return structuredClone(p);
        },
        // as the store: only the account tied to the person who received it (here the user, ME) can confirm
        async confirmPayment(actor: Actor, id: string, paymentId: string) {
            own(typeof actor === "string" ? actor : actor.id, id);
            const p = payments.find((x) => x.id === paymentId && x.tripId === id);
            if (!p) throw new ApiError(404, "no such payment on this trip");
            if (p.to !== ME) throw new ApiError(403, "only the person who received the money can confirm it");
            p.confirmedAt = "now";
            return structuredClone(p);
        },
        async removePayment(actor: Actor, id: string, paymentId: string) {
            own(typeof actor === "string" ? actor : actor.id, id);
            const i = payments.findIndex((x) => x.id === paymentId && x.tripId === id);
            if (i < 0) throw new ApiError(404, "no such payment on this trip");
            payments.splice(i, 1);
        },
        async profileTrips(userId: string) {
            return [...trips.values()].filter((t) => t.userId === userId).map((t) => structuredClone({ id: t.id, title: t.title, intake: t.intake, draft: t.draft, registry: t.registry }));
        },
        async getWork(userId: string, id: string) {
            return structuredClone(own(userId, id).work ?? null);
        },
        async saveWork(userId: string, id: string, work: unknown) {
            own(userId, id).work = structuredClone(work);
        },
    };
    return { store: store as unknown as Store, trips, expenses, payments, actors };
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

// every question of the website's form answered, as start_trip wants them
const tripRequest = {
    destination: "Boston",
    start_date: "2027-01-15",
    nights: 1,
    arrival_airport: "",
    departure_airport: "",
    hotel: "Back Bay Hotel",
    adults: 2,
    kids: 0,
    budget: 1000,
    currency: "USD",
    lodging_per_night: null,
    get_around: "transit",
    max_walk_min: 15,
    pace: "normal",
    interests: "museums",
};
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
    const id = (await call("start_trip", { ...tripRequest, ...over })).text.match(/created trip (\S+)/)![1];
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
        expect(names).toEqual(expect.arrayContaining(["list_trips", "get_trip", "start_trip", "find_place", "search_places", "schedule_trip", "choose_meals", "finalize_trip", "remove_stop", "move_to_day", "add_stop", "set_day", "budget_options", "fit_budget", "hotel_options", "choose_hotel", "check_trip", "list_expenses", "add_expense", "edit_expense", "delete_expense", "settle_up", "record_payment", "confirm_payment", "undo_payment"]));
        const prompt = await client.getPrompt({ name: "plan_trip", arguments: { request: "Boston for a weekend" } });
        expect(JSON.stringify(prompt.messages)).toContain("Boston for a weekend");
        // the prompt asks the website's questions first
        expect(JSON.stringify(prompt.messages)).toContain("start_trip");
        expect(JSON.stringify(prompt.messages)).toContain("max_walk_min");
        expect(names).not.toContain("create_trip");
    });

    it("start_trip tells the agent what the traveler's earlier trips show", async () => {
        // an earlier trip where both museums were removed from the plan
        const reg = registry();
        const d = { ...draft([{ date: "2026-06-01", stops: [{ place_id: CONSTITUTION.id, duration_min: 90, cost_per_person: 0 }] }]) };
        d.state = { list: shortlist({ items: [{ place_id: CONSTITUTION.id, priority: "nice", duration_min: 90, cost_per_person: 0 }] }), meals: [], rejected: [MFA.id, GARDNER.id] };
        mem.trips.set("past", { id: "past", title: "Boston in June", version: 1, updatedAt: "now", userId: USER, work: null, intake: { ...intake(), startDate: "2026-06-01", nights: 0 }, draft: d, evaluation: null, registry: reg } as never);
        const { call } = await connect(USER, mem.store);
        const r = await call("start_trip", tripRequest);
        expect(r.text).toContain("earlier trip");
        expect(r.text).toContain("Tends to skip museums and galleries");
        // a trip back to Boston hears what it already saw
        expect(r.text).toContain(`Already visited on an earlier trip here (prefer new places unless the request asks for these): ${CONSTITUTION.name}`);
    });

    it("adds, changes, lists and deletes expenses, credited to the user by name", async () => {
        const { call } = await connect(USER, mem.store);
        const id = (await call("start_trip", tripRequest)).text.match(/created trip (\S+)/)![1];

        const added = await call("add_expense", { trip_id: id, amount: 42.5, category: "activity", note: "museum tickets", day: "2027-01-15" });
        expect(added.isError).toBe(false);
        // the trip's currency, paid by the user, shared by everyone
        expect(added.text).toContain("42.50 USD | activity | museum tickets | paid by Ana | shared by everyone");
        expect(mem.expenses[0]).toMatchObject({ amount: 42.5, currency: "USD", paidBy: ME, sharedWith: null, day: "2027-01-15" });
        expect(mem.actors[0]).toMatchObject({ id: USER, name: "Ana" });

        const changed = await call("edit_expense", { trip_id: id, expense_id: "exp1", amount: 30, paid_by: FRIEND, shared_with: [ME] });
        expect(changed.isError).toBe(false);
        expect(mem.expenses[0]).toMatchObject({ amount: 30, note: "museum tickets", category: "activity", paidBy: FRIEND, sharedWith: [ME] });

        const listed = await call("list_expenses", { trip_id: id });
        expect(listed.text).toContain(`${FRIEND} | Sam`);
        expect(listed.text).toContain("exp1 | 2027-01-15 | 30.00 USD | activity | museum tickets | paid by Sam | shared by Ana");

        expect((await call("edit_expense", { trip_id: id, expense_id: "nope", amount: 1 })).isError).toBe(true);
        expect((await call("add_expense", { trip_id: id, amount: -1, category: "activity" })).isError).toBe(true);
        expect((await call("delete_expense", { trip_id: id, expense_id: "exp1" })).text).toContain("deleted:");
        expect(mem.expenses).toEqual([]);
        // someone else's trip is not found
        const other = await connect(OTHER, mem.store);
        expect((await other.call("add_expense", { trip_id: id, amount: 5, category: "other" })).isError).toBe(true);
    });

    it("settles up: who owes whom, a payment recorded, confirmed by who received it, and undone", async () => {
        const { call } = await connect(USER, mem.store);
        const id = (await call("start_trip", tripRequest)).text.match(/created trip (\S+)/)![1];
        // Ana pays 100 for both of them: Sam owes her 50
        await call("add_expense", { trip_id: id, amount: 100, category: "other", note: "dinner" });
        const owed = await call("settle_up", { trip_id: id });
        expect(owed.isError).toBe(false);
        expect(owed.text).toContain("shared spending: 100.00 USD");
        expect(owed.text).toContain(`${ME} | Ana: paid 100.00, share 50.00, sent 0.00, received 0.00 → is owed 50.00 USD`);
        expect(owed.text).toContain(`Sam pays Ana 50.00 USD (record_payment from ${FRIEND} to ${ME})`);

        // Sam pays back 20: 30 left, waiting for Ana to confirm
        const paid = await call("record_payment", { trip_id: id, from: FRIEND, to: ME, amount: 20 });
        expect(paid.isError).toBe(false);
        expect(paid.text).toContain("recorded pay1: Sam paid Ana 20.00 USD, waiting for Ana to confirm");
        expect(paid.text).toContain("Sam pays Ana 30.00 USD");
        expect(mem.payments[0]).toMatchObject({ from: FRIEND, to: ME, amount: 20, currency: "USD", recordedBy: USER });

        expect((await call("confirm_payment", { trip_id: id, payment_id: "pay1" })).text).toContain("confirmed pay1");
        expect((await call("settle_up", { trip_id: id })).text).toContain("pay1 | Sam paid Ana 20.00 USD | confirmed by Ana");

        // nobody pays themselves; a payment Ana did not receive is not hers to confirm
        expect((await call("record_payment", { trip_id: id, from: ME, to: ME, amount: 5 })).isError).toBe(true);
        await call("record_payment", { trip_id: id, from: ME, to: FRIEND, amount: 5 });
        expect((await call("confirm_payment", { trip_id: id, payment_id: "pay2" })).isError).toBe(true);

        const undone = await call("undo_payment", { trip_id: id, payment_id: "pay2" });
        expect(undone.text).toContain("undid pay2");
        expect(undone.text).toContain("Sam pays Ana 30.00 USD");
        expect(mem.payments.map((p) => p.id)).toEqual(["pay1"]);
        expect((await call("settle_up", { trip_id: id })).text).toContain("status: Not settled: 1 payment still to make.");

        // Sam pays the last 30: even, but settled only once Ana confirms it
        const last = (await call("record_payment", { trip_id: id, from: FRIEND, to: ME, amount: 30 })).text.match(/recorded (\S+):/)![1];
        expect((await call("settle_up", { trip_id: id })).text).toContain("status: Even, but 1 payment waits for the person who received it to confirm.");
        await call("confirm_payment", { trip_id: id, payment_id: last });
        expect((await call("settle_up", { trip_id: id })).text).toContain("status: Settled: everyone is even and every payment is confirmed.");
        // a taxi added afterwards opens it again
        await call("add_expense", { trip_id: id, amount: 10, category: "transport", note: "taxi" });
        expect((await call("settle_up", { trip_id: id })).text).toContain("status: Not settled: 1 payment still to make.");
        // someone else's trip is not found
        const other = await connect(OTHER, mem.store);
        expect((await other.call("settle_up", { trip_id: id })).isError).toBe(true);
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

    it("edits a saved plan by rebuilding it: remove, move, add and a day's settings each save and say what moved", async () => {
        const { call } = await connect(USER, mem.store);
        const id = await startTrip(call, { nights: 2 });
        await chooseAll(call, id, (await call("schedule_trip", { trip_id: id, ...list })).text);
        expect((await call("finalize_trip", { trip_id: id })).isError).toBe(false);
        const trip = () => mem.trips.get(id)!;
        const where = (placeId: string) => trip().draft.days.filter((d) => d.stops.some((s) => s.place_id === placeId && !s.meal)).map((d) => d.date);
        const version = trip().version;
        expect(trip().draft.state).toBeDefined();
        const dates = trip().draft.days.map((d) => d.date);

        // move: the sight is pinned to the new day and the days are arranged again
        const from = where(MFA.id)[0];
        const to = dates.find((d) => d !== from)!;
        const index = trip().draft.days.find((d) => d.date === from)!.stops.findIndex((s) => s.place_id === MFA.id);
        const moved = await call("move_to_day", { trip_id: id, day: from, index, to_day: to });
        expect(moved.isError).toBe(false);
        expect(moved.text).toContain(`moved Museum of Fine Arts from ${from} to ${to}`);
        expect(moved.text).toContain("changes:");
        expect(where(MFA.id)).toEqual([to]);
        expect(trip().draft.state!.list.items.find((i) => i.place_id === MFA.id)!.day).toBe(to);
        // moving it is the traveler's choice, which the traveler profile counts (the planner's must-sees do not)
        expect(trip().draft.state!.list.items.find((i) => i.place_id === MFA.id)!.by).toBe("traveler");

        // remove: the sight leaves the shortlist
        const g = where(CONSTITUTION.id)[0];
        const gi = trip().draft.days.find((d) => d.date === g)!.stops.findIndex((s) => s.place_id === CONSTITUTION.id);
        const removed = await call("remove_stop", { trip_id: id, day: g, index: gi, said: "  ships are not  our thing " });
        expect(removed.text).toContain("dropped USS Constitution");
        expect(where(CONSTITUTION.id)).toEqual([]);
        expect(trip().draft.state!.list.items.some((i) => i.place_id === CONSTITUTION.id)).toBe(false);
        // the traveler's reason, in their words, is kept with the trip for the profile
        expect(trip().draft.state!.asks).toEqual([{ date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), text: "ships are not our thing", via: "agent" }]);

        // add: a place found by name, pinned to its day
        await call("find_place", { trip_id: id, query: "Old State" });
        const added = await call("add_stop", { trip_id: id, day: dates[1], place_id: OLD_STATE.id, duration_min: 60, cost_per_person: 15 });
        expect(added.text).toContain(`added Old State House on ${dates[1]}`);
        expect(where(OLD_STATE.id)).toEqual([dates[1]]);
        expect(trip().draft.state!.list.items.find((i) => i.place_id === OLD_STATE.id)!.by).toBe("traveler");

        // a day's own settings
        const late = await call("set_day", { trip_id: id, day: dates[1], start: "11:00", pace: "relaxed" });
        expect(late.isError).toBe(false);
        expect(late.text).toContain(`${dates[1]}: starts 11:00, relaxed pace`);
        expect(trip().draft.state!.list.days).toEqual([{ date: dates[1], start: "11:00", pace: "relaxed" }]);
        const cleared = await call("set_day", { trip_id: id, day: dates[1], clear: true });
        expect(cleared.text).toContain("back to the trip's own pace");
        expect(trip().draft.state!.list.days).toEqual([]);
        expect(trip().version).toBe(version + 5);

        expect((await call("set_day", { trip_id: id, day: dates[1] })).text).toContain("nothing to change");
        expect((await call("remove_stop", { trip_id: id, day: dates[0], index: 99 })).isError).toBe(true);
        expect((await call("add_stop", { trip_id: id, day: dates[0], place_id: "nowhere", duration_min: 60, cost_per_person: 0 })).text).toContain("unknown place id");
        // a restaurant follows its sights
        const lunchDay = trip().draft.days.find((d) => d.stops.some((s) => s.meal))!;
        const li = lunchDay.stops.findIndex((s) => s.meal);
        expect((await call("move_to_day", { trip_id: id, day: lunchDay.date, index: li, to_day: dates.find((d) => d !== lunchDay.date)! })).text).toContain("restaurants follow");
    });

    it("refuses an edit saved over a newer version (the website changed it meanwhile)", async () => {
        const { call } = await connect(USER, mem.store);
        const id = await startTrip(call);
        await chooseAll(call, id, (await call("schedule_trip", { trip_id: id, ...list })).text);
        await call("finalize_trip", { trip_id: id });
        const day = mem.trips.get(id)!.draft.days[0].date;
        // the store bumps the version between the tool's load and its save, as a save from the website would
        const update = mem.store.update.bind(mem.store);
        mem.store.update = async (u, t, v, input) => {
            mem.trips.get(t)!.version++;
            return update(u, t, v, input);
        };
        const r = await call("set_day", { trip_id: id, day, end: "17:00" });
        expect(r.isError).toBe(true);
        expect(r.text).toContain("changed elsewhere");
    });

    it("fits the budget: lists paid sights to leave out, then rebuilds without the chosen ones", async () => {
        const { call } = await connect(USER, mem.store);
        const id = await startTrip(call, { nights: 2, budget: 10 });
        await chooseAll(call, id, (await call("schedule_trip", { trip_id: id, ...list })).text);
        await call("finalize_trip", { trip_id: id });
        // the mocked check costs nothing: give the museum its ticket price, and make it optional
        const t = mem.trips.get(id)!;
        for (const d of t.evaluation.days) for (const s of d.stops) if (s.placeId === MFA.id) s.cost = 60;
        t.draft.state!.list.items = t.draft.state!.list.items.map((i) => (i.place_id === MFA.id ? { ...i, priority: "nice" as const } : i));
        const version = t.version;

        const options = await call("budget_options", { trip_id: id });
        expect(options.isError).toBe(false);
        expect(options.text).toContain("over by 50.00 USD");
        expect(options.text).toMatch(/mfa \| Museum of Fine Arts \| \S+ \| 60\.00 USD \| optional \| suggested/);
        expect(options.text).toContain("and fits the budget");
        expect(mem.trips.get(id)!.version).toBe(version);

        expect((await call("fit_budget", { trip_id: id, place_ids: ["nowhere"] })).isError).toBe(true);
        const fitted = await call("fit_budget", { trip_id: id });
        expect(fitted.isError).toBe(false);
        expect(fitted.text).toContain("left out Museum of Fine Arts to fit the budget");
        expect(fitted.text).toContain("dropped Museum of Fine Arts");
        expect(mem.trips.get(id)!.draft.state!.list.items.some((i) => i.place_id === MFA.id)).toBe(false);
        expect(mem.trips.get(id)!.version).toBe(version + 1);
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

    it("will not start a trip until the website's questions are answered, and lists the open ones", async () => {
        const { call } = await connect(USER, mem.store);
        const r = await call("start_trip", { destination: "Boston", budget: 500 });
        expect(r.isError).toBe(false);
        expect(r.text).toContain("not started yet");
        for (const field of ["start_date", "nights", "arrival_airport", "departure_airport", "hotel", "adults", "kids", "currency", "lodging_per_night", "get_around", "max_walk_min", "pace", "interests"]) expect(r.text).toContain(`- ${field}:`);
        // an unknown price is sent as null, and then estimated
        expect(r.text).toMatch(/lodging_per_night: .*null means not known yet: Voyagent estimates/);
        expect(r.text).not.toContain("- destination:");
        expect(r.text).not.toContain("- budget:");
        // choices and suggestions come along, for the agent to offer
        expect(r.text).toContain("transit + taxi");
        expect(r.text).toContain('suggested: "normal"');
        expect((await call("list_trips")).text).toContain("no saved trips");

        // answers open the questions that depend on them
        const more = await call("start_trip", { ...tripRequest, arrival_airport: "BOS", hotel: "", get_around: "car" });
        expect(more.text).toContain("not started yet: 4 questions");
        for (const field of ["arrival_time", "flights_cost", "hotel_help", "car_daily_rate"]) expect(more.text).toContain(`- ${field}:`);
        expect(more.text).not.toContain("- departure_time:");

        const done = await call("start_trip", { ...tripRequest, arrival_airport: "BOS", arrival_time: "09:30", hotel: "", hotel_help: false, get_around: "car", car_daily_rate: 55, flights_cost: 640 });
        expect(done.text).toContain("created trip");
        const trip = [...mem.trips.values()][0];
        expect(trip.intake).toMatchObject({ arrivalAirport: "BOS", arrivalTime: "09:30", departureTime: "", hotel: "", hotelHelp: false, getAround: "car", carDailyRate: 55, lodgingNight: null, flightsCost: 640 });
    });

    it("asks the user through elicitation when the client supports it", async () => {
        const forms: { message: string; requestedSchema: { properties: Record<string, unknown>; required?: string[] } }[] = [];
        const answers = [
            { start_date: "2027-01-15", nights: 2, arrival_airport: "BOS", hotel: "", adults: 2, kids: 1, currency: "usd", get_around: "mix", max_walk_min: 20, pace: "relaxed", interests: "art", hotel_help: true },
            { arrival_time: "10:15" },
        ];
        const server = createMcpServer(USER, () => mem.store);
        const [a, b] = InMemoryTransport.createLinkedPair();
        await server.connect(a);
        const client = new Client({ name: "test", version: "1" }, { capabilities: { elicitation: {} } });
        client.setRequestHandler(ElicitRequestSchema, async (req) => {
            forms.push(req.params as (typeof forms)[number]);
            return { action: "accept", content: answers[forms.length - 1] };
        });
        await client.connect(b);
        const r = (await client.callTool({ name: "start_trip", arguments: { destination: "Boston", budget: 400 } })) as { content: { text: string }[] };
        expect(r.content[0].text).toContain("created trip");
        // the first form asks what is missing; required only where a blank is no answer
        expect(Object.keys(forms[0].requestedSchema.properties)).toContain("pace");
        expect(Object.keys(forms[0].requestedSchema.properties)).not.toContain("destination");
        expect(forms[0].requestedSchema.required).toContain("start_date");
        expect(forms[0].requestedSchema.required).not.toContain("hotel");
        // flying in opened the landing time, asked in a second form
        expect(Object.keys(forms[1].requestedSchema.properties)).toEqual(["arrival_time"]);
        const trip = [...mem.trips.values()][0];
        expect(trip.intake).toMatchObject({ destination: "Boston", budget: 400, nights: 2, arrivalTime: "10:15", departureAirport: "", currency: "USD", hotelHelp: true, pace: "relaxed" });
    });

    it("falls back to the questions when the user declines the form", async () => {
        const server = createMcpServer(USER, () => mem.store);
        const [a, b] = InMemoryTransport.createLinkedPair();
        await server.connect(a);
        const client = new Client({ name: "test", version: "1" }, { capabilities: { elicitation: {} } });
        client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "decline" }));
        await client.connect(b);
        const r = (await client.callTool({ name: "start_trip", arguments: { destination: "Boston" } })) as { content: { text: string }[] };
        expect(r.content[0].text).toContain("not started yet");
        expect(mem.trips.size).toBe(0);
    });

    it("refuses to finalize before scheduling, and never shows another user's trips", async () => {
        const mine = await connect(USER, mem.store);
        const id = (await mine.call("start_trip", tripRequest)).text.match(/created trip (\S+)/)![1];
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
        const r = await call("start_trip", { ...tripRequest, start_date: "next friday" });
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
