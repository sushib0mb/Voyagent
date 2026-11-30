"use client";

import { dayColor, readableText } from "@/lib/colors";
import { daySteps } from "@/lib/mapData";
import { stopNames } from "@/lib/names";
import { minToHhmm } from "@/lib/time";
import type { Evaluation, Leg, Registry, Segment, TimedStop } from "@/lib/types";
import type { Focus } from "./TripMap";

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
    onRemove: (date: string, index: number) => void;
    // the scheduler's one-line reason per day, e.g. "Fenway + Back Bay"
    reasons?: Record<string, string>;
    focus: Focus | null;
    onFocus: (focus: Focus | null) => void;
}

type Item = { t: number; step: number; leg?: Leg; stop?: TimedStop; number?: number };

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

// a move between two stops: one short line with the line codes, the ride by ride detail only while it is the focused step
function Move({ leg, to, here, currency, onSelect }: { leg: Leg; to?: string; here: boolean; currency: string; onSelect: () => void }) {
    const rides = leg.segments?.filter((s) => s.mode !== "walk") ?? [];
    return (
        <li className={`move${here ? " is-current" : ""}`}>
            <button type="button" className="move-head" onClick={onSelect} aria-pressed={here} aria-expanded={leg.segments ? here : undefined}>
                <span className="move-time">{minToHhmm(leg.departMin)}</span>
                <span>
                    {leg.mode} {Math.round(leg.minutes)} min
                    {to && <> to {to}</>}
                </span>
                {rides.map((s, i) => (
                    <LineBadge key={i} s={s} />
                ))}
                {!rides.length && leg.lines.length > 0 && <span className="muted">{leg.lines.join(", ")}</span>}
                {leg.cost > 0 && (
                    <span className="muted">
                        {Math.round(leg.cost)} {currency}
                    </span>
                )}
                {leg.timeSource === "estimate" && <span className="muted">estimated</span>}
            </button>
            {leg.note && <div className="muted move-note">{leg.note}</div>}
            {here && leg.segments && (
                <ol className="move-detail">
                    {leg.segments.map((s, si) =>
                        s.mode === "walk" ? (
                            <li key={si}>
                                <span className="move-time">{minToHhmm(s.departMin)}</span> walk {Math.round(s.arriveMin - s.departMin)} min to {s.to}
                            </li>
                        ) : (
                            <li key={si}>
                                <span className="move-time">{minToHhmm(s.departMin)}</span> <LineBadge s={s} /> {s.line}
                                {s.headsign && <> toward {s.headsign}</>}
                                <div className="muted">
                                    {s.from} → {s.to} · {s.stops + 1} stop{s.stops > 0 && "s"} · arrive {minToHhmm(s.arriveMin)}
                                </div>
                            </li>
                        ),
                    )}
                </ol>
            )}
        </li>
    );
}

export default function Itinerary({ evaluation, registry, currency, busy, onRemove, reasons, focus, onFocus }: Props) {
    // stops carry the english name, the registry may only have the local one
    const shown = stopNames(evaluation.days);
    const name = (id: string) => shown.get(id) ?? registry[id]?.name ?? id;
    const t = evaluation.totals;
    const errors = evaluation.issues.filter((i) => i.level === "error");
    const warnings = evaluation.issues.filter((i) => i.level === "warning");
    const used = t.budget > 0 ? Math.min(100, (t.total / t.budget) * 100) : 0;

    return (
        <div className="plan">
            <div className="summary">
                <section className="card">
                    <div className="card-label">budget (estimate)</div>
                    <div className="big">
                        {Math.round(t.total)} <span className="muted">of {t.budget} {currency}</span>
                    </div>
                    <div className="meter" aria-hidden>
                        <div style={{ width: `${used}%`, background: t.total > t.budget ? "#b91c1c" : "#111111" }} />
                    </div>
                    <div className="muted">
                        activities {Math.round(t.activities)} · transport {Math.round(t.transport)}
                        {t.car > 0 && <> · car {Math.round(t.car)}</>}
                    </div>
                </section>
                <section className="card">
                    <div className="card-label">checks</div>
                    <div className="big">
                        {errors.length === 0 ? "no errors" : `${errors.length} error${errors.length > 1 ? "s" : ""}`}
                        {warnings.length > 0 && (
                            <span className="muted">
                                {" "}
                                · {warnings.length} warning{warnings.length > 1 && "s"}
                            </span>
                        )}
                    </div>
                    {evaluation.issues.length > 0 && (
                        <details open={errors.length > 0}>
                            <summary>show</summary>
                            <ul className="issues">
                                {[...errors, ...warnings].map((i, n) => (
                                    <li key={n} className={`issue issue--${i.level}`}>
                                        {i.day && <span className="muted">{i.day} </span>}
                                        {i.message}
                                    </li>
                                ))}
                            </ul>
                        </details>
                    )}
                </section>
            </div>

            {evaluation.days.map((d, di) => {
                const color = dayColor(di);
                const steps = daySteps(d);
                const stepOf = new Map(steps.filter((s) => s.stop !== null).map((s) => [s.stop!, s.leg]));
                // legs and stops in time order, leaving out moves that stay in one place, like a lunch break at a museum
                const items: Item[] = [
                    ...d.legs.flatMap((leg, li) => (leg.fromId !== leg.toId ? [{ t: leg.departMin, step: li, leg }] : [])),
                    ...d.stops.map((stop, si) => ({ t: stop.arriveMin, step: stepOf.get(si) ?? -1, stop, number: si + 1 })),
                ];
                items.sort((a, b) => a.t - b.t || (a.leg ? -1 : 1));
                const isCurrent = (it: Item) => focus !== null && focus.day === di && focus.step === it.step && it.step >= 0;
                const select = (it: Item) => it.step >= 0 && onFocus(isCurrent(it) ? null : { day: di, step: it.step, from: "list" });
                const first = d.legs[0]?.departMin ?? d.stops[0]?.startMin;
                const last = d.legs.at(-1)?.arriveMin ?? d.stops.at(-1)?.endMin;
                const spend = d.stops.reduce((a, s) => a + s.cost, 0) + d.legs.reduce((a, l) => a + l.cost, 0);
                return (
                    <section key={d.date} className="day" style={{ ["--c" as string]: color }}>
                        <header className="day-head">
                            <h3>
                                day {di + 1} <span className="muted">{weekday(d.date)}</span>
                            </h3>
                            <div className="muted">
                                {first !== undefined && last !== undefined && (
                                    <>
                                        {minToHhmm(first)}–{minToHhmm(last)} ·{" "}
                                    </>
                                )}
                                {d.stops.length} stops · about {Math.round(spend)} {currency}
                            </div>
                            {reasons?.[d.date] && <p>{reasons[d.date]}</p>}
                        </header>
                        <ol className="timeline">
                            {items.map((it) => {
                                const here = isCurrent(it);
                                // moves to a stop lead into its card; the hotel and airport have no card, so name them
                                if (it.leg) return <Move key={`leg-${it.step}`} leg={it.leg} to={steps[it.step]?.stop === null ? name(it.leg.toId) : undefined} here={here} currency={currency} onSelect={() => select(it)} />;
                                const s = it.stop!;
                                return (
                                    <li key={`stop-${s.index}`} className={`stop${here ? " is-current" : ""}`}>
                                        <span className={`trip-marker trip-marker--badge trip-marker--${s.meal ? "meal" : "stop"}`} style={{ ["--c" as string]: color }} aria-hidden>
                                            {it.number}
                                        </span>
                                        <div className="stop-body">
                                            <button type="button" className="stop-name" onClick={() => select(it)} aria-pressed={here}>
                                                {s.meal && <span className="tag">{s.meal}</span>}
                                                {s.name}
                                            </button>
                                            <div className="muted">
                                                {minToHhmm(s.startMin)}–{minToHhmm(s.endMin)}
                                                {s.cost > 0 && (
                                                    <>
                                                        {" "}
                                                        · {Math.round(s.cost)} {currency}
                                                    </>
                                                )}
                                                {s.hours === "closed" && <b className="closed"> · closed then</b>}
                                                {s.hours === "unknown" && <> · hours unknown</>}
                                            </div>
                                            {s.note && <p className="stop-note">{s.note}</p>}
                                        </div>
                                        <button type="button" className="remove" disabled={busy} onClick={() => onRemove(d.date, s.index)} aria-label={`remove ${s.name}`}>
                                            remove
                                        </button>
                                    </li>
                                );
                            })}
                        </ol>
                    </section>
                );
            })}
            <p className="muted">
                times in {evaluation.timezone} · {evaluation.transitCalls} transit lookups
            </p>
        </div>
    );
}
