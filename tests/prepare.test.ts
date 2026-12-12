import { describe, expect, it } from "vitest";
import { BASE_ANCHOR, checklist, isOpen, nextStep, phaseView, tripPhase, withTicks, type TripFacts } from "../lib/prepare";
import { bookings, packingList, planSights, weatherFor, whereIs, type PlanSight } from "../lib/beforeTrip";

const CLOSED = { code: "closed", day: "2027-01-16", message: "Isabella Stewart Gardner Museum is closed during 10:00-11:30 (hours: Tu-Su 11:00-17:00)" };
const NO_DINNER = { code: "no_dinner", day: "2027-01-17", message: 'no dinner stop; add a restaurant with meal "dinner" starting 18:00-20:30' };

// a three-day trip for two, Jan 15-17 2027, fully set up
const facts = (over: Partial<TripFacts> = {}): TripFacts => ({
    role: "owner",
    today: "2027-01-01",
    startDate: "2027-01-15",
    nights: 2,
    hotel: "Omni Parker House",
    flights: true,
    budget: 1000,
    currency: "USD",
    problems: [],
    travelers: 2,
    people: 2,
    members: 1,
    expenses: 0,
    spentToday: 0,
    payments: [],
    closing: { state: "none", toPay: 0, unconfirmed: 0, unassigned: 0 },
    // no destination or sights: the before-trip help adds only its packing list
    destination: "",
    timezone: "",
    lat: null,
    sights: [],
    interests: "",
    kids: 0,
    getAround: "transit",
    ...over,
});

describe("tripPhase", () => {
    it("is before, during (first to last day) and after", () => {
        expect(tripPhase("2027-01-14", "2027-01-15", 2)).toBe("before");
        expect(tripPhase("2027-01-15", "2027-01-15", 2)).toBe("during");
        expect(tripPhase("2027-01-17", "2027-01-15", 2)).toBe("during");
        expect(tripPhase("2027-01-18", "2027-01-15", 2)).toBe("after");
    });

    it("treats a trip with no dates as still being planned", () => {
        expect(tripPhase("2027-01-18", "", 2)).toBe("before");
    });
});

describe("checklist", () => {
    it("is all done for a trip that is set up", () => {
        const items = checklist(facts());
        expect(items.map((i) => i.id)).toEqual(["plan", "stay", "flights", "budget", "people", "packing"]);
        // the packing list is ticked off by the traveler, in their browser
        expect(items.filter((i) => !i.checks).every((i) => i.done)).toBe(true);
    });

    it("lists what is open, with where to do it", () => {
        const items = checklist(facts({ problems: [CLOSED, NO_DINNER], hotel: " ", flights: false, budget: 0, people: 1 }));
        expect(items.filter((i) => !i.done && !i.checks).map((i) => [i.id, i.tab])).toEqual([
            ["plan", "plan"],
            ["stay", "plan"],
            ["flights", "plan"],
            ["budget", "money"],
            ["people", "people"],
        ]);
        expect(items[0].title).toBe("Fix 2 problems in the plan");
    });

    it("sends an open stay to the Plan tab's Choose your base card, and counts it done once a hotel is chosen", () => {
        const open = checklist(facts({ hotel: "" })).find((i) => i.id === "stay")!;
        expect(open).toMatchObject({ done: false, tab: "plan", anchor: BASE_ANCHOR });
        // picking one of the suggested hotels writes its name into the request, which is what the store reads
        const chosen = checklist(facts({ hotel: "Near Hotel" })).find((i) => i.id === "stay")!;
        expect(chosen).toMatchObject({ done: true, detail: "Near Hotel" });
        expect(chosen.anchor).toBeUndefined();
    });

    it("asks for companions only when more than one travels", () => {
        expect(checklist(facts({ travelers: 1, people: 1 })).some((i) => i.id === "people")).toBe(false);
    });

    it("shows a member only what they can act on", () => {
        expect(checklist(facts({ role: "viewer", problems: [CLOSED], budget: 0 })).map((i) => i.id)).toEqual(["people", "packing"]);
    });
});

describe("plan problems", () => {
    it("names a single problem with its day and links to that day", () => {
        const item = checklist(facts({ problems: [CLOSED] }))[0];
        expect(item).toMatchObject({ title: "Fix a problem on day 2", tab: "plan", anchor: "day-2", done: false });
        expect(item.detail).toMatch(/^Isabella Stewart Gardner Museum is closed when you would be there \(10:00–11:30\); its hours are Tu-Su 11:00-17:00\./);
    });

    it("lists every problem in the traveler's words, never the agent's", () => {
        const item = checklist(facts({ problems: [CLOSED, NO_DINNER] }))[0];
        expect(item.title).toBe("Fix 2 problems in the plan");
        expect(item.lines).toEqual([
            "Day 2 (Sat, Jan 16): Isabella Stewart Gardner Museum is closed when you would be there (10:00–11:30); its hours are Tu-Su 11:00-17:00",
            "Day 3 (Sun, Jan 17): No dinner is planned",
        ]);
        expect(nextStep(facts({ problems: [CLOSED] }))).toEqual({ text: "Fix a problem on day 2", tab: "plan", anchor: "day-2" });
    });
});

describe("nextStep", () => {
    it("points at the first open item before the trip", () => {
        expect(nextStep(facts({ hotel: "", budget: 0 }))).toEqual({ text: "Choose where to stay", tab: "plan", anchor: BASE_ANCHOR });
        expect(nextStep(facts({ budget: 0 }))).toEqual({ text: "Set a budget", tab: "money" });
    });

    it("counts down once everything is settled", () => {
        expect(nextStep(facts())).toEqual({ text: "Ready to go: the trip starts in 14 days", tab: "prepare" });
        expect(nextStep(facts({ today: "2027-01-14" }))?.text).toBe("Ready to go: the trip starts tomorrow");
    });

    it("asks for today's spending during the trip", () => {
        expect(nextStep(facts({ today: "2027-01-16" }))).toEqual({ text: "Day 2 of 3: add what you spend today", tab: "money" });
        expect(nextStep(facts({ today: "2027-01-16", spentToday: 42.5 }))?.text).toBe("Day 2 of 3: 42.50 USD spent today");
    });

    it("settles up after the trip, then shows the recap", () => {
        const after = facts({ today: "2027-01-20", expenses: 4 });
        expect(nextStep({ ...after, payments: [{ from: "Sam", to: "Alex", amount: 40 }, { from: "Kim", to: "Alex", amount: 12 }] })).toEqual({
            text: "Settle up: Sam pays Alex 40.00 USD and 1 more payment",
            tab: "money",
        });
        expect(nextStep(after)).toEqual({ text: "See your trip recap", tab: "money" });
        expect(nextStep({ ...after, expenses: 0 })?.text).toBe("Add what you spent to see the recap");
    });
});

describe("phaseView", () => {
    it("is the checklist before the trip", () => {
        const v = phaseView(facts());
        expect([v.tab, v.heading]).toEqual(["Prepare", "Before you go"]);
        expect(v.items).toEqual(checklist(facts()));
    });

    it("is the day at hand during the trip, with only the problems still ahead", () => {
        const v = phaseView(facts({ today: "2027-01-17", problems: [CLOSED, NO_DINNER] }));
        expect([v.tab, v.heading]).toEqual(["Today", "During the trip"]);
        expect(v.items[0]).toMatchObject({ id: "today", title: "Day 3 of 3 on the Plan tab", anchor: "day-3" });
        expect(v.items[1]).toMatchObject({ id: "spent", done: false });
        // Jan 16's closed museum is behind; Jan 17's missing dinner is today
        expect(v.items.find((i) => i.id === "plan")).toMatchObject({ title: "Fix a problem on day 3" });
    });

    it("wraps up after the trip: expenses, the settle-up with each payment, the recap", () => {
        const v = phaseView(facts({ today: "2027-01-20", expenses: 3, payments: [{ from: "Sam", to: "Alex", amount: 40 }] }));
        expect([v.tab, v.heading]).toEqual(["Wrap up", "Wrapping up"]);
        expect(v.items.map((i) => [i.id, i.done])).toEqual([
            ["expenses", true],
            ["settle", false],
            ["recap", false],
        ]);
        expect(v.items[1].lines).toEqual(["Sam pays Alex 40.00 USD"]);
        expect(phaseView(facts({ today: "2027-01-20", expenses: 3 })).items[1]).toMatchObject({ title: "Nothing to settle up", done: true });
    });

    it("waits for each payment to be confirmed, then shows the trip as settled", () => {
        const after = (closing: TripFacts["closing"]) => facts({ today: "2027-01-20", expenses: 3, closing });
        const waiting = after({ state: "waiting", toPay: 0, unconfirmed: 2, unassigned: 0 });
        expect(phaseView(waiting).items[1]).toMatchObject({ title: "Settle up: 2 payments to confirm", done: false, anchor: "settle-up" });
        expect(nextStep(waiting)).toEqual({ text: "Settle up: 2 payments to confirm", tab: "money", anchor: "settle-up" });
        const settled = after({ state: "settled", toPay: 0, unconfirmed: 0, unassigned: 0 });
        expect(phaseView(settled).items[1]).toMatchObject({ title: "The trip is settled", done: true });
        expect(nextStep(settled)).toEqual({ text: "Settled: download the final split", tab: "money", anchor: "settle-up" });
        const noPayer = after({ state: "open", toPay: 0, unconfirmed: 0, unassigned: 1 });
        expect(phaseView(noPayer).items[1]).toMatchObject({ title: "Say who paid for 1 expense", done: false });
        expect(nextStep(noPayer)?.text).toBe("Say who paid for 1 expense");
    });
});

// the Boston sample's shape: Jan 15-20 2027, sights on several days
const sight = (name: string, day: string, kind = "tourism=museum", id = name.toLowerCase().replace(/\W+/g, "-")): PlanSight => ({ id, name, day, kind });
const BOSTON = (over: Partial<TripFacts> = {}) =>
    facts({
        destination: "Boston",
        timezone: "America/New_York",
        lat: 42.35,
        nights: 5,
        sights: [sight("Isabella Stewart Gardner Museum", "2027-01-16"), sight("Old North Church", "2027-01-17", "amenity=place_of_worship"), sight("Museum of Fine Arts", "2027-01-16")],
        interests: "museums, shopping, and highly rated food",
        ...over,
    });

describe("before-trip help", () => {
    it("adds booking, entry, good-to-know and packing after the setup items", () => {
        expect(checklist(BOSTON()).map((i) => i.id)).toEqual(["plan", "stay", "flights", "budget", "people", "book", "entry", "practical", "packing"]);
    });

    it("lists sights to book ahead with a book-by date counted back from their day", () => {
        const book = checklist(BOSTON()).find((i) => i.id === "book")!;
        expect(book).toMatchObject({ title: "Book tickets ahead: Isabella Stewart Gardner Museum", done: false, tab: "plan", anchor: "day-2" });
        expect(book.checks).toEqual([
            { id: "book:isabella-stewart-gardner-museum", text: "Isabella Stewart Gardner Museum (day 2, Sat, Jan 16): book by Sat, Jan 9. Timed-entry tickets; weekends sell out." },
        ]);
    });

    it("says to book now once the usual time has passed", () => {
        const book = checklist(BOSTON({ today: "2027-01-12" })).find((i) => i.id === "book")!;
        expect(book.detail).toMatch(/book now/);
        expect(book.checks![0].text).toMatch(/book now, ideally by Sat, Jan 9/);
    });

    it("orders bookings by deadline and matches names without accents", () => {
        const list = bookings([sight("Sagrada Família", "2027-05-10"), sight("Musée d'Orsay", "2027-05-04"), sight("Park Güell", "2027-05-12")], "2027-05-01");
        expect(list.map((b) => [b.sight.name, b.bookBy])).toEqual([
            ["Sagrada Família", "2027-04-19"],
            ["Musée d'Orsay", "2027-04-27"],
            ["Park Güell", "2027-05-05"],
        ]);
    });

    it("says so when nothing in the plan needs booking, and counts it as information", () => {
        const item = checklist(BOSTON({ sights: [sight("Museum of Fine Arts", "2027-01-16")] })).find((i) => i.id === "book")!;
        expect(item).toMatchObject({ title: "Nothing in the plan needs booking ahead", info: true });
        expect(isOpen(item)).toBe(false);
    });

    it("gives the country's entry rules and practical facts", () => {
        const items = checklist(BOSTON());
        const entry = items.find((i) => i.id === "entry")!;
        expect(entry.title).toBe("Entry to the United States");
        expect(entry.detail).toMatch(/ESTA/);
        expect(entry.checks!.map((c) => c.id)).toEqual(["entry:passport", "entry:US"]);
        const good = items.find((i) => i.id === "practical")!;
        expect(good).toMatchObject({ title: "Good to know in Boston", info: true });
        expect(good.lines).toEqual([
            "Money: US dollar (USD); cards and phone payments almost everywhere",
            "Plugs: types A and B, 120 V",
            "Tipping: 18–20% at sit-down restaurants, about $1–2 a drink at bars, 15–20% for taxis",
            "Emergency: 911",
            "Getting around: a CharlieCard, or tap a contactless card or phone on the T",
        ]);
    });

    it("finds the country from a city, a country's name or the plan's time zone", () => {
        expect(whereIs("Kyoto and Osaka", "").city?.name).toBe("Kyoto");
        expect(whereIs("a week in Japan", "").country?.code).toBe("JP");
        expect(whereIs("Chiang Mai", "Asia/Bangkok")).toMatchObject({ city: null, country: { code: "TH" } });
        expect(whereIs("Nowhere", "")).toEqual({ city: null, country: null });
        // "rome" inside a longer word is not Rome
        expect(whereIs("Jerome, Arizona", "America/Phoenix")).toMatchObject({ city: null, country: { code: "US" } });
    });

    it("shows neither entry nor good-to-know for a country not in the tables", () => {
        const ids = checklist(BOSTON({ destination: "Ulaanbaatar", timezone: "Asia/Ulaanbaatar", sights: [] })).map((i) => i.id);
        expect(ids).not.toContain("entry");
        expect(ids).not.toContain("practical");
        expect(ids).toContain("packing");
    });

    it("packs Boston in January for the cold, with the trip's length and its activities", () => {
        const pack = checklist(BOSTON()).find((i) => i.id === "packing")!;
        expect(pack.title).toBe("Pack for freezing weather");
        expect(pack.detail).toMatch(/^Boston in January is usually freezing: highs around 2°C \(36°F\), lows around -6°C \(21°F\)/);
        const ids = pack.checks!.map((c) => c.id);
        expect(ids).toEqual(expect.arrayContaining(["pack:passport", "pack:adapter", "pack:coat", "pack:hat-gloves", "pack:boots", "pack:cover-up", "pack:bag-space"]));
        expect(pack.checks!.find((c) => c.id === "pack:clothes")!.text).toBe("Clothes for 6 days");
        expect(pack.checks!.find((c) => c.id === "pack:cover-up")!.text).toMatch(/churches/);
        expect(ids).not.toContain("pack:sun");
    });

    it("packs for heat and rain in Bangkok's wet season, and for temples", () => {
        const where = whereIs("Bangkok", "");
        const weather = weatherFor(where.city, null, "2027-07-10")!;
        expect(weather).toMatchObject({ feel: "hot", wet: true, month: "July" });
        const ids = packingList({ weather, country: where.country, days: 10, sights: [sight("Wat Arun", "2027-07-11", "amenity=place_of_worship")], interests: "", kids: 1, getAround: "car" }).map((l) => l.id);
        expect(ids).toEqual(expect.arrayContaining(["light-clothes", "sun", "water", "rain", "cover-up", "slip-on", "kids", "license"]));
        expect(ids).not.toContain("coat");
    });

    it("guesses the season from the latitude when the city has no averages", () => {
        expect(weatherFor(null, 45, "2027-01-10")?.feel).toBe("cold");
        expect(weatherFor(null, 45, "2027-07-10")?.feel).toBe("warm");
        // the southern hemisphere's winter is in July
        expect(weatherFor(null, -45, "2027-07-10")?.feel).toBe("cold");
        expect(weatherFor(null, 5, "2027-01-10")?.feel).toBe("hot");
        expect(weatherFor(null, null, "2027-01-10")).toBeNull();
    });

    it("asks for laundry on a long trip", () => {
        const clothes = packingList({ weather: null, country: null, days: 12, sights: [], interests: "", kids: 0, getAround: "transit" }).find((l) => l.id === "clothes")!;
        expect(clothes.text).toMatch(/about a week, and a plan to do laundry/);
    });

    it("counts an item done once the traveler ticks every line, and keeps the next step on what the app can tell", () => {
        const items = checklist(BOSTON());
        const book = items.find((i) => i.id === "book")!;
        expect(withTicks(items, new Set()).find((i) => i.id === "book")!.done).toBe(false);
        expect(withTicks(items, new Set(book.checks!.map((c) => c.id))).find((i) => i.id === "book")!.done).toBe(true);
        expect(nextStep(BOSTON())?.text).toMatch(/^Ready to go/);
    });

    it("is shown to members too, and never during or after the trip", () => {
        expect(checklist(BOSTON({ role: "viewer" })).map((i) => i.id)).toEqual(["people", "book", "entry", "practical", "packing"]);
        expect(phaseView(BOSTON({ today: "2027-01-16" })).items.some((i) => i.checks)).toBe(false);
        expect(phaseView(BOSTON({ today: "2027-01-22" })).items.some((i) => i.checks)).toBe(false);
    });
});

describe("a trip of several cities", () => {
    const stays = (sf: string) => [
        { city: "Boston", startDate: "2027-01-15", hotel: "Omni Parker House" },
        { city: "Toronto", startDate: "2027-01-18", hotel: sf },
    ];

    it("asks for the hotel of each city without one, and links to the Plan tab's card", () => {
        const stay = checklist(facts({ stays: stays("") })).find((i) => i.id === "stay")!;
        expect(stay).toMatchObject({ title: "Choose where to stay in Toronto", done: false, anchor: BASE_ANCHOR });
        expect(stay.lines).toEqual(["Boston: Omni Parker House", "Toronto: not chosen yet"]);
    });

    it("is done once every city has one", () => {
        const stay = checklist(facts({ stays: stays("Fairmont Royal York") })).find((i) => i.id === "stay")!;
        expect(stay).toMatchObject({ title: "Where you stay", done: true });
        expect(stay.lines).toEqual(["Boston: Omni Parker House", "Toronto: Fairmont Royal York"]);
    });

    it("gives the entry rules and good-to-know of every country, and each city's weather", () => {
        const items = checklist(BOSTON({ stays: stays("Fairmont Royal York") }));
        expect(items.map((i) => i.id)).toEqual(["plan", "stay", "flights", "budget", "people", "book", "entry", "practical", "entry-CA", "practical-CA", "packing"]);
        expect(items.find((i) => i.id === "entry-CA")!.title).toBe("Entry to Canada");
        expect(items.find((i) => i.id === "packing")!.detail).toMatch(/Toronto in January/);
    });

    it("says a city's weather once when the trip comes back to it", () => {
        const back = [...stays("x"), { city: "Boston", startDate: "2027-01-20", hotel: "y" }];
        const detail = checklist(BOSTON({ stays: back })).find((i) => i.id === "packing")!.detail;
        expect(detail.match(/Boston in January/g)).toHaveLength(1);
        expect(detail).toMatch(/Toronto in January/);
    });

    it("adds no second entry for a city in the same country", () => {
        const items = checklist(BOSTON({ stays: [{ city: "Boston", startDate: "2027-01-15", hotel: "x" }, { city: "New York", startDate: "2027-01-18", hotel: "y" }] }));
        expect(items.filter((i) => i.id.startsWith("entry"))).toHaveLength(1);
    });
});

describe("planSights", () => {
    it("lists each sight once with its first day, leaving meals and restaurants out", () => {
        const registry = {
            a: { id: "a", name: "Sensō-ji", kind: "amenity=place_of_worship", lat: 0, lon: 0, source: "nominatim" as const },
            r: { id: "r", name: "Ichiran", kind: "amenity=restaurant", lat: 0, lon: 0, source: "nominatim" as const },
        };
        const days = [
            { date: "2027-01-01", stops: [{ place_id: "a", duration_min: 60, cost_per_person: 0, name_en: "Senso-ji Temple" }, { place_id: "r", duration_min: 60, cost_per_person: 10 }] },
            { date: "2027-01-02", stops: [{ place_id: "a", duration_min: 60, cost_per_person: 0 }, { place_id: "gone", duration_min: 60, cost_per_person: 0 }] },
        ];
        expect(planSights({ days }, registry)).toEqual([{ id: "a", name: "Senso-ji Temple", day: "2027-01-01", kind: "amenity=place_of_worship" }]);
        expect(planSights(null, null)).toEqual([]);
    });
});
