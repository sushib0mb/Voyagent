"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { announceSaved } from "@/components/TripPageHead";
import { failureText, revisePlan, type Plan } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { planChanges } from "@/lib/changes";
import { devClockAvailable, onPretendToday, pretendTime, pretendToday, tripNow } from "@/lib/devClock";
import { changeText, dayOf, keepDays, dayWindow, lateTrainLeg, laterStops, liveView, replanState, rideText, timeChanges, travelerPosition, type LiveView } from "@/lib/live";
import { daySteps } from "@/lib/mapData";
import { minToHhmm } from "@/lib/time";
import type { TimedDay } from "@/lib/types";

// the map needs the browser
const TripMap = dynamic(() => import("@/components/TripMap"), { ssr: false });

// the Today tab during the trip: today's day of the plan as a live timeline (what is happening now, the next stop
// and the ride to it, what is left), the traveler on the map, and "Running late" that rebuilds the rest of today
// from where they are with the free rebuild (no Claude). in development, "Play the trip" (#play) runs a day fast
// on a pretend clock, with a late train that sets off the re-plan; nothing is saved unless "Keep" is pressed

export const PLAY_HASH = "#play";

const onHash = (f: () => void) => {
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
};
const playing = () => devClockAvailable && window.location.hash === PLAY_HASH;

// the live clock moves on by itself; a pretend date or time set on /dev moves it at once
function useMinuteTick(): number {
    const [tick, setTick] = useState(0);
    useEffect(() => {
        const t = setInterval(() => setTick((n) => n + 1), 20_000);
        const stop = onPretendToday(() => setTick((n) => n + 1));
        return () => {
            clearInterval(t);
            stop();
        };
    }, []);
    return tick;
}

interface Proposal {
    plan: Plan;
    lines: string[];
    // the minute it was made at, so the timeline keeps running from there
    at: number;
    why: string;
}

interface Sim {
    running: boolean;
    minute: number;
    // trip minutes per real second
    speed: number;
    // the late train: the leg it delays (-1 none), by how much, and whether it has happened
    lateLeg: number;
    lateBy: number;
    fired: boolean;
}

const SPEEDS = [5, 10, 20, 40];
const LATE = [15, 30, 45, 60];

export default function TodayLive({ id, during }: { id: string; during: boolean }) {
    const saved = useSavedTrips({ list: false });
    const { open } = saved;
    const [plan, setPlan] = useState<Plan | null>(null);
    const [viewer, setViewer] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [proposal, setProposal] = useState<Proposal | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [late, setLate] = useState(30);
    const [note, setNote] = useState<string | null>(null);
    const play = useSyncExternalStore(onHash, playing, () => false);
    const today = useSyncExternalStore(onPretendToday, pretendToday, () => null);
    const time = useSyncExternalStore(onPretendToday, pretendTime, () => null);
    const tick = useMinuteTick();
    const [sim, setSimState] = useState<Sim | null>(null);
    const simRef = useRef<Sim | null>(null);
    const setSim = (s: Sim | null) => {
        simRef.current = s;
        setSimState(s);
    };
    // the late train's re-plan, asked for as soon as the simulation starts so it is ready when the train is late
    const pending = useRef<{ key: string; result: Promise<Proposal> } | null>(null);

    useEffect(() => {
        if (!saved.available) return;
        let live = true;
        open(id)
            .then((trip) => {
                if (!live) return;
                setPlan({ intake: trip.intake, draft: trip.draft, evaluation: trip.evaluation, registry: trip.registry });
                setViewer(trip.role === "viewer");
            })
            .catch((e: unknown) => live && setError(failureText(e).replace(/^error: /, "")));
        return () => {
            live = false;
        };
    }, [id, open, saved.available]);

    // what is shown: the re-plan being looked at, else the saved plan
    const shown = proposal?.plan ?? plan;
    const tz = shown?.evaluation.timezone ?? "";
    // the trip's date and minute: the simulation's, or the clock's (with /dev's pretend date and time)
    void [tick, today, time];
    const now = shown ? tripNow(tz) : { date: "", minute: 0 };
    const index = shown ? dayOf(shown.intake.startDate, now.date) : -1;
    const [pickedDay, setPickedDay] = useState<number | null>(null);
    const days = shown?.evaluation.days ?? [];
    const dayIndex = pickedDay ?? (index >= 0 && index < days.length ? index : 0);
    const day: TimedDay | undefined = days[dayIndex];
    const minute = sim ? sim.minute : now.minute;

    // the simulation's late train: the re-plan asked for when it started, or now. kept in a ref so the clock's
    // timer always calls the latest one
    const lateTrain = useRef<(at: number, lateBy: number, line: string) => void>(() => {});
    useEffect(() => {
        lateTrain.current = (at, lateBy, line) => {
            if (!plan) return;
            setNote(null);
            setBusy(`The ${line} is running ${lateBy} minutes late. Re-planning the rest of the day...`);
            const key = `${dayIndex}|${at}|${lateBy}`;
            const ready = pending.current?.key === key ? pending.current.result : rebuildRest(plan, dayIndex, at, lateBy, `the ${line} ran ${lateBy} minutes late`);
            ready
                .then(setProposal)
                .catch((e: unknown) => setNote(failureText(e)))
                .finally(() => setBusy(null));
        };
    });

    // the simulation's clock: moves the minute on, and stops for the late train
    const running = sim?.running ?? false;
    useEffect(() => {
        if (!running || !day) return;
        const end = dayWindow(day).to;
        const step = 100;
        const t = setInterval(() => {
            const s = simRef.current;
            if (!s?.running) return;
            const next = Math.min(end, s.minute + (s.speed * step) / 1000);
            const leg = s.lateLeg >= 0 ? day.legs[s.lateLeg] : undefined;
            if (leg && !s.fired && next >= leg.departMin - 1) {
                const at = leg.departMin - 1;
                setSim({ ...s, minute: at, running: false, fired: true });
                lateTrain.current(at, s.lateBy, leg.lines.join(", ") || "ride");
                return;
            }
            setSim({ ...s, minute: next, running: next < end });
        }, step);
        return () => clearInterval(t);
    }, [running, day]);

    if (!during && !play) return null;
    if (error) return <p className="alert">Could not load today&apos;s plan: {error}</p>;
    if (!shown || !plan) return <p className="muted">Loading today&apos;s plan...</p>;
    if (!day) return <p className="muted">No plan for today.</p>;

    const name = (placeId: string) => shown.registry[placeId]?.name ?? "the hotel";
    const view = liveView(day, minute);
    const steps = daySteps(day);
    const position = travelerPosition(day, shown.registry, minute);

    async function runningLate() {
        if (!plan) return;
        setBusy(`Re-planning the rest of today from ${minToHhmm(minute)}, ${late} minutes behind: checking real transit, about a minute...`);
        setNote(null);
        if (sim) setSim({ ...sim, running: false });
        try {
            setProposal(await rebuildRest(plan, dayIndex, minute, late, `${late} minutes late at ${minToHhmm(minute)}`));
        } catch (e) {
            setNote(failureText(e));
        } finally {
            setBusy(null);
        }
    }

    function startSim() {
        if (!day || !plan) return;
        const w = dayWindow(day);
        const lateLeg = sim?.lateLeg ?? lateTrainLeg(day, w.from + 150);
        const s: Sim = sim && sim.minute < w.to ? { ...sim, running: true } : { running: true, minute: w.from, speed: sim?.speed ?? 10, lateLeg, lateBy: sim?.lateBy ?? 30, fired: false };
        setSim(s);
        // the late train's re-plan starts now, in the background, so the audience does not wait for it
        const leg = s.lateLeg >= 0 && !s.fired && !proposal ? day.legs[s.lateLeg] : undefined;
        if (leg) {
            const at = leg.departMin - 1;
            const key = `${dayIndex}|${at}|${s.lateBy}`;
            if (pending.current?.key !== key) {
                const result = rebuildRest(plan, dayIndex, at, s.lateBy, `the ${leg.lines.join(", ") || "ride"} ran ${s.lateBy} minutes late`);
                result.catch(() => {});
                pending.current = { key, result };
            }
        }
    }

    function resetSim() {
        setSim(null);
        setProposal(null);
        setNote(null);
        pending.current = null;
    }

    async function keep() {
        if (!proposal) return;
        setBusy("Saving the new plan...");
        try {
            const r = await saved.save(proposal.plan);
            if (!r) throw new Error("not saved; the trip may have changed elsewhere, reload the page");
            setPlan(proposal.plan);
            setProposal(null);
            pending.current = null;
            setNote("Saved: the Plan tab shows the new day.");
            announceSaved(id);
        } catch (e) {
            setNote(failureText(e));
        } finally {
            setBusy(null);
        }
    }

    const leaving = view.next && view.next.leg.departMin > minute ? view.next.leg.departMin : null;
    const nowText = nowLine(view, day, name, minute);
    const nextStop = view.next && (view.status !== "riding" ? view.next : steps[view.step + 1] ? { step: view.step + 1, stop: steps[view.step + 1].stop, leg: day.legs[steps[view.step + 1].leg] } : null);
    const later = laterStops(day, view);
    const w = dayWindow(day);

    return (
        <div className="live">
            <div className="live-head">
                <h2>
                    Day {dayIndex + 1} <span className="live-clock">{minToHhmm(minute)}</span>
                </h2>
                <p className="muted">{sim ? "Simulated: nothing is saved unless you keep a new plan." : "Live, by the trip's local time."}</p>
            </div>

            {sim || play ? (
                <div className="live-sim" aria-label="simulation">
                    <button type="button" className="btn-primary btn-small" disabled={!!busy} onClick={() => (sim?.running ? setSim({ ...sim, running: false }) : startSim())}>
                        {sim?.running ? "Pause" : sim ? "Play" : "Play the day"}
                    </button>
                    <label>
                        speed{" "}
                        <select value={sim?.speed ?? 10} onChange={(e) => setSim({ ...(sim ?? { running: false, minute: w.from, lateLeg: lateTrainLeg(day, w.from + 150), lateBy: 30, fired: false }), speed: Number(e.target.value) })}>
                            {SPEEDS.map((s) => (
                                <option key={s} value={s}>
                                    {s} min/s
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="live-scrub">
                        <span className="sr-only">time of day</span>
                        <input
                            type="range"
                            min={w.from}
                            max={w.to}
                            step={1}
                            value={Math.round(Math.min(Math.max(minute, w.from), w.to))}
                            onChange={(e) => setSim({ ...(sim ?? { speed: 10, lateLeg: lateTrainLeg(day, w.from + 150), lateBy: 30, fired: false }), running: false, minute: Number(e.target.value) })}
                        />
                    </label>
                    <label>
                        late train{" "}
                        <select
                            value={sim?.lateLeg === -1 ? 0 : (sim?.lateBy ?? 30)}
                            disabled={!!sim?.fired}
                            onChange={(e) => {
                                const by = Number(e.target.value);
                                const base = sim ?? { running: false, minute: w.from, speed: 10, fired: false, lateLeg: -1, lateBy: 30 };
                                setSim({ ...base, lateBy: by || 30, lateLeg: by ? lateTrainLeg(day, w.from + 150) : -1 });
                            }}
                        >
                            <option value={0}>none</option>
                            {LATE.map((m) => (
                                <option key={m} value={m}>
                                    {m} min late
                                </option>
                            ))}
                        </select>
                    </label>
                    {days.length > 1 && (
                        <label>
                            day{" "}
                            <select
                                value={dayIndex}
                                onChange={(e) => {
                                    resetSim();
                                    setPickedDay(Number(e.target.value));
                                }}
                            >
                                {days.map((d, i) => (
                                    <option key={d.date} value={i}>
                                        {i + 1}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <button type="button" className="link" onClick={resetSim}>
                        reset
                    </button>
                    {sim && sim.lateLeg >= 0 && !sim.fired && day.legs[sim.lateLeg] && (
                        <span className="muted">
                            the {day.legs[sim.lateLeg].lines.join(", ") || "ride"} at {minToHhmm(day.legs[sim.lateLeg].departMin)} will be {sim.lateBy} min late
                        </span>
                    )}
                </div>
            ) : (
                devClockAvailable && (
                    <p className="muted">
                        <a href={PLAY_HASH}>Play the trip</a> (development): run a day fast with a late train.
                    </p>
                )
            )}

            {proposal && (
                <div className="live-proposal" role="status">
                    <p className="live-proposal-title">New plan for the rest of today: {proposal.why}</p>
                    <ul>
                        {proposal.lines.slice(0, 4).map((l) => (
                            <li key={l}>{l}</li>
                        ))}
                    </ul>
                    {proposal.lines.length > 4 && (
                        <details className="live-more">
                            <summary>{proposal.lines.length - 4} more changes</summary>
                            <ul>
                                {proposal.lines.slice(4).map((l) => (
                                    <li key={l}>{l}</li>
                                ))}
                            </ul>
                        </details>
                    )}
                    <p className="muted">The timeline and map show it. Nothing is saved until you keep it.</p>
                    <div className="live-actions">
                        {!viewer && (
                            <button type="button" className="btn-primary btn-small" disabled={!!busy} onClick={keep}>
                                Keep this plan
                            </button>
                        )}
                        <button type="button" className="btn-secondary btn-small" disabled={!!busy} onClick={() => setProposal(null)}>
                            Discard
                        </button>
                    </div>
                </div>
            )}
            {busy && (
                <p className="live-busy" role="status">
                    {busy}
                </p>
            )}
            {note && <p role="status">{note}</p>}

            <div className="live-body">
                <div className="live-main">
                    <section className="live-now" aria-label="now">
                        <p className="live-label">Now</p>
                        <p className="live-now-text">{nowText}</p>
                        {view.status === "riding" && view.next && (
                            <div className="live-bar" aria-hidden>
                                <span style={{ width: `${Math.round(view.progress * 100)}%` }} />
                            </div>
                        )}
                    </section>
                    {nextStop && (
                        <section className="live-next" aria-label="next">
                            <p className="live-label">Next</p>
                            <p className="live-next-text">
                                <b>{nextStop.stop !== null ? day.stops[nextStop.stop].name : `Back to ${name(nextStop.leg.toId)}`}</b>
                                {nextStop.stop !== null && <> at {minToHhmm(day.stops[nextStop.stop].startMin)}</>}
                            </p>
                            <p className="live-ride">
                                {leaving !== null && nextStop.leg === view.next?.leg ? (
                                    <>
                                        Leave by <b className="live-time">{minToHhmm(leaving)}</b> ({Math.max(0, Math.round(leaving - minute))} min){" · "}
                                    </>
                                ) : (
                                    <>
                                        Leave at <b className="live-time">{minToHhmm(nextStop.leg.departMin)}</b>
                                        {" · "}
                                    </>
                                )}
                                {rideText(nextStop.leg)}
                                {nextStop.leg.mode === "transit" && `, ${Math.round(nextStop.leg.minutes)} min`}
                            </p>
                        </section>
                    )}
                    {!viewer && view.status !== "over" && (
                        <div className="live-late">
                            <label>
                                Running late by{" "}
                                <select value={late} onChange={(e) => setLate(Number(e.target.value))}>
                                    {LATE.map((m) => (
                                        <option key={m} value={m}>
                                            {m} min
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <button type="button" className="btn-secondary btn-small" disabled={!!busy} onClick={runningLate}>
                                Re-plan from now
                            </button>
                        </div>
                    )}

                    <ol className="live-timeline" aria-label="today">
                        {steps.map((s, i) => {
                            const leg = day.legs[s.leg];
                            const stop = s.stop !== null ? day.stops[s.stop] : null;
                            const legState = minute >= leg.arriveMin ? "is-done" : view.status === "riding" && view.step === i ? "is-now" : "";
                            const stopState = stop ? (minute >= stop.endMin ? "is-done" : view.status === "visiting" && view.stop === s.stop ? "is-now" : "") : "";
                            return (
                                <li key={i} className={stop && later.includes(s.stop!) ? "is-later" : undefined}>
                                    <div className={`live-leg ${legState}`}>
                                        <span className="live-t">{minToHhmm(leg.departMin)}</span>
                                        <span>
                                            {rideText(leg)}
                                            {!stop && <> to {name(leg.toId)}</>}
                                        </span>
                                    </div>
                                    {stop && (
                                        <div className={`live-stop ${stopState}`}>
                                            <span className="live-t">{minToHhmm(stop.startMin)}</span>
                                            <span>
                                                <b>{stop.name}</b>
                                                {stop.meal && <span className="muted"> ({stop.meal})</span>}
                                                <span className="muted"> until {minToHhmm(stop.endMin)}</span>
                                            </span>
                                            {stopState === "is-done" && <span className="live-mark">✓</span>}
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ol>
                </div>
                <aside className="live-map" aria-label="map">
                    <TripMap
                        evaluation={shown.evaluation}
                        registry={shown.registry}
                        hotelId={shown.draft.hotel_place_id}
                        traveler={position}
                        day={dayIndex}
                        onDay={() => {}}
                        focus={view.status === "riding" ? { day: dayIndex, step: view.step, from: "map" } : null}
                        onFocus={() => {}}
                    />
                </aside>
            </div>
        </div>
    );
}

function nowLine(view: LiveView, day: TimedDay, name: (id: string) => string, minute: number): string {
    switch (view.status) {
        case "before":
            return view.next ? `At ${name(view.where)}, the day has not started.` : "Nothing planned today.";
        case "leaving":
            return `Done at ${name(view.where)}.`;
        case "riding": {
            const leg = view.next!.leg;
            const to = view.stop !== null ? day.stops[view.stop].name : name(leg.toId);
            return `On the way to ${to}: ${rideText(leg)}, arriving ${minToHhmm(leg.arriveMin)}.`;
        }
        case "visiting": {
            const s = day.stops[view.stop!];
            return minute < s.startMin ? `At ${s.name}, starting ${minToHhmm(s.startMin)}.` : `At ${s.name} until ${minToHhmm(s.endMin)}.`;
        }
        default:
            return "Today's plan is done.";
    }
}

// the free rebuild of the rest of a day, from where the traveler is `lateBy` minutes behind the plan at `at`
// (lib/live.ts replanState, then /api/revise: real transit, no Claude), with what it changed in plain lines
async function rebuildRest(base: Plan, dayIndex: number, at: number, lateBy: number, why: string): Promise<Proposal> {
    const state = base.draft.state;
    const before = base.evaluation.days[dayIndex];
    if (!state || !before) throw new Error("this trip was planned before rebuilding was possible; ask for a change on the Plan tab instead");
    const next = replanState(state, base.draft, before, at, lateBy);
    const { adjustments, ...built } = await revisePlan(base, next.state);
    const p: Plan = built.draft.state ? { ...built, draft: { ...built.draft, state: keepDays(built.draft.state, state) } } : built;
    const lines = [
        `the rest of the day starts from ${base.registry[next.from.from]?.name ?? "where you are"} at ${minToHhmm(next.from.start)}`,
        ...timeChanges(before, p.evaluation.days[dayIndex], at),
        ...changeText(planChanges(base.draft, p.draft, p.registry), base.intake.startDate),
        // the rebuild's own notes that say more than the changes above (restaurant picks and re-arranging are listed already)
        ...adjustments.filter((a) => !/^(could not fix|picked|re-arranged)/.test(a)),
    ];
    return { plan: p, lines, at, why };
}
