"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { dayColor, readableText } from "@/lib/colors";
import { daySteps } from "@/lib/mapData";
import { stopNames } from "@/lib/names";
import type { Expense } from "@/lib/money";
import { expenseHash, paidAt, paidText, payHash } from "@/lib/paid";
import { minToHhmm, travelTime } from "@/lib/time";
import type { Evaluation, Issue, Leg, Registry, Segment, TimedDay } from "@/lib/types";
import type { Focus } from "./TripMap";

// the itinerary set as a railway timetable: one table per day, a row per stop with the ride that reaches it,
// and every check result as a footnote mark keyed to a note under the table

// line code in the operator's own colors, like station signage
function LineBadge({ s }: { s: Segment }) {
    const bg = s.color ?? "#555555";
    return (
        <b className="line-badge" style={{ background: bg, color: readableText(bg) }}>
            {s.short ?? s.mode}
        </b>
    );
}

interface Props {
    evaluation: Evaluation;
    registry: Registry;
    currency: string;
    busy: boolean;
    // the stop's position in its day of the draft, which stays right when a meal shares a sight's place id
    // missing for someone who may only view the trip
    onRemove?: (date: string, index: number) => void;
    // the scheduler's one-line reason per day, e.g. "Fenway + Back Bay"
    reasons?: Record<string, string>;
    focus: Focus | null;
    onFocus: (focus: Focus | null) => void;
    // the day shown, in the timetable and on the map; null shows every day
    day: number | null;
    onDay: (day: number | null) => void;
    // "I paid" on each stop: the saved trip and its expenses. missing on a plan that is not saved, or while the
    // expenses load. everyone the trip is shared with may add expenses, so viewers get it too
    pay?: Pay;
}

export interface Pay {
    tripId: string;
    expenses: Expense[];
}

// beside a stop's price: "paid 24 USD" linking to that expense on the Money tab when something was paid there, else
// an "I paid" button, which opens the Money tab's form filled in from the stop. a free stop offers it only while its row
// is picked. both name the stop for screen readers and on hover, since several sit close together in a day
export function PayLink({ pay, date, index, placeId, name, cost, picked }: { pay: Pay; date: string; index: number; placeId: string; name: string; cost: number; picked: boolean }) {
    const money = `/trips/${encodeURIComponent(pay.tripId)}/expenses`;
    const p = paidAt(pay.expenses, date, placeId);
    if (p)
        return (
            <Link className="pay-link is-paid" href={money + expenseHash(p.expenses[0].id)} title={`see what you paid for ${name} on the Money tab`}>
                ✓ {paidText(p)}
            </Link>
        );
    if (cost <= 0 && !picked) return null;
    return (
        <Link className="pay-link" href={money + payHash(date, index)} title={`add what you paid for ${name} as an expense`} aria-label={`I paid for ${name}`}>
            I paid
        </Link>
    );
}

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const shortDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
const dayOfMonth = (date: string) => Number(date.slice(8, 10));
// a visit's length with its unit: 45 min, 2 h, 1 h 30
const stay = (min: number) => {
    const m = Math.round(min);
    if (m < 60) return `${m} min`;
    return m % 60 ? `${Math.floor(m / 60)} h ${m % 60}` : `${m / 60} h`;
};

// footnote marks for one day, a, b, c, ... with the note each one points to. a note already given keeps its mark
class Notes {
    readonly list: { mark: string; text: string; error: boolean }[] = [];
    add(text: string, error = false): string {
        const known = this.list.find((n) => n.text === text);
        if (known) {
            known.error ||= error;
            return known.mark;
        }
        const mark = String.fromCharCode(97 + (this.list.length % 26));
        this.list.push({ mark, text, error });
        return mark;
    }
}

const Marks = ({ marks }: { marks: string[] }) => (marks.length ? <sup className="mark">{marks.join(" ")}</sup> : null);

const moves = (leg?: Leg) => !!leg && leg.fromId !== leg.toId;

// the ride into a stop: mode, minutes and cost. "~" marks a time estimated without timetable or route data
function Ride({ leg, currency }: { leg?: Leg; currency: string }) {
    if (!moves(leg)) return <span className="muted">—</span>;
    const estimate = leg!.timeSource === "estimate";
    return (
        <>
            <span className="tt-cost" title={estimate ? "estimated: no timetable or route data for this ride" : undefined}>
                {leg!.mode} {estimate && "~"}
                {leg!.minutes < 59.5 ? Math.round(leg!.minutes) : travelTime(leg!.minutes)}
            </span>
            {leg!.cost > 0 && (
                <span className="muted">
                    {Math.round(leg!.cost)} {currency}
                </span>
            )}
        </>
    );
}

// the lines a ride uses, boxed in the operator's colours, in their own column like a timetable's line column
function Lines({ leg }: { leg?: Leg }) {
    if (!moves(leg)) return null;
    const rides = leg!.segments?.filter((s) => s.mode !== "walk") ?? [];
    if (rides.length) return rides.map((s, i) => <LineBadge key={i} s={s} />);
    return leg!.lines.length > 0 ? <span className="muted">{leg!.lines.join(", ")}</span> : null;
}

// an airport's name as found can repeat itself with its stop, e.g. "Logan Airport (Logan Airport)"
const plainName = (n: string) => n.replace(/^(.+) \(\1\)$/, "$1");

// the ride stop by stop, shown under its row while that step is in focus
function RideDetail({ leg, cols }: { leg: Leg; cols: number }) {
    if (!leg.segments?.length) return null;
    return (
        <tr className="tt-detail">
            <td colSpan={cols}>
                <ol>
                    {leg.segments.map((s, si) =>
                        s.mode === "walk" ? (
                            <li key={si}>
                                <span className="tt-at">{minToHhmm(s.departMin)}</span> walk {Math.round(s.arriveMin - s.departMin)} min to {s.to}
                            </li>
                        ) : (
                            <li key={si}>
                                <span className="tt-at">{minToHhmm(s.departMin)}</span> <LineBadge s={s} /> {s.line}
                                {s.headsign && <> toward {s.headsign}</>}, {s.from} to {s.to}, {s.stops + 1} stop{s.stops > 0 && "s"}, arrive {minToHhmm(s.arriveMin)}
                            </li>
                        ),
                    )}
                </ol>
            </td>
        </tr>
    );
}

const COLS = 7;

function DayTable({
    d,
    di,
    issues,
    name,
    currency,
    busy,
    reason,
    focus,
    onFocus,
    onRemove,
    pay,
}: {
    d: TimedDay;
    di: number;
    issues: Issue[];
    name: (id: string) => string;
    currency: string;
    busy: boolean;
    reason?: string;
    focus: Focus | null;
    onFocus: (focus: Focus | null) => void;
    // missing for someone who may only view the trip
    onRemove?: (date: string, index: number) => void;
    pay?: Pay;
}) {
    const notes = new Notes();
    const steps = daySteps(d);
    const inbound = new Map(steps.filter((s) => s.stop !== null).map((s) => [s.stop!, s.leg]));
    const isCurrent = (step: number) => step >= 0 && focus !== null && focus.day === di && focus.step === step;
    const select = (step: number) => step >= 0 && onFocus(isCurrent(step) ? null : { day: di, step, from: "list" });

    // only real problems get a mark: softer notes (a walk instead of transit, unknown hours, grouping advice)
    // cluttered the timetable. an estimated ride time shows as "~" on the ride itself (Ride)
    const usedIssues = new Set<Issue>();
    const stopMarks = (placeId: string, hours: string) => {
        const marks: string[] = [];
        for (const i of issues) {
            if (i.placeId !== placeId || usedIssues.has(i) || i.level !== "error") continue;
            usedIssues.add(i);
            marks.push(notes.add(i.message, true));
        }
        if (hours === "closed" && !marks.length) marks.push(notes.add("closed at this time", true));
        return marks;
    };

    const first = d.legs[0];
    const last = d.legs.at(-1);
    const end = last && steps.at(-1)?.stop === null ? last : undefined;
    const lastStep = d.legs.length - 1;
    const rows = d.stops.map((s, si) => {
        const step = inbound.get(si) ?? -1;
        const leg = step >= 0 ? d.legs[step] : undefined;
        return { s, si, step, leg, marks: stopMarks(s.placeId, s.hours) };
    });
    // moves between stops that reach no stop, shown in their own row after the stop they leave: on the day a trip
    // moves to its next city, the airport, the flight and the new hotel. the first (from the airport or hotel) and
    // the last (back to the hotel or airport) have rows of their own already
    const passing = new Map<number, number[]>();
    // on a moving day the ride to the airport or station shows too, even as the day's first
    const moving = d.legs.some((l) => l.move);
    steps.forEach((st, k) => {
        if (st.stop !== null || (k === 0 && !moving) || k === lastStep || !moves(d.legs[st.leg])) return;
        // -1: before the day's first stop, under the "from" row
        const before = steps.slice(0, k).reverse().find((x) => x.stop !== null)?.stop ?? -1;
        passing.set(before, [...(passing.get(before) ?? []), st.leg]);
    });
    const passRow = (step: number) => {
        const leg = d.legs[step];
        const here = isCurrent(step);
        return [
            <tr key={`p${step}`} className={`tt-end tt-row${here ? " is-current" : ""}`}>
                <td className="tt-time">{minToHhmm(leg.arriveMin)}</td>
                <td>
                    <button type="button" className="tt-stop" onClick={() => select(step)} aria-pressed={here}>
                        {plainName(name(leg.toId))}
                    </button>
                </td>
                <td className="tt-stay" />
                <td className="tt-ride">
                    <Ride leg={leg} currency={currency} />
                </td>
                <td className="tt-line">
                    <Lines leg={leg} />
                </td>
                <td className="tt-time is-end">{d.legs[step + 1] ? minToHhmm(d.legs[step + 1].departMin) : ""}</td>
                <td />
            </tr>,
            here ? <RideDetail key={`pd${step}`} leg={leg} cols={COLS} /> : null,
        ];
    };

    // problems on this day that belong to no stop, such as a long day or a missed flight
    const dayMarks = issues.filter((i) => !usedIssues.has(i) && i.level === "error").map((i) => notes.add(i.message, true));

    return (
        <section id={`day-${di + 1}`} className="tt-day" style={{ ["--c" as string]: dayColor(di) }} aria-labelledby={`day-${di + 1}-h`}>
            <div className="tt-head">
                <h2 id={`day-${di + 1}-h`}>
                    Day {di + 1} · {weekday(d.date)}
                    <Marks marks={dayMarks} />
                </h2>
                <span className="tt-swatch" aria-hidden />
            </div>
            {reason && <p className="tt-reason">{reason}</p>}
            <table className="tt">
                <thead>
                    <tr>
                        <th scope="col">Arrive</th>
                        <th scope="col">Stop</th>
                        <th scope="col" className="tt-stay">
                            Stay
                        </th>
                        <th scope="col">Getting there</th>
                        <th scope="col">Line</th>
                        <th scope="col">Leave</th>
                        <th scope="col">
                            <span className="visually-hidden">Remove</span>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {first && steps[0]?.stop === null && (
                        <tr className="tt-end">
                            <td className="tt-time is-end" />
                            <td>
                                from {plainName(name(first.fromId))}
                            </td>
                            <td className="tt-stay" />
                            <td className="tt-ride" />
                            <td className="tt-line" />
                            <td className="tt-time">{minToHhmm(first.departMin)}</td>
                            <td />
                        </tr>
                    )}
                    {(passing.get(-1) ?? []).flatMap(passRow)}
                    {rows.map(({ s, si, step, leg, marks }) => {
                        const here = isCurrent(step);
                        return [
                            <tr key={`s${s.index}`} className={`tt-row${here ? " is-current" : ""}`}>
                                <td className="tt-time">{minToHhmm(s.startMin)}</td>
                                <td>
                                    {s.meal && <span className="tt-meal">{s.meal}</span>}
                                    {/* the marks sit inside the name so they wrap with its last word, never alone */}
                                    <button type="button" className="tt-stop" onClick={() => select(step)} aria-pressed={here}>
                                        {s.name}
                                        <Marks marks={marks} />
                                    </button>
                                    {/* the price and "I paid" share a line under the name, so each button plainly belongs to its stop */}
                                    {(s.cost > 0 || (pay && here)) && (
                                        <span className="tt-price">
                                            {s.cost > 0 && (
                                                <span className="muted tt-cost">
                                                    {Math.round(s.cost)} {currency}
                                                </span>
                                            )}
                                            {pay && <PayLink pay={pay} date={d.date} index={s.index} placeId={s.placeId} name={s.name} cost={s.cost} picked={here} />}
                                        </span>
                                    )}
                                    {s.note && <p className="tt-note">{s.note}</p>}
                                </td>
                                <td className="tt-stay">{stay(s.endMin - s.startMin)}</td>
                                <td className="tt-ride">
                                    <Ride leg={leg} currency={currency} />
                                </td>
                                <td className="tt-line">
                                    <Lines leg={leg} />
                                </td>
                                <td className="tt-time is-end">{minToHhmm(s.endMin)}</td>
                                <td>
                                    {onRemove && (
                                        <button type="button" className="remove" disabled={busy} onClick={() => onRemove(d.date, s.index)} aria-label={`remove ${s.name}`}>
                                            remove
                                        </button>
                                    )}
                                </td>
                            </tr>,
                            here && leg ? <RideDetail key={`d${s.index}`} leg={leg} cols={COLS} /> : null,
                            ...(passing.get(si) ?? []).flatMap(passRow),
                        ];
                    })}
                    {end && (
                        <>
                            <tr className={`tt-end tt-row${isCurrent(lastStep) ? " is-current" : ""}`}>
                                <td className="tt-time">{minToHhmm(end.arriveMin)}</td>
                                <td>
                                    <button type="button" className="tt-stop" onClick={() => select(lastStep)} aria-pressed={isCurrent(lastStep)}>
                                        {plainName(name(end.toId))}
                                    </button>
                                </td>
                                <td className="tt-stay" />
                                <td className="tt-ride">
                                    <Ride leg={end} currency={currency} />
                                </td>
                                <td className="tt-line">
                                    <Lines leg={end} />
                                </td>
                                <td />
                                <td />
                            </tr>
                            {isCurrent(lastStep) && <RideDetail leg={end} cols={COLS} />}
                        </>
                    )}
                </tbody>
            </table>
            {notes.list.length > 0 && (
                <ol className="notes" aria-label={`notes for day ${di + 1}`}>
                    {notes.list.map((n) => (
                        <li key={n.mark} className={n.error ? "is-error" : undefined}>
                            <b>{n.mark}</b>
                            <span>{n.text}</span>
                        </li>
                    ))}
                </ol>
            )}
        </section>
    );
}

// past a week, the day tabs show the day number over the date, so the row stays one line
const COMPACT_DAYS = 7;

export default function Itinerary({ evaluation, registry, currency, busy, onRemove, reasons, focus, onFocus, day, onDay, pay }: Props) {
    // stops carry the english name, the registry may only have the local one
    const shown = stopNames(evaluation.days);
    const name = (id: string) => shown.get(id) ?? registry[id]?.name ?? id;
    const dayRow = useRef<HTMLDivElement>(null);
    // the chosen day stays in view when the row scrolls
    useEffect(() => {
        const row = dayRow.current;
        const on = row?.querySelector<HTMLElement>(".is-on");
        if (!row || !on || row.scrollWidth <= row.clientWidth) return;
        row.scrollTo({ left: on.offsetLeft - row.clientWidth / 2 + on.offsetWidth / 2 });
    }, [day]);
    return (
        <div className="plan">
            {/* the days are this page's navigation: one day at a time, or all of them */}
            <div className="trip-bar">
                {/* one row however long the trip: past a week each day is its number over its date, and a row still
                    wider than the page scrolls sideways with the chosen day kept in view */}
                <div className={`day-index${evaluation.days.length > COMPACT_DAYS ? " is-compact" : ""}`} role="group" aria-label="days" ref={dayRow}>
                    <button type="button" className={day === null ? "is-on" : undefined} aria-pressed={day === null} onClick={() => onDay(null)}>
                        All days
                    </button>
                    {evaluation.days.map((d, di) => (
                        <button key={d.date} type="button" className={day === di ? "is-on" : undefined} aria-pressed={day === di} aria-label={`Day ${di + 1}, ${shortDay(d.date)} ${dayOfMonth(d.date)}`} onClick={() => onDay(di)}>
                            {evaluation.days.length > COMPACT_DAYS ? di + 1 : `Day ${di + 1}`}
                            <small>
                                {shortDay(d.date)} {dayOfMonth(d.date)}
                            </small>
                        </button>
                    ))}
                </div>
            </div>

            {evaluation.days.map((d, di) =>
                day !== null && day !== di ? null : (
                <DayTable
                    key={d.date}
                    d={d}
                    di={di}
                    issues={evaluation.issues.filter((i) => i.day === d.date && i.code !== "timetable_borrowed")}
                    name={name}
                    currency={currency}
                    busy={busy}
                    reason={reasons?.[d.date]}
                    focus={focus}
                    onFocus={onFocus}
                    onRemove={onRemove}
                    pay={pay}
                />
                ),
            )}
        </div>
    );
}
