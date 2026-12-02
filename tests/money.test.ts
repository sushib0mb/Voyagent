import { describe, expect, it } from "vitest";
import { fitBudget, leaveOut, outsideBudget, plannedTotal, recap, spending, tripToday, withBudget, type Expense } from "../lib/money";
import type { Draft, Evaluation, Leg, TimedStop, TripState } from "../lib/types";
import { costs, intake, registry } from "./fixtures";

// a three-day Boston trip for two (budget 1000 USD), Jan 15-17 2027, with paid sights, meals and rides
const stop = (placeId: string, cost: number, meal?: "lunch" | "dinner"): TimedStop => ({ index: 0, placeId, name: placeId, arriveMin: 600, startMin: 600, endMin: 660, cost, hours: "open", meal });
const leg = (cost: number) => ({ cost }) as Leg;

const evaluation = (): Evaluation => ({
    days: [
        { date: "2027-01-15", stops: [stop("mfa", 60), stop("cafe", 40, "lunch")], legs: [leg(5)] },
        { date: "2027-01-16", stops: [stop("gardner", 40), stop("uss", 0), stop("diner", 80, "dinner")], legs: [leg(5), leg(5)] },
        { date: "2027-01-17", stops: [stop("oldstate", 30), stop("library", 0)], legs: [leg(5)] },
    ],
    issues: [],
    totals: { activities: 250, transport: 20, car: 0, total: 270, budget: 1000 },
    timezone: "America/New_York",
    transitCalls: 0,
});

const state = (): TripState => ({
    list: {
        hotel_place_id: "hotel",
        local_costs: costs,
        items: [
            { place_id: "mfa", priority: "must", duration_min: 120, cost_per_person: 30 },
            { place_id: "gardner", priority: "nice", duration_min: 90, cost_per_person: 20 },
            { place_id: "oldstate", priority: "nice", duration_min: 60, cost_per_person: 15 },
            { place_id: "uss", priority: "nice", duration_min: 60, cost_per_person: 0 },
            { place_id: "library", priority: "nice", duration_min: 60, cost_per_person: 0 },
            // a spare paid sight nobody scheduled: a re-plan for money must not bring it back
            { place_id: "spare", priority: "nice", duration_min: 60, cost_per_person: 50 },
            { place_id: "cafe", priority: "nice", duration_min: 60, cost_per_person: 20, meal: "lunch" },
        ],
        summary: "",
    },
    meals: [],
});

const draft = (withState = true): Draft => ({
    hotel_place_id: "hotel",
    local_costs: costs,
    days: evaluation().days.map((d) => ({ date: d.date, stops: d.stops.map((s) => ({ place_id: s.placeId, duration_min: 60, cost_per_person: s.cost / 2, meal: s.meal })) })),
    summary: "",
    ...(withState ? { state: state() } : {}),
});

let n = 0;
const spent = (amount: number, over: Partial<Expense> = {}): Expense => ({
    id: `e${++n}`,
    tripId: "t",
    amount,
    currency: "USD",
    category: "other",
    note: null,
    day: null,
    placeId: null,
    spentAt: "2027-01-15T12:00:00Z",
    split: 1,
    paidBy: null,
    sharedWith: null,
    receiptUrl: null,
    ...over,
});

// noon in Boston on a date
const at = (date: string) => new Date(`${date}T17:00:00Z`);

describe("spending", () => {
    it("splits the plan into categories and days, leaving meals out", () => {
        const m = spending(intake(), evaluation(), [], at("2027-01-10"));
        expect(m.phase).toBe("before");
        expect(m.planned.activity).toBe(130);
        expect(m.planned.transport).toBe(20);
        // meals are never planned: food has a row of its own, always 0 in the plan
        expect(m.planned.food).toBe(0);
        expect(m.days.map((d) => d.planned)).toEqual([65, 50, 35]);
        expect(m.plannedTotal).toBe(150);
        expect(m.projected).toBe(150);
        expect(m.over).toBe(0);
    });

    it("projects what is spent plus the rest of the plan during the trip", () => {
        const list = [spent(300, { day: "2027-01-15" }), spent(30, { day: "2027-01-16" })];
        const m = spending(intake(), evaluation(), list, at("2027-01-16"));
        expect(m.phase).toBe("during");
        expect(m.today).toBe("2027-01-16");
        expect(m.days.map((d) => d.spent)).toEqual([300, 30, 0]);
        // spent 330, today's plan 50 of which 30 is paid, then 35 tomorrow
        expect(m.projected).toBe(330 + 20 + 35);
    });

    it("keeps lodging and other currencies out of the budget", () => {
        const list = [spent(500, { category: "lodging", day: "2027-01-15" }), spent(90, { currency: "EUR" }), spent(20)];
        const m = spending(intake(), evaluation(), list, at("2027-01-20"));
        expect(m.phase).toBe("after");
        expect(m.spentBudget).toBe(20);
        expect(m.spent.lodging).toBe(500);
        expect(m.otherCurrency).toHaveLength(1);
        expect(m.undated).toBe(20);
        expect(m.projected).toBe(20);
    });

    it("shows food but keeps it out of the budget, the day's total held to the plan and the recap's overruns", () => {
        const list = [spent(45, { category: "food", day: "2027-01-15" }), spent(20, { day: "2027-01-15" })];
        const m = spending(intake(), evaluation(), list, at("2027-01-20"));
        expect(m.spent.food).toBe(45);
        expect(m.spentBudget).toBe(20);
        expect(m.days.find((d) => d.date === "2027-01-15")!.spent).toBe(20);
        expect(m.planned.food).toBe(0);
        const r = recap(m, list);
        expect(r.food).toBe(45);
        expect(r.overPlan.map((o) => o.category)).not.toContain("food");
        expect(outsideBudget("food")).toBe(true);
        expect(outsideBudget("lodging")).toBe(true);
        expect(outsideBudget("other")).toBe(false);
    });

    it("gives one person's share of split expenses", () => {
        const list = [spent(90, { split: 3 }), spent(40, { split: 2, category: "lodging" }), spent(5)];
        expect(spending(intake(), evaluation(), list, at("2027-01-20")).share).toBe(30 + 20 + 5);
    });

    it("keeps a food expense as food, never other, and out of the budget", () => {
        const m = spending(intake(), evaluation(), [spent(12, { category: "food" })], at("2027-01-20"));
        expect(m.spent.food).toBe(12);
        expect(m.spent.other).toBe(0);
        expect(m.spentBudget).toBe(0);
        expect(m.share).toBe(12);
    });

    it("reads today in the trip's time zone", () => {
        // 03:00 UTC on the 16th is still the 15th in Boston
        expect(tripToday("America/New_York", new Date("2027-01-16T03:00:00Z"))).toBe("2027-01-15");
        expect(tripToday("Asia/Tokyo", new Date("2027-01-16T03:00:00Z"))).toBe("2027-01-16");
    });
});

describe("plannedTotal", () => {
    it("adds up sights, rides and the car, never meals, whatever the saved totals say", () => {
        // the saved totals (270) still include the meals of a trip checked before they were left out
        expect(plannedTotal(intake(), evaluation())).toBe(150);
        expect(plannedTotal(intake({ getAround: "car", carDailyRate: 50 }), evaluation())).toBe(300);
    });
});

describe("withBudget", () => {
    it("changes the budget and its over-budget note without planning again", () => {
        const e = evaluation();
        const plan = { intake: intake(), evaluation: { ...e, issues: [{ level: "error" as const, code: "over_budget" as const, message: "old" }] } };
        const raised = withBudget(plan, 2000);
        expect(raised.intake.budget).toBe(2000);
        expect(raised.evaluation.totals.budget).toBe(2000);
        expect(raised.evaluation.issues).toEqual([]);
        const lowered = withBudget(plan, 100);
        expect(lowered.evaluation.issues.map((i) => i.code)).toEqual(["over_budget"]);
        expect(lowered.evaluation.issues[0].message).toContain("100 USD budget");
        expect(lowered.evaluation.days).toBe(e.days);
    });
});

describe("fitBudget", () => {
    it("does nothing within the budget or after the trip", () => {
        const e = evaluation();
        expect(fitBudget(draft(), e, registry(), spending(intake(), e, [], at("2027-01-15")))).toBeNull();
        const over = spending(intake({ budget: 100 }), e, [spent(900)], at("2027-01-20"));
        expect(fitBudget(draft(), e, registry(), over)).toBeNull();
    });

    it("suggests the costliest optional sights still ahead, offers must-sees, never restaurants or past days", () => {
        // on the 15th, 280 already spent (more than the day's plan) against a 255 budget: 280 + 50 + 35 = 365, 110 over
        const i = intake({ budget: 255 });
        const e = evaluation();
        const m = spending(i, e, [spent(280, { day: "2027-01-15" })], at("2027-01-15"));
        expect(m.over).toBe(110);
        const fit = fitBudget(draft(), e, registry(), m)!;
        expect(fit.from).toBe("2027-01-16");
        // gardner (40) and oldstate (30) are all the optional ones: the diner is a restaurant, uss and the library
        // are free, and mfa was on a day already lived
        expect(fit.options.map((o) => [o.placeId, o.must])).toEqual([
            ["gardner", false],
            ["oldstate", false],
        ]);
        expect(fit.suggested).toEqual(["gardner", "oldstate"]);
        expect(fit.saves).toBe(70);
        expect(fit.short).toBe(40);
    });

    it("stops suggesting once the projection is under, and offers must-sees unticked", () => {
        const i = intake({ budget: 120 });
        const e = evaluation();
        const m = spending(i, e, [], at("2027-01-10"));
        expect(m.over).toBe(30);
        const fit = fitBudget(draft(), e, registry(), m)!;
        expect(fit.from).toBe("2027-01-15");
        expect(fit.options.map((o) => [o.placeId, o.must])).toEqual([
            ["gardner", false],
            ["oldstate", false],
            ["mfa", true],
        ]);
        expect(fit.suggested).toEqual(["gardner"]);
        expect(fit.short).toBe(0);
    });

    it("treats every paid sight as optional in a plan without a state", () => {
        const i = intake({ budget: 120 });
        const e = evaluation();
        const fit = fitBudget(draft(false), e, registry(), spending(i, e, [], at("2027-01-10")))!;
        expect(fit.suggested).toEqual(["mfa"]);
    });
});

describe("leaveOut", () => {
    it("removes the places from the state, keeps past days in place and drops paid spares", () => {
        const out = leaveOut(draft(), evaluation(), "2027-01-16", ["gardner", "oldstate"]);
        if (!("state" in out)) throw new Error("expected a state");
        const items = out.state.list.items;
        const kept = items.map((x) => x.place_id);
        expect(kept).not.toContain("gardner");
        expect(kept).not.toContain("oldstate");
        expect(kept).not.toContain("spare");
        expect(kept).toEqual(expect.arrayContaining(["mfa", "uss", "library", "cafe"]));
        // the place on a day already lived is pinned there, so the rebuild keeps it
        expect(items.find((x) => x.place_id === "mfa")!.day).toBe("2027-01-15");
        expect(items.find((x) => x.place_id === "uss")!.day).toBeUndefined();
    });

    it("edits the days of a plan that has no state", () => {
        const out = leaveOut(draft(false), evaluation(), "2027-01-15", ["mfa"]);
        if (!("draft" in out)) throw new Error("expected a draft");
        expect(out.draft.days[0].stops.map((s) => s.place_id)).toEqual(["cafe"]);
    });
});

describe("recap", () => {
    it("sums up the trip against the budget and the plan", () => {
        const list = [
            spent(150, { day: "2027-01-15", note: "boat tour", receiptUrl: "https://x/r.jpg" }),
            spent(60, { day: "2027-01-16", category: "activity" }),
            spent(30, { day: "2027-01-16", category: "transport" }),
            spent(400, { category: "lodging" }),
        ];
        const m = spending(intake(), evaluation(), list, at("2027-01-20"));
        const r = recap(m, list);
        expect(r.spentBudget).toBe(240);
        expect(r.vsBudget).toBe(-760);
        expect(r.vsPlan).toBe(90);
        expect(r.perDay).toBe(80);
        expect(r.topDay!.date).toBe("2027-01-15");
        expect(r.biggest[0].amount).toBe(400);
        expect(r.overPlan.map((o) => o.category)).toEqual(["other", "transport"]);
        expect(r.lodging).toBe(400);
        expect(r.receipts).toBe(1);
        expect(r.count).toBe(4);
    });
});
