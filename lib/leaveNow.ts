// leave-now reminders on the Today tab: when to warn that a ride is about to leave, when it is time to go, and when
// the traveler is late for it. pure, so the Today tab, Play the trip's fast clock and the tests share it.
// the plan cannot know where the traveler really is, so "late" means: the leave-by time has passed and the traveler
// has not said "On my way" for that ride. it lasts a while (LATE_FOR) and gives way to the next ride's warning

import { daySteps } from "./mapData";
import { minToHhmm, travelTime } from "./time";
import type { Leg, TimedDay } from "./types";

// minutes ahead of a ride's departure the warning starts; a walk has no train to catch, so it warns later
export const WARN_MIN = 10;
export const WALK_WARN_MIN = 5;
// how long after the leave-by time "you are late" is still shown, unless a later ride's warning starts first
export const LATE_FOR = 30;
// a leg shorter than this (next door, the same building) never warns
export const TINY_MIN = 2;
// a browser notification goes out at leave-by, or this soon after it (a fast clock, or a page that just woke up)
export const NOTIFY_WITHIN = 5;

export type LeaveKind = "soon" | "now" | "late";

export interface LeaveAlert {
    kind: LeaveKind;
    // the leg to leave on, and the stop it reaches (null: back to the hotel, or the airport)
    leg: number;
    stop: number | null;
    leaveBy: number;
    // soon: minutes until leave-by; late: minutes past it; now: 0
    minutes: number;
    // the ride goes back to the hotel: nothing waits at the other end, so it is never late
    home: boolean;
    // a stop is still ahead, so a re-plan of the rest of today has something to move
    replan: boolean;
    key: string;
}

// a leg named so that a re-arranged day (a kept re-plan) does not mix up which rides the traveler already left on
export const legKey = (date: string, leg: Leg) => `${date}|${leg.fromId}|${leg.toId}|${Math.round(leg.departMin)}`;

const leadOf = (leg: Leg) => (leg.mode === "walk" ? WALK_WARN_MIN : WARN_MIN);

// the reminder at `minute`, or null. `left`: keys of rides the traveler said they are on (legKey). when two rides
// are in their windows at once (late for one, the next one coming up), the later one is the one that matters
export function leaveAlert(day: TimedDay, minute: number, hotelId: string, left: ReadonlySet<string> = new Set()): LeaveAlert | null {
    const steps = daySteps(day);
    for (let i = steps.length - 1; i >= 0; i--) {
        const { leg: li, stop } = steps[i];
        const leg = day.legs[li];
        if (leg.minutes < TINY_MIN) continue;
        const key = legKey(day.date, leg);
        if (left.has(key)) continue;
        const home = stop === null && leg.toId === hotelId;
        // the minute the timeline shows (minToHhmm rounds), so "Leave in 6 min" and "Leave by 14:32" agree
        const by = Math.round(leg.departMin);
        const until = home ? by + 1 : by + LATE_FOR;
        if (minute < by - leadOf(leg) || minute >= until) continue;
        const kind: LeaveKind = minute < by ? "soon" : minute < by + 1 ? "now" : "late";
        const minutes = kind === "soon" ? Math.ceil(by - minute) : kind === "late" ? Math.floor(minute - by) : 0;
        const replan = steps.slice(i).some((s) => s.stop !== null);
        return { kind, leg: li, stop, leaveBy: by, minutes, home, replan, key };
    }
    return null;
}

// the rides a traveler who keeps to the plan is on by `minute` (Play the trip's traveler): a ride counts as taken
// once its "Leave now" minute is over, so a played day warns and says "Leave now" but is never late
export const takenBy = (day: TimedDay, minute: number): Set<string> =>
    new Set(day.legs.filter((l) => Math.round(l.departMin) + 1 <= minute).map((l) => legKey(day.date, l)));

// whether this reminder is the moment for the browser notification: at leave-by, or just after it
export const notifyNow = (a: LeaveAlert | null) => !!a && (a.kind === "now" || (a.kind === "late" && a.minutes <= NOTIFY_WITHIN));

export interface LeaveText {
    // "Leave in 8 min", "Leave now", "You are 6 min late"
    head: string;
    // where to and how: "for Museum of Fine Arts (lunch) from the hotel"
    to: string;
    // "Leave by 14:05 · Green Line E toward Heath Street, 12 min"
    detail: string;
}

// the reminder in words. `name` names a place by id (the hotel, the airport); `ride` says the ride (lib/live.ts rideText)
export function leaveText(a: LeaveAlert, day: TimedDay, hotelId: string, name: (id: string) => string, ride: (leg: Leg) => string): LeaveText {
    const leg = day.legs[a.leg];
    const stop = a.stop !== null ? day.stops[a.stop] : null;
    const head = a.kind === "soon" ? `Leave in ${a.minutes} min` : a.kind === "now" ? "Leave now" : `You are ${a.minutes} min late`;
    const dest = stop ? `${stop.name}${stop.meal ? ` (${stop.meal})` : ""}` : a.home ? "the hotel" : name(leg.toId);
    const from = leg.fromId === hotelId ? " from the hotel" : "";
    const how = ride(leg);
    const length = leg.mode === "transit" ? `, ${travelTime(leg.minutes)}` : "";
    return { head, to: `for ${dest}${from}`, detail: `Leave by ${minToHhmm(a.leaveBy)} · ${how}${length}` };
}

// the re-plan's delay for a late traveler: how late they are, rounded up to 5 minutes
export const lateBy = (a: LeaveAlert) => Math.max(5, Math.ceil(a.minutes / 5) * 5);
