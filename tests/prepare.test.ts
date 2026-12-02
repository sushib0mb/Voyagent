import { describe, expect, it } from "vitest";
import { BASE_ANCHOR, checklist, nextStep, phaseView, tripPhase, type TripFacts } from "../lib/prepare";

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
        expect(items.map((i) => i.id)).toEqual(["plan", "stay", "flights", "budget", "people"]);
        expect(items.every((i) => i.done)).toBe(true);
    });

    it("lists what is open, with where to do it", () => {
        const items = checklist(facts({ problems: [CLOSED, NO_DINNER], hotel: " ", flights: false, budget: 0, people: 1 }));
        expect(items.filter((i) => !i.done).map((i) => [i.id, i.tab])).toEqual([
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
        expect(checklist(facts({ role: "viewer", problems: [CLOSED], budget: 0 })).map((i) => i.id)).toEqual(["people"]);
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
        expect(v.items[0]).toMatchObject({ id: "today", title: "Day 3 of 3", anchor: "day-3" });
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
        expect(phaseView(facts({ today: "2027-01-20", expenses: 3 })).items[1]).toMatchObject({ title: "Everyone is settled up", done: true });
    });
});
