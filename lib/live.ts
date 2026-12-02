// the trip as it happens: where the traveler is in today's plan at a given minute, how far along a ride the map's
// marker is, and the state that rebuilds the rest of today from now (the free rebuild, lib/trip.ts buildTrip).
// pure, so the Today tab, the "Play the trip" simulation and the tests share it

import { haversineKm } from "./distance";
import { daySteps } from "./mapData";
import { addDays, minToHhmm } from "./time";
import type { DaySetting, Draft, DraftStop, Leg, Registry, TimedDay, TripState } from "./types";

type Pos = [number, number];

// a moment of the trip in its own time zone: the date and the minute of that day
export interface TripMoment {
    date: string;
    minute: number;
}

// the trip's local date and minute at an instant
export function momentAt(now: Date, timezone: string): TripMoment {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone || "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
    return { date: `${get("year")}-${get("month")}-${get("day")}`, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

export type LiveStatus =
    // nothing done yet: still at the hotel (or arriving)
    | "before"
    // between two stops, not yet left: leave by the next leg's departure
    | "leaving"
    | "riding"
    | "visiting"
    // the day's last leg is done
    | "over";

export interface LiveView {
    status: LiveStatus;
    // the step under way (daySteps: leg k and the stop it reaches); -1 before the first and after the last
    step: number;
    // the stop being visited, or ridden to
    stop: number | null;
    // the next move: its step, and the stop it reaches (null: back to the hotel or the airport)
    next: { step: number; stop: number | null; leg: Leg } | null;
    // stops finished; stops are in time order, so these are 0 .. done-1
    done: number;
    // how far along the current ride, 0..1
    progress: number;
    // the place the traveler is at or last left (a stop's place, or the start of the day's first leg)
    where: string;
}

// what is happening at `minute` of a day
export function liveView(day: TimedDay, minute: number): LiveView {
    const steps = daySteps(day);
    const doneBy = (m: number) => day.stops.filter((s) => s.endMin <= m).length;
    let where = day.legs[0]?.fromId ?? "";
    for (const [i, step] of steps.entries()) {
        const leg = day.legs[step.leg];
        const stop = step.stop !== null ? day.stops[step.stop] : null;
        if (minute < leg.departMin) {
            return { status: steps.slice(0, i).every((s) => s.stop === null) ? "before" : "leaving", step: -1, stop: null, next: { step: i, stop: step.stop, leg }, done: doneBy(minute), progress: 0, where };
        }
        if (minute < leg.arriveMin) {
            const progress = leg.arriveMin > leg.departMin ? (minute - leg.departMin) / (leg.arriveMin - leg.departMin) : 1;
            return { status: "riding", step: i, stop: step.stop, next: { step: i, stop: step.stop, leg }, done: doneBy(minute), progress, where };
        }
        where = leg.toId;
        if (stop && minute < stop.endMin) {
            const after = i + 1 < steps.length ? i + 1 : -1;
            const next = after >= 0 ? { step: after, stop: steps[after].stop, leg: day.legs[steps[after].leg] } : null;
            return { status: "visiting", step: i, stop: step.stop, next, done: doneBy(minute), progress: 0, where };
        }
    }
    return { status: "over", step: -1, stop: null, next: null, done: day.stops.length, progress: 1, where };
}

// the stops still ahead after the next one, in order
export function laterStops(day: TimedDay, view: LiveView): number[] {
    const from = view.next?.stop ?? (view.status === "visiting" && view.stop !== null ? view.stop : day.stops.length - 1);
    return day.stops.map((_, i) => i).filter((i) => i > from);
}

// a point a fraction of the way along a path, by distance
function along(path: Pos[], f: number): Pos {
    if (path.length === 0) return [0, 0];
    if (path.length === 1 || f <= 0) return path[0];
    if (f >= 1) return path[path.length - 1];
    const lengths = path.slice(1).map((p, i) => haversineKm({ lat: path[i][0], lon: path[i][1] }, { lat: p[0], lon: p[1] }));
    const total = lengths.reduce((a, b) => a + b, 0);
    if (total === 0) return path[0];
    let left = total * f;
    for (const [i, len] of lengths.entries()) {
        if (left <= len) {
            const t = len === 0 ? 0 : left / len;
            return [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t];
        }
        left -= len;
    }
    return path[path.length - 1];
}

// where on a leg the traveler is at `minute`, [lat, lon]. a transit leg goes segment by segment by their own
// times (waiting at a stop for the next ride stays at that stop); other legs move evenly along their line
export function legPosition(leg: Leg, minute: number): Pos {
    const segs = leg.segments ?? [];
    if (segs.length) {
        const first = segs[0];
        if (minute <= first.departMin) return first.geometry[0] ?? first.fromPos;
        for (const [i, s] of segs.entries()) {
            if (minute < s.departMin) return segs[i - 1]?.toPos ?? s.fromPos;
            if (minute < s.arriveMin) {
                const path = s.geometry.length ? s.geometry : [s.fromPos, s.toPos];
                return along(path, (minute - s.departMin) / Math.max(1, s.arriveMin - s.departMin));
            }
        }
        const last = segs[segs.length - 1];
        return last.geometry[last.geometry.length - 1] ?? last.toPos;
    }
    const span = leg.arriveMin - leg.departMin;
    return along(leg.geometry, span > 0 ? (minute - leg.departMin) / span : 1);
}

// the traveler's position at `minute`, [lat, lon]: on the leg under way, else at the place they are at
export function travelerPosition(day: TimedDay, registry: Registry, minute: number): Pos | null {
    const view = liveView(day, minute);
    if (view.status === "riding" && view.next) return legPosition(view.next.leg, minute);
    const place = registry[view.status === "visiting" && view.stop !== null ? day.stops[view.stop].placeId : view.where];
    if (place) return [place.lat, place.lon];
    const leg = view.next?.leg ?? day.legs[day.legs.length - 1];
    return leg?.geometry[0] ?? null;
}

// the ride in words: "Green Line E toward Heath Street, then walk" or "walk"
export function rideText(leg: Leg): string {
    if (leg.mode === "walk") return `walk ${Math.max(1, Math.round(leg.minutes))} min`;
    if (leg.mode === "drive") return `drive ${Math.round(leg.minutes)} min`;
    if (leg.mode === "taxi") return `taxi ${Math.round(leg.minutes)} min`;
    const rides = (leg.segments ?? []).filter((s) => s.mode !== "WALK" && s.mode !== "walk");
    if (!rides.length) return leg.lines.length ? leg.lines.join(", ") : `transit ${Math.round(leg.minutes)} min`;
    return rides.map((s) => `${s.short || s.line || s.mode.toLowerCase()}${s.headsign ? ` toward ${s.headsign}` : ""}`).join(", then ");
}

// the rest of today from where the traveler is, as the trip state the free rebuild takes. the stops already made
// (and every earlier day) stay as they were; what is left today is arranged again from `where` at `start`, so
// sights that no longer fit move to another day or drop out, and today's restaurants follow
export interface FromNow {
    // the place the rest of the day starts from, and when, in minutes
    from: string;
    start: number;
}

// where and when the rest of the day starts, `late` minutes behind the plan: on a ride, at its end (it arrives
// late); at a stop, leaving it late; otherwise leaving where the traveler is, late
export function fromNow(day: TimedDay, minute: number, late: number): FromNow {
    const v = liveView(day, minute);
    const round5 = (m: number) => Math.ceil(m / 5) * 5;
    if (v.status === "riding" && v.next) return { from: v.next.leg.toId, start: round5(v.next.leg.arriveMin + late) };
    if (v.status === "visiting" && v.stop !== null) return { from: day.stops[v.stop].placeId, start: round5(Math.max(minute, day.stops[v.stop].endMin) + late) };
    return { from: v.where, start: round5(minute + late) };
}

export function replanState(state: TripState, draft: Draft, today: TimedDay, minute: number, late: number): { state: TripState; from: FromNow } {
    const v = liveView(today, minute);
    const at = fromNow(today, minute, late);
    const date = today.date;
    // the stops already made today, as the draft has them, held at the times they happened. a visit under way is
    // made too, and lasts until the traveler leaves it
    const kept = v.done + (v.status === "visiting" ? 1 : 0);
    const draftToday = draft.days.find((d) => d.date === date);
    const lived: DraftStop[] = today.stops.slice(0, kept).flatMap((s, i) => {
        const d = draftToday?.stops[s.index];
        if (!d) return [];
        const visiting = v.status === "visiting" && i === kept - 1;
        return [{ ...d, start_after: minToHhmm(s.startMin), start_kind: "not_before", duration_min: visiting ? Math.max(5, at.start - s.startMin) : d.duration_min }];
    });
    const past = draft.days.filter((d) => d.date < date);
    // places already visited never come back; restaurants are meals, which stay with their days
    const visited = new Set([...past.flatMap((d) => d.stops), ...lived].filter((s) => !s.meal).map((s) => s.place_id));
    const pastDates = past.map((d) => d.date);
    // later days stay as they are: their sights are held to their days for this rebuild (keepDays takes the hold
    // off again), so only what no longer fits today moves, into the room the later days have
    const laterDay = new Map(draft.days.filter((d) => d.date > date).flatMap((d) => d.stops.filter((s) => !s.meal).map((s) => [s.place_id, d.date] as const)));
    const items = state.list.items
        .filter((i) => i.meal || !visited.has(i.place_id))
        .map((i) => ({
            ...i,
            day: i.day && i.day < date ? undefined : (i.day ?? (i.meal ? undefined : laterDay.get(i.place_id))),
            not_days: pastDates.length ? [...new Set([...(i.not_days ?? []), ...pastDates])] : i.not_days,
        }));
    const meals = state.meals.filter((m) => m.date > date || (m.date === date && !lived.some((s) => s.meal === m.kind)));
    const others = (state.list.days ?? []).filter((s) => s.date > date);
    const settings: DaySetting[] = [
        ...past.map((d) => ({ ...(state.list.days ?? []).find((s) => s.date === d.date), date: d.date, done: d.stops, from: undefined, start: undefined })),
        { ...(state.list.days ?? []).find((s) => s.date === date), date, done: lived, from: at.from, start: minToHhmm(at.start) },
        ...others,
    ];
    return { state: { ...state, list: { ...state.list, items, days: settings }, meals }, from: at };
}

// the rebuilt state with the holds replanState put on later days' sights taken off again, so later edits may
// move them as before. a sight the traveler pinned keeps its pin
export function keepDays(built: TripState, original: TripState): TripState {
    const free = new Set(original.list.items.filter((i) => !i.day).map((i) => i.place_id));
    return { ...built, list: { ...built.list, items: built.list.items.map((i) => (i.day && free.has(i.place_id) ? { ...i, day: undefined } : i)) } };
}

// a sight a re-plan moved off its day (`from`): to another day (`to`), or out of the trip (no `to`)
export interface Cut {
    placeId: string;
    name: string;
    from: string;
    to?: string;
}

// what the traveler decided for a sight a re-plan touched: the day it goes on, or null to leave it out of the trip
export type Choices = Record<string, string | null>;

const sightDay = (d: Draft, id: string, since: string) => d.days.find((x) => x.date >= since && x.stops.some((s) => !s.meal && s.place_id === id))?.date;

// every sight from today on that the re-plan moved to another day or dropped from the trip, today's first. a
// re-plan can reach past today: sights pushed off today take a later day's room, and that day may lose one of its
// own. stops already made stay where they were and earlier days are frozen, so neither ever counts. what the
// traveler may want to overrule, so the preview shows it first
export function planCuts(before: Draft, after: Draft, today: string, registry: Registry): Cut[] {
    const seen = new Set<string>();
    const out: Cut[] = [];
    for (const day of before.days.filter((d) => d.date >= today))
        for (const s of day.stops) {
            if (s.meal || seen.has(s.place_id)) continue;
            seen.add(s.place_id);
            const to = sightDay(after, s.place_id, today);
            if (to === day.date) continue;
            out.push({ placeId: s.place_id, name: s.name_en ?? registry[s.place_id]?.name ?? s.place_id, from: day.date, to });
        }
    return out;
}

// a re-plan's state with the traveler's choices: a sight given a day is held to it as a must-see, so the rebuild
// has to make room some other way; a sight left out leaves the trip and is not suggested again. keepDays takes the
// holds off afterwards; the sights stay must-sees, as the traveler asked
export function applyChoices(state: TripState, choices: Choices): TripState {
    const ids = Object.keys(choices);
    if (!ids.length) return state;
    const out = new Set(ids.filter((id) => choices[id] === null));
    const items = state.list.items
        .filter((i) => i.meal || !out.has(i.place_id))
        .map((i) => {
            const day = choices[i.place_id];
            return i.meal || !day ? i : { ...i, day, priority: "must" as const, by: "traveler" as const, not_days: i.not_days?.filter((d) => d !== day) };
        });
    return { ...state, list: { ...state.list, items }, rejected: [...new Set([...(state.rejected ?? []), ...out])] };
}

// stops still ahead today that now start at another time, e.g. "Museum of Fine Arts 15:40 (was 14:50)"
export function timeChanges(before: TimedDay | undefined, after: TimedDay | undefined, minute: number): string[] {
    if (!before || !after) return [];
    const was = new Map(before.stops.filter((s) => s.endMin > minute).map((s) => [`${s.placeId}|${s.meal ?? ""}`, s.startMin]));
    return after.stops
        .filter((s) => s.startMin >= minute && was.has(`${s.placeId}|${s.meal ?? ""}`) && Math.abs(was.get(`${s.placeId}|${s.meal ?? ""}`)! - s.startMin) >= 5)
        .map((s) => `${s.name} ${minToHhmm(s.startMin)} (was ${minToHhmm(was.get(`${s.placeId}|${s.meal ?? ""}`)!)})`);
}

// lib/changes.ts's lines with dates said as trip days, "moved X from 2026-12-03 to 2026-12-04" -> "... day 2 to day 3"
export function changeText(lines: string[], startDate: string): string[] {
    return lines.map((l) =>
        l.replace(/\d{4}-\d{2}-\d{2}/g, (d) => {
            const n = Math.round((Date.parse(d) - Date.parse(startDate)) / 86_400_000) + 1;
            return `day ${n}`;
        }),
    );
}

// the simulation's clock: the trip minute after `elapsedMs` of real time at `speed` trip minutes per real second
export const simMinute = (startMinute: number, elapsedMs: number, speed: number) => startMinute + (elapsedMs / 1000) * speed;

// where a day's simulation starts and ends: a little before the first leg leaves, a little after the last arrives
export function dayWindow(day: TimedDay): { from: number; to: number } {
    if (!day.legs.length) return { from: 9 * 60, to: 21 * 60 };
    return { from: Math.max(0, day.legs[0].departMin - 15), to: day.legs[day.legs.length - 1].arriveMin + 15 };
}

// the leg a simulated late train delays: the first transit leg leaving at or after `after`, else any transit leg
export function lateTrainLeg(day: TimedDay, after: number): number {
    const transit = day.legs.map((l, i) => ({ l, i })).filter(({ l }) => l.mode === "transit" && (l.segments ?? []).some((s) => s.mode !== "WALK" && s.mode !== "walk"));
    return (transit.find(({ l }) => l.departMin >= after) ?? transit[0])?.i ?? -1;
}

export const dayOf = (startDate: string, date: string) => Math.round((Date.parse(date) - Date.parse(startDate)) / 86_400_000);
export const dateOf = (startDate: string, index: number) => addDays(startDate, index);
