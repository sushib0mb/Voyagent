import { describe, expect, it, vi } from "vitest";
import type { Leg, TimedDay, TimedStop, TripState } from "@/lib/types";

// no network: travel falls back to straight-line estimates
vi.mock("@/lib/routing", () => ({ walkMatrix: vi.fn(async () => null), osrmRoute: vi.fn(async () => null), transitRoute: vi.fn(async () => null), transitDurations: vi.fn(async (_one: unknown, many: unknown[]) => many.map(() => null)), nearbyStop: vi.fn(async () => null) }));

const { changeText, dayWindow, keepDays, applyChoices, planCuts, fromNow, lateTrainLeg, laterStops, legPosition, liveView, momentAt, replanState, rideText, simMinute, timeChanges, travelerPosition } = await import("@/lib/live");
const { schedule } = await import("@/lib/scheduler");
const { evaluatePlan } = await import("@/lib/checker");
const { hhmmToMin } = await import("@/lib/time");
const { draft, intake, registry, shortlist, place, CAFE, CONSTITUTION, GARDNER, HOTEL, LIBRARY, MFA, OLD_STATE } = await import("./fixtures");

const leg = (fromId: string, toId: string, departMin: number, arriveMin: number, over: Partial<Leg> = {}): Leg => ({
    fromId,
    toId,
    mode: "walk",
    departMin,
    arriveMin,
    minutes: arriveMin - departMin,
    km: 1,
    cost: 0,
    costSource: "none",
    timeSource: "estimate",
    lines: [],
    geometry: [
        [0, 0],
        [0, 10],
    ],
    ...over,
});
const stop = (index: number, placeId: string, arriveMin: number, startMin: number, endMin: number): TimedStop => ({ index, placeId, name: placeId, arriveMin, startMin, endMin, cost: 0, hours: "open" });

// hotel -> mfa 10:00-12:00 -> library 13:00-14:00 -> hotel
const day: TimedDay = {
    date: "2027-01-15",
    stops: [stop(0, MFA.id, 600, 600, 720), stop(1, LIBRARY.id, 750, 780, 840)],
    legs: [leg(HOTEL.id, MFA.id, 570, 600), leg(MFA.id, LIBRARY.id, 730, 750), leg(LIBRARY.id, HOTEL.id, 840, 850)],
};

describe("what is happening now", () => {
    it("before the day: leave the hotel by the first leg's departure", () => {
        const v = liveView(day, 500);
        expect(v.status).toBe("before");
        expect(v.next).toMatchObject({ stop: 0, leg: { departMin: 570 } });
        expect(v.where).toBe(HOTEL.id);
        expect(v.done).toBe(0);
    });

    it("riding: how far along, heading for the stop", () => {
        const v = liveView(day, 585);
        expect(v).toMatchObject({ status: "riding", stop: 0, step: 0 });
        expect(v.progress).toBeCloseTo(0.5);
    });

    it("visiting, with the next stop and when to leave for it", () => {
        const v = liveView(day, 650);
        expect(v).toMatchObject({ status: "visiting", stop: 0, done: 0, where: MFA.id });
        expect(v.next).toMatchObject({ stop: 1, leg: { departMin: 730 } });
        expect(laterStops(day, v)).toEqual([]);
        expect(laterStops(day, liveView(day, 500))).toEqual([1]);
    });

    it("between stops, not yet left: leaving, one stop done", () => {
        const v = liveView(day, 725);
        expect(v).toMatchObject({ status: "leaving", done: 1, where: MFA.id, next: { stop: 1 } });
    });

    it("a wait at a stop before its start counts as being there", () => {
        expect(liveView(day, 760)).toMatchObject({ status: "visiting", stop: 1 });
    });

    it("the last leg home has no stop, and after it the day is over", () => {
        expect(liveView(day, 845)).toMatchObject({ status: "riding", stop: null });
        expect(liveView(day, 900)).toMatchObject({ status: "over", done: 2, next: null });
    });

    it("reads the trip's local date and minute in its time zone", () => {
        expect(momentAt(new Date("2027-01-15T15:30:00Z"), "America/New_York")).toEqual({ date: "2027-01-15", minute: 10 * 60 + 30 });
        expect(momentAt(new Date("2027-01-15T03:00:00Z"), "America/New_York")).toEqual({ date: "2027-01-14", minute: 22 * 60 });
    });
});

describe("the map marker", () => {
    it("moves evenly along a leg without segments", () => {
        const [lat, lon] = legPosition(day.legs[0], 585);
        expect(lat).toBeCloseTo(0);
        expect(lon).toBeCloseTo(5, 1);
        expect(legPosition(day.legs[0], 500)).toEqual([0, 0]);
        expect(legPosition(day.legs[0], 700)).toEqual([0, 10]);
    });

    it("follows each ride's own times and waits at the transfer", () => {
        const seg = (departMin: number, arriveMin: number, from: [number, number], to: [number, number]) => ({ mode: "SUBWAY", line: "Green", from: "a", to: "b", fromPos: from, toPos: to, departMin, arriveMin, stops: 3, geometry: [from, to] });
        const l = leg("a", "b", 600, 640, { mode: "transit", segments: [seg(600, 610, [0, 0], [0, 2]), seg(620, 640, [0, 2], [0, 6])] });
        expect(legPosition(l, 605)[1]).toBeCloseTo(1, 1);
        expect(legPosition(l, 615)).toEqual([0, 2]);
        expect(legPosition(l, 630)[1]).toBeCloseTo(4, 1);
        expect(rideText(l)).toBe("Green, then Green");
    });

    it("sits at the stop while visiting it", () => {
        expect(travelerPosition(day, registry(), 650)).toEqual([MFA.lat, MFA.lon]);
        expect(travelerPosition(day, registry(), 500)).toEqual([HOTEL.lat, HOTEL.lon]);
    });
});

describe("re-planning from now", () => {
    it("starts from the ride's end when on a ride, late", () => {
        expect(fromNow(day, 585, 20)).toEqual({ from: MFA.id, start: 620 });
    });

    it("leaves the stop being visited late", () => {
        expect(fromNow(day, 700, 30)).toEqual({ from: MFA.id, start: 750 });
    });

    it("between stops, leaves from the last one", () => {
        expect(fromNow(day, 723, 0)).toEqual({ from: MFA.id, start: 725 });
    });

    it("keeps the stops already made, drops visited sights and freezes earlier days", () => {
        const list = shortlist();
        const state: TripState = { list, meals: [] };
        const d = draft([
            { date: "2027-01-15", stops: [{ place_id: OLD_STATE.id, duration_min: 60, cost_per_person: 0 }] },
            {
                date: "2027-01-16",
                stops: [
                    { place_id: MFA.id, duration_min: 120, cost_per_person: 30 },
                    { place_id: LIBRARY.id, duration_min: 60, cost_per_person: 0 },
                ],
            },
        ]);
        const today = { ...day, date: "2027-01-16" };
        const { state: next } = replanState(state, d, today, 700, 30);
        const ids = next.list.items.filter((i) => !i.meal).map((i) => i.place_id);
        expect(ids).not.toContain(OLD_STATE.id);
        expect(ids).not.toContain(MFA.id);
        expect(ids).toContain(LIBRARY.id);
        expect(next.list.items.every((i) => i.not_days?.includes("2027-01-15"))).toBe(true);
        const [past, now] = next.list.days!;
        expect(past).toMatchObject({ date: "2027-01-15", done: [{ place_id: OLD_STATE.id }] });
        expect(past.from).toBeUndefined();
        // the visit under way lasts until the traveler leaves it
        expect(now).toMatchObject({ date: "2027-01-16", from: MFA.id, start: "12:30", done: [{ place_id: MFA.id, start_after: "10:00", start_kind: "not_before", duration_min: 150 }] });
        // the caller's state is untouched
        expect(state.list.days).toBeUndefined();
    });

    it("holds later days' sights to their days for the rebuild, then takes the hold off", () => {
        const state: TripState = { list: shortlist(), meals: [] };
        const d = draft([
            { date: "2027-01-15", stops: [{ place_id: MFA.id, duration_min: 120, cost_per_person: 30 }] },
            { date: "2027-01-16", stops: [{ place_id: LIBRARY.id, duration_min: 60, cost_per_person: 0 }] },
        ]);
        const { state: next } = replanState(state, d, day, 650, 0);
        expect(next.list.items.find((i) => i.place_id === LIBRARY.id)?.day).toBe("2027-01-16");
        expect(keepDays(next, state).list.items.find((i) => i.place_id === LIBRARY.id)?.day).toBeUndefined();
    });

    it("the scheduler keeps the morning, arranges the rest from there and leaves the past day alone", async () => {
        const it2 = intake({ nights: 1 });
        const reg = registry();
        const first = await schedule(it2, shortlist(), reg);
        const ev = await evaluatePlan(it2, first.draft, reg, {});
        const today = ev.days[0];
        // an hour into the first visit, 45 minutes late
        const minute = today.stops[0].startMin + 60;
        const { state, from } = replanState({ list: shortlist(), meals: first.meals }, first.draft, today, minute, 45);
        const again = await schedule(it2, state.list, reg, { previous: first.draft, meals: state.meals });
        const day1 = again.draft.days[0];
        expect(day1.stops[0].place_id).toBe(today.stops[0].placeId);
        const evAgain = await evaluatePlan(it2, again.draft, reg, { days: state.list.days });
        const rest = evAgain.days[0].stops.slice(1);
        for (const s of rest) expect(s.arriveMin).toBeGreaterThanOrEqual(from.start);
        // the first visit is not planned again anywhere
        const firstId = today.stops[0].placeId;
        expect(again.draft.days.flatMap((d) => d.stops).filter((s) => s.place_id === firstId && !s.meal)).toHaveLength(1);
        expect(evAgain.days[0].stops[0].startMin).toBe(today.stops[0].startMin);
    });

    it("a day that is over takes nothing new", async () => {
        const it2 = intake({ nights: 1 });
        const reg = registry();
        const first = await schedule(it2, shortlist(), reg);
        const ev = await evaluatePlan(it2, first.draft, reg, {});
        const today = ev.days[1];
        const { state } = replanState({ list: shortlist(), meals: first.meals }, first.draft, today, today.stops[0].startMin - 30, 60);
        const again = await schedule(it2, state.list, reg, { previous: first.draft, meals: state.meals });
        expect(again.draft.days[0].stops.map((s) => s.place_id)).toEqual(first.draft.days[0].stops.map((s) => s.place_id));
        expect(hhmmToMin(state.list.days![1].start!)).toBeGreaterThan(today.stops[0].startMin - 30);
    });

    it("lists every sight from today on that moved or left the trip, never meals, earlier days or sights that stayed", () => {
        const before = draft([
            { date: "2027-01-14", stops: [{ place_id: CONSTITUTION.id, duration_min: 60, cost_per_person: 0 }] },
            {
                date: "2027-01-15",
                stops: [
                    { place_id: MFA.id, duration_min: 120, cost_per_person: 0 },
                    { place_id: CAFE.id, duration_min: 60, cost_per_person: 0, meal: "lunch" },
                    { place_id: LIBRARY.id, duration_min: 60, cost_per_person: 0 },
                    { place_id: OLD_STATE.id, duration_min: 60, cost_per_person: 0 },
                ],
            },
            // a later day that loses its own sight to make room for one pushed off today
            { date: "2027-01-16", stops: [{ place_id: GARDNER.id, duration_min: 60, cost_per_person: 0 }] },
        ]);
        const after = draft([
            { date: "2027-01-14", stops: [{ place_id: CONSTITUTION.id, duration_min: 60, cost_per_person: 0 }] },
            { date: "2027-01-15", stops: [{ place_id: MFA.id, duration_min: 120, cost_per_person: 0 }] },
            { date: "2027-01-16", stops: [{ place_id: LIBRARY.id, duration_min: 60, cost_per_person: 0 }] },
        ]);
        expect(planCuts(before, after, "2027-01-15", registry())).toEqual([
            { placeId: LIBRARY.id, name: LIBRARY.name, from: "2027-01-15", to: "2027-01-16" },
            { placeId: OLD_STATE.id, name: OLD_STATE.name, from: "2027-01-15", to: undefined },
            { placeId: GARDNER.id, name: GARDNER.name, from: "2027-01-16", to: undefined },
        ]);
    });

    it("holds a sight given a day to it as a must-see, and leaves a sight left out off the trip for good", () => {
        const state: TripState = { list: shortlist(), meals: [] };
        const [keep, out] = state.list.items.filter((i) => !i.meal);
        const next = applyChoices(state, { [keep.place_id]: "2027-01-16", [out.place_id]: null });
        expect(next.list.items.find((i) => i.place_id === keep.place_id)).toMatchObject({ day: "2027-01-16", priority: "must" });
        expect(next.list.items.map((i) => i.place_id)).not.toContain(out.place_id);
        expect(next.rejected).toContain(out.place_id);
        // everything else, meals included, as it was
        const rest = (s: TripState) => s.list.items.filter((i) => i.place_id !== keep.place_id && i.place_id !== out.place_id);
        expect(rest(next)).toEqual(rest(state));
        expect(applyChoices(state, {})).toBe(state);
    });

    it("a kept sight wins its place back on a full day, and something else gives way", async () => {
        const it0 = intake({ nights: 0 });
        // four sights open all day, close together, each too long for all of them to fit
        const parks = [0, 1, 2, 3].map((n) => place(`park${n}`, `Park ${n}`, "leisure=park", 42.345 + n * 0.002, -71.08, "24/7"));
        const reg = registry(...parks);
        const list = shortlist({
            items: parks.map((p) => ({ place_id: p.id, priority: "nice" as const, duration_min: 180, cost_per_person: 0 })),
        });
        const first = await schedule(it0, list, reg);
        const onDay = (d: typeof first) => d.draft.days[0].stops.filter((s) => !s.meal).map((s) => s.place_id);
        const cut = list.items.find((i) => !onDay(first).includes(i.place_id))!;
        expect(cut).toBeDefined();
        const again = await schedule(it0, applyChoices({ list, meals: [] }, { [cut.place_id]: it0.startDate }).list, reg);
        expect(onDay(again)).toContain(cut.place_id);
        expect(onDay(first).some((id) => !onDay(again).includes(id))).toBe(true);
    });

    it("names stops that moved later today and says dates as trip days", () => {
        const later = { ...day, stops: [day.stops[0], { ...day.stops[1], startMin: 820, endMin: 880 }] };
        expect(timeChanges(day, later, 700)).toEqual([`${LIBRARY.id} 13:40 (was 13:00)`]);
        expect(changeText(["moved X from 2027-01-15 to 2027-01-16"], "2027-01-15")).toEqual(["moved X from day 1 to day 2"]);
    });
});

describe("the simulation", () => {
    it("runs the clock at the chosen speed", () => {
        expect(simMinute(600, 3000, 10)).toBe(630);
    });

    it("spans the day's legs and picks a transit leg for the late train", () => {
        expect(dayWindow(day)).toEqual({ from: 555, to: 865 });
        const ride = { ...day, legs: day.legs.map((l, i) => (i === 1 ? { ...l, mode: "transit" as const, segments: [{ mode: "BUS", from: "a", to: "b", fromPos: [0, 0] as [number, number], toPos: [0, 1] as [number, number], departMin: 730, arriveMin: 750, stops: 2, geometry: [] }] } : l)) };
        expect(lateTrainLeg(ride, 650)).toBe(1);
        expect(lateTrainLeg(day, 0)).toBe(-1);
    });
});
