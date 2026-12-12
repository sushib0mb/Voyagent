import { describe, expect, it, vi } from "vitest";

// no network: walking times fall back to straight-line estimates
vi.mock("@/lib/routing", () => ({ walkMatrix: vi.fn(async () => null), osrmRoute: vi.fn(async () => null), transitRoute: vi.fn(async () => null), transitDurations: vi.fn(async (_one: unknown, many: unknown[]) => many.map(() => null)), nearbyStop: vi.fn(async () => null) }));

const { schedule, legKey, shortlistFromDraft } = await import("@/lib/scheduler");
const { transitDurations } = await import("@/lib/routing");
const { LUNCH_LATEST } = await import("@/lib/rules");
const { hhmmToMin } = await import("@/lib/time");
const { intake, registry, shortlist, CAFE, CONSTITUTION, DINER, HOTEL, MFA, GARDNER } = await import("./fixtures");

// start minute of a stop from the scheduler's report, e.g. "  10:25-13:25 Museum of Fine Arts"
const startIn = (report: string, name: string) => {
    const line = report.split("\n").find((l) => l.includes(name) && /^\s+\d\d:\d\d-/.test(l));
    return line ? hhmmToMin(line.trim().slice(0, 5)) : null;
};

describe("schedule", () => {
    it("never changes the caller's shortlist", async () => {
        const list = shortlist();
        list.items[0].day = "2030-01-01";
        const before = JSON.stringify(list);
        const result = await schedule(intake(), list, registry());
        expect(JSON.stringify(list)).toBe(before);
        expect(result.problems.some((p) => p.includes("outside the trip"))).toBe(true);
    });

    it("marks only a booked start as fixed; meals and waits are not-before holds", async () => {
        const list = shortlist();
        const uss = list.items.find((i) => i.place_id === CONSTITUTION.id)!;
        uss.start_after = "14:00";
        const { draft } = await schedule(intake(), list, registry());
        const stops = draft.days.flatMap((d) => d.stops);
        expect(stops.find((s) => s.place_id === CONSTITUTION.id)?.start_kind).toBe("fixed");
        for (const s of stops.filter((s) => s.meal && s.start_after)) expect(s.start_kind).toBe("not_before");
        // a pinned start carries over when the plan is turned back into a shortlist
        expect(shortlistFromDraft(draft).items.find((i) => i.place_id === CONSTITUTION.id)?.start_after).toBe("14:00");
    });

    it("keeps lunch inside lunchtime by ordering the day around it", async () => {
        const list = shortlist({
            items: [
                { place_id: MFA.id, priority: "must", duration_min: 240, cost_per_person: 0 },
                { place_id: GARDNER.id, priority: "must", duration_min: 105, cost_per_person: 0 },
            ],
        });
        const result = await schedule(intake({ nights: 0, pace: "packed" }), list, registry());
        const lunch = result.report.split("\n").find((l) => l.includes("(lunch)"));
        expect(lunch).toBeDefined();
        expect(hhmmToMin(lunch!.trim().slice(0, 5))).toBeLessThanOrEqual(LUNCH_LATEST);
    });

    it("checks a restaurant chosen earlier again and drops it when the slot no longer fits", async () => {
        // the dinner place does not open until 17:00, so it cannot serve lunch
        const meals = [{ kind: "lunch" as const, place_id: DINER.id, cost_per_person: 40, date: "2027-01-15", after: "", before: "" }];
        const result = await schedule(intake(), shortlist(), registry(), { meals });
        expect(result.problems.some((p) => p.includes("2027-01-15 lunch") && p.includes("choose again"))).toBe(true);
        const day1 = result.draft.days[0].stops;
        expect(day1.some((s) => s.meal === "lunch" && s.place_id === DINER.id)).toBe(false);
    });

    it("moves a chosen restaurant with the sight it was chosen next to when that sight changes day", async () => {
        const items = [
            { place_id: MFA.id, priority: "must" as const, duration_min: 120, cost_per_person: 0 },
            { place_id: CONSTITUTION.id, priority: "must" as const, duration_min: 90, cost_per_person: 0 },
        ];
        const first = await schedule(intake(), shortlist({ items }), registry());
        const mfaDay = first.draft.days.findIndex((d) => d.stops.some((s) => s.place_id === MFA.id));
        const slot = first.slots.find((s) => s.kind === "lunch" && (s.from.id === MFA.id || s.to.id === MFA.id));
        expect(slot).toBeDefined();
        const pick = { kind: "lunch" as const, place_id: CAFE.id, cost_per_person: 20, date: slot!.date, after: slot!.from.id, before: slot!.to.id };
        // the traveler moves the museum to the other day
        const other = first.draft.days[1 - mfaDay].date;
        const moved = shortlist({ items: items.map((i) => (i.place_id === MFA.id ? { ...i, day: other } : i)) });
        const again = await schedule(intake(), moved, registry(), { previous: first.draft, meals: [pick] });
        const day = again.draft.days.find((d) => d.date === other)!;
        expect(day.stops.some((s) => s.place_id === MFA.id)).toBe(true);
        expect(day.stops.some((s) => s.meal === "lunch" && s.place_id === CAFE.id)).toBe(true);
        expect(again.meals[0]?.date).toBe(other);
    });

    it("flags a shortlist too short for the trip and reports the free time it leaves", async () => {
        const list = shortlist({ items: [{ place_id: MFA.id, priority: "must", duration_min: 60, cost_per_person: 0 }] });
        const result = await schedule(intake({ nights: 0 }), list, registry());
        expect(result.pool.short).toBe(true);
        expect(result.gaps.length).toBeGreaterThan(0);
        expect(result.problems[0]).toContain("the shortlist has about");
    });

    it("fills an idle day with a spare that an overfull day had no room for", async () => {
        // the long museum visit pinned to day 1 leaves no room for the gardner next door, while day 2 sits idle
        const list = shortlist({
            items: [
                { place_id: MFA.id, priority: "must", duration_min: 420, cost_per_person: 0, day: "2027-01-15" },
                { place_id: GARDNER.id, priority: "nice", duration_min: 90, cost_per_person: 0 },
                { place_id: CONSTITUTION.id, priority: "must", duration_min: 90, cost_per_person: 0, day: "2027-01-16" },
            ],
        });
        const { draft, dropped } = await schedule(intake(), list, registry());
        expect(dropped.some((d) => d.place_id === GARDNER.id)).toBe(false);
        expect(draft.days[1].stops.some((s) => s.place_id === GARDNER.id)).toBe(true);
    });

    it("shortens a visit that would run into closing time instead of keeping it", async () => {
        // open 10:00-17:00: a 7 hour visit leaves no cushion before closing, the only day cannot hold it as planned
        const list = shortlist({ items: [{ place_id: MFA.id, priority: "must", duration_min: 420, cost_per_person: 0 }] });
        const { draft, problems } = await schedule(intake({ nights: 0 }), list, registry());
        const mfa = draft.days[0].stops.find((s) => s.place_id === MFA.id);
        expect(mfa).toBeDefined();
        expect(mfa!.duration_min).toBeLessThan(420);
        expect(problems.some((p) => p.includes("closed or too short open"))).toBe(false);
    });

    it("measures transit between areas before arranging, instead of trusting the formula", async () => {
        const list = shortlist({
            items: [
                { place_id: MFA.id, priority: "must", duration_min: 60, cost_per_person: 0 },
                { place_id: CONSTITUTION.id, priority: "must", duration_min: 60, cost_per_person: 0 },
            ],
        });
        const plain = await schedule(intake({ nights: 0 }), list, registry());
        // every measured ride takes two hours door to door
        vi.mocked(transitDurations).mockImplementation(async (_one, many) => many.map(() => 120));
        const slow = await schedule(intake({ nights: 0 }), list, registry());
        vi.mocked(transitDurations).mockImplementation(async (_one, many) => many.map(() => null));
        const later = (r: typeof plain) => Math.max(startIn(r.report, MFA.name) ?? 0, startIn(r.report, CONSTITUTION.name) ?? 0);
        expect(later(slow)).toBeGreaterThan(later(plain) + 30);
    });

    it("plans with real travel times when they are fed back", async () => {
        const list = shortlist({ items: [{ place_id: MFA.id, priority: "must", duration_min: 60, cost_per_person: 0 }] });
        const plain = await schedule(intake({ nights: 0 }), list, registry());
        const slow = await schedule(intake({ nights: 0 }), list, registry(), {
            feedback: { legs: new Map([[legKey(HOTEL.id, MFA.id), { minutes: 150, walk: false }]]), transitFactor: 1 },
        });
        const a = startIn(plain.report, MFA.name);
        const b = startIn(slow.report, MFA.name);
        expect(a).not.toBeNull();
        expect(b!).toBeGreaterThan(a!);
    });
});
