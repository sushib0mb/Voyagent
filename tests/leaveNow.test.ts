import { describe, expect, it } from "vitest";
import { LATE_FOR, lateBy, leaveAlert, leaveText, legKey, notifyNow, takenBy } from "@/lib/leaveNow";
import type { Leg, TimedDay, TimedStop } from "@/lib/types";

const leg = (fromId: string, toId: string, departMin: number, arriveMin: number, over: Partial<Leg> = {}): Leg => ({
    fromId,
    toId,
    mode: "transit",
    departMin,
    arriveMin,
    minutes: arriveMin - departMin,
    km: 3,
    cost: 0,
    costSource: "none",
    timeSource: "estimate",
    lines: ["Red"],
    geometry: [],
    ...over,
});
const stop = (index: number, placeId: string, startMin: number, endMin: number, meal?: TimedStop["meal"]): TimedStop => ({ index, placeId, name: placeId.toUpperCase(), arriveMin: startMin, startMin, endMin, cost: 0, hours: "open", meal });

// hotel -9:30 transit-> museum 10:00-12:00 -12:00 walk-> cafe (lunch) 12:10-13:00 -13:00 next door-> shop 13:01-14:00
//   -14:10 transit-> hotel
const day: TimedDay = {
    date: "2027-01-15",
    stops: [stop(0, "museum", 600, 720), stop(1, "cafe", 730, 780, "lunch"), stop(2, "shop", 781, 840)],
    legs: [
        leg("hotel", "museum", 570, 600),
        leg("museum", "cafe", 720, 730, { mode: "walk", lines: [] }),
        leg("cafe", "shop", 780, 781, { mode: "walk", lines: [] }),
        leg("shop", "hotel", 850, 870),
    ],
};
const ride = (l: Leg) => (l.mode === "walk" ? `walk ${l.minutes} min` : l.lines.join(", "));
const name = (id: string) => (id === "airport" ? "Logan Airport" : id);

describe("leave-now reminders", () => {
    it("is quiet until ten minutes before a ride, then counts down", () => {
        expect(leaveAlert(day, 559, "hotel")).toBeNull();
        expect(leaveAlert(day, 560, "hotel")).toMatchObject({ kind: "soon", minutes: 10, leg: 0, stop: 0, leaveBy: 570 });
        expect(leaveAlert(day, 565.4, "hotel")).toMatchObject({ kind: "soon", minutes: 5 });
    });

    it("says leave now at the leave-by minute, then how late", () => {
        expect(leaveAlert(day, 570, "hotel")).toMatchObject({ kind: "now", minutes: 0 });
        expect(leaveAlert(day, 570.9, "hotel")?.kind).toBe("now");
        expect(leaveAlert(day, 576, "hotel")).toMatchObject({ kind: "late", minutes: 6, replan: true });
        expect(leaveAlert(day, 570 + LATE_FOR - 1, "hotel")?.kind).toBe("late");
        expect(leaveAlert(day, 570 + LATE_FOR, "hotel")).toBeNull();
    });

    it("counts down to the leave-by minute as shown, not the leg's exact time", () => {
        const odd: TimedDay = { ...day, legs: [leg("hotel", "museum", 570.4, 600), ...day.legs.slice(1)] };
        const a = leaveAlert(odd, 564, "hotel")!;
        expect(a).toMatchObject({ kind: "soon", minutes: 6, leaveBy: 570 });
        expect(leaveText(a, odd, "hotel", name, ride).detail).toMatch(/^Leave by 09:30/);
        expect(leaveAlert(odd, 570, "hotel")?.kind).toBe("now");
    });

    it("leaving the hotel in the morning says so", () => {
        const a = leaveAlert(day, 562, "hotel")!;
        expect(leaveText(a, day, "hotel", name, ride)).toEqual({ head: "Leave in 8 min", to: "for MUSEUM from the hotel", detail: "Leave by 09:30 · Red, 30 min" });
    });

    it("a walk warns five minutes ahead, not ten, and names the meal", () => {
        expect(leaveAlert(day, 712, "hotel")).toBeNull();
        const a = leaveAlert(day, 716, "hotel")!;
        expect(a).toMatchObject({ kind: "soon", minutes: 4, leg: 1, stop: 1 });
        expect(leaveText(a, day, "hotel", name, ride)).toEqual({ head: "Leave in 4 min", to: "for CAFE (lunch)", detail: "Leave by 12:00 · walk 10 min" });
    });

    it("a stop next door never warns", () => {
        expect(leaveAlert(day, 778, "hotel")).toBeNull();
        expect(leaveAlert(day, 780, "hotel")).toBeNull();
    });

    it("the ride back to the hotel after the day's last stop warns but is never late", () => {
        const soon = leaveAlert(day, 845, "hotel")!;
        expect(soon).toMatchObject({ kind: "soon", home: true, replan: false, stop: null });
        expect(leaveText(soon, day, "hotel", name, ride).to).toBe("for the hotel");
        expect(leaveAlert(day, 850, "hotel")?.kind).toBe("now");
        expect(leaveAlert(day, 852, "hotel")).toBeNull();
    });

    it("a ride to the airport is late like any other, with nothing left to re-plan", () => {
        const last: TimedDay = { ...day, legs: [...day.legs.slice(0, 3), leg("shop", "airport", 850, 900)] };
        const a = leaveAlert(last, 860, "hotel")!;
        expect(a).toMatchObject({ kind: "late", minutes: 10, home: false, replan: false });
        expect(leaveText(a, last, "hotel", name, ride)).toMatchObject({ head: "You are 10 min late", to: "for Logan Airport" });
    });

    it("the next ride's warning takes over from being late for the last one", () => {
        // late for the walk to lunch (12:00) until the next ride (14:10) warns; here a day where they overlap
        const tight: TimedDay = { ...day, legs: [leg("hotel", "museum", 570, 600), leg("museum", "cafe", 590, 600, { mode: "walk", lines: [] })] };
        expect(leaveAlert(tight, 580, "hotel")).toMatchObject({ kind: "late", leg: 0 });
        expect(leaveAlert(tight, 586, "hotel")).toMatchObject({ kind: "soon", leg: 1 });
    });

    it("a ride the traveler is on stays quiet, by its key, so a kept re-plan does not bring it back", () => {
        const left = new Set([legKey(day.date, day.legs[0])]);
        expect(leaveAlert(day, 575, "hotel", left)).toBeNull();
        expect(leaveAlert(day, 716, "hotel", left)?.leg).toBe(1);
    });

    it("Play the trip's traveler keeps to the plan: warned, told to leave now, never late", () => {
        const odd: TimedDay = { ...day, legs: [leg("hotel", "museum", 570.6, 600), ...day.legs.slice(1)] };
        // the leave-by minute shows as 09:31; "Leave now" lasts that minute, then the ride is taken
        expect(leaveAlert(odd, 571.5, "hotel", takenBy(odd, 571.5))?.kind).toBe("now");
        expect(leaveAlert(odd, 572, "hotel", takenBy(odd, 572))).toBeNull();
        expect(leaveAlert(odd, 575, "hotel")?.kind).toBe("late");
    });

    it("notifies at leave-by or just after, never ahead or long after", () => {
        expect(notifyNow(leaveAlert(day, 565, "hotel"))).toBe(false);
        expect(notifyNow(leaveAlert(day, 570, "hotel"))).toBe(true);
        // a fast clock can jump past the leave-by minute
        expect(notifyNow(leaveAlert(day, 573.5, "hotel"))).toBe(true);
        expect(notifyNow(leaveAlert(day, 580, "hotel"))).toBe(false);
        expect(notifyNow(null)).toBe(false);
    });

    it("re-plans by how late, rounded up to five minutes", () => {
        expect(lateBy(leaveAlert(day, 576, "hotel")!)).toBe(10);
        expect(lateBy(leaveAlert(day, 571, "hotel")!)).toBe(5);
        expect(lateBy(leaveAlert(day, 580, "hotel")!)).toBe(10);
    });
});
