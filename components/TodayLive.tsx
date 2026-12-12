"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Focus } from "@/components/TripMap";
import { announceSaved } from "@/components/TripPageHead";
import { LeaveBanner, LeaveReminders, useLeaveReminders } from "@/components/LeaveNow";
import { failureText, revisePlan, type Plan } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { PayLink } from "@/components/Itinerary";
import { listExpenses } from "@/components/moneyClient";
import { planChanges } from "@/lib/changes";
import { hotelOn } from "@/lib/cities";
import { devToolsOn, onPretendToday, PLAY_HASH, pretendTime, pretendToday, stopPlaying, tripNow } from "@/lib/clock";
import { applyChoices, changeText, dayOf, keepDays, dayWindow, lateTrainLeg, laterStops, liveView, planCuts, replanState, rideText, timeChanges, travelerPosition, type Choices, type Cut, type LiveView } from "@/lib/live";
import { lateBy as lateFor, leaveAlert, leaveText, legKey, takenBy } from "@/lib/leaveNow";
import { daySteps } from "@/lib/mapData";
import type { Expense } from "@/lib/money";
import { paidAt } from "@/lib/paid";
import { minToHhmm, travelTime } from "@/lib/time";
import type { TimedDay } from "@/lib/types";

// the map needs the browser
const TripMap = dynamic(() => import("@/components/TripMap"), { ssr: false });

// the Today tab during the trip: today's day of the plan as a live timeline (what is happening now, the next stop
// and the ride to it, what is left), the traveler on the map, and "Running late" that rebuilds the rest of today
// from where they are with the free rebuild (no Claude). in development, "Play the trip" (#play) runs a day fast
// on a pretend clock, with a late train that sets off the re-plan; nothing is saved unless "Keep" is pressed

const onHash = (f: () => void) => {
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
};
const playing = () => devToolsOn() && window.location.hash === PLAY_HASH;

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
    // sights moved to another day or left out of the trip, shown first, each with a choice of day or leaving it out
    cuts: Cut[];
    // every other change, in plain lines
    lines: string[];
    // the minute it was made at, so the timeline keeps running from there
    at: number;
    why: string;
    // what it was asked with, so the traveler's changes ask again the same way
    dayIndex: number;
    lateBy: number;
    choices: Choices;
}

interface Sim {
    running: boolean;
    minute: number;
    // trip minutes per real second
    speed: number;
    // what goes wrong: the train is late, or the traveler leaves late for it. the leg (-1 none), by how much, and
    // whether it has happened
    lateKind: LateKind;
    lateLeg: number;
    lateBy: number;
    fired: boolean;
}

type LateKind = "train" | "you";

const SPEEDS = [5, 10, 20, 40];
const LATE = [15, 30, 45, 60];
// the traveler leaving late: under LATE_FOR, so "You are 20 min late" is still showing when the clock stops there
const YOU_LATE = [10, 20];
// a new simulation of `day`, from its first ride, with the late train it starts with
const newSim = (day: TimedDay, over: Partial<Sim> = {}): Sim => {
    const w = dayWindow(day);
    return { running: false, minute: w.from, speed: 10, lateKind: "train", lateLeg: lateTrainLeg(day, w.from + 150), lateBy: 30, fired: false, ...over };
};
// the minute a scenario happens at: a late train is found out just before it leaves; a late traveler at leave-by
const trouble = (leg: TimedDay["legs"][number], kind: LateKind) => (kind === "train" ? leg.departMin - 1 : Math.round(leg.departMin));

export default function TodayLive({ id, during }: { id: string; during: boolean }) {
    const saved = useSavedTrips({ list: false });
    const { open } = saved;
    const [plan, setPlan] = useState<Plan | null>(null);
    const [viewer, setViewer] = useState(false);
    // the trip's expenses, for "I paid" on the stops made or under way; null until loaded
    const [expenses, setExpenses] = useState<Expense[] | null>(null);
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
        listExpenses(id)
            .then((list) => live && setExpenses(list))
            .catch(() => live && setExpenses(null));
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
    // Play the trip starts at the beginning of the day, not at the real time of day
    const clock = sim ? sim.minute : play && day ? dayWindow(day).from : now.minute;

    // the played traveler who leaves late for a ride stays where they are past its leave-by time, until they are as
    // late as the scenario says; the clock goes on (the reminders run on it), the timeline and the map wait with them
    const youLeg = sim && sim.lateKind === "you" && sim.lateLeg >= 0 && !proposal && day ? day.legs[sim.lateLeg] : undefined;
    const youBy = youLeg ? Math.round(youLeg.departMin) : 0;
    const waiting = !!youLeg && !!sim && clock >= youBy - 1 && clock <= youBy + sim.lateBy;
    const minute = waiting ? youBy - 1 : clock;

    // leave-now reminders (lib/leaveNow.ts): the rides the traveler said they are on stay quiet. Play the trip's
    // traveler keeps to the plan, so there a ride counts as taken a minute after it leaves (no "late" for it), except
    // the ride they leave late for
    const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
    // on a trip of several cities, the hotel of the city the day ends in
    const hotelId = shown ? hotelOn(shown.draft, shown.intake, day?.date ?? now.date) : "";
    const youKey = youLeg && day ? legKey(day.date, youLeg) : null;
    const taken = day && (sim || play) ? new Set([...left, ...takenBy(day, clock)].filter((k) => k !== youKey)) : left;
    const alert = day && (during || play) ? leaveAlert(day, clock, hotelId, taken) : null;
    const alertText = alert && day && shown ? leaveText(alert, day, hotelId, (pid) => shown.registry[pid]?.name ?? "the hotel", rideText) : null;
    const reminders = useLeaveReminders(alert, alertText);

    // the map follows the step under way: the ride being taken, else the ride to the next stop. a row of the
    // timeline the traveler taps is shown instead, until the day moves on to another step; "Whole day" zooms out
    const following = day ? followStep(liveView(day, minute)) : -1;
    const [look, setLook] = useState<{ step: number; while: number } | null>(null);
    const [overview, setOverview] = useState(false);
    const looked = look && look.while === following ? look.step : null;
    const mapStep = overview ? -1 : (looked ?? following);
    const mapFocus: Focus | null = mapStep >= 0 ? { day: dayIndex, step: mapStep, from: "stepper" } : null;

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
            if (leg && !s.fired && s.lateKind === "train" && next >= trouble(leg, "train")) {
                const at = trouble(leg, "train");
                setSim({ ...s, minute: at, running: false, fired: true });
                lateTrain.current(at, s.lateBy, leg.lines.join(", ") || "ride");
                return;
            }
            // the traveler who left late: the clock stops as "You are N min late" shows, for the banner's re-plan
            if (leg && !s.fired && s.lateKind === "you" && next >= trouble(leg, "you") + s.lateBy) {
                setSim({ ...s, minute: trouble(leg, "you") + s.lateBy, running: false, fired: true });
                return;
            }
            setSim({ ...s, minute: next, running: next < end });
        }, step);
        return () => clearInterval(t);
    }, [running, day]);

    // Play the trip turned off (from the dev box): the simulation ends and the day follows the clock again
    useEffect(
        () =>
            onHash(() => {
                if (playing()) return;
                setLook(null);
                setOverview(false);
                setSim(null);
                setProposal(null);
                setNote(null);
                setPickedDay(null);
                pending.current = null;
            }),
        [],
    );

    if (!during && !play) return null;
    if (error) return <p className="alert">Could not load today&apos;s plan: {error}</p>;
    if (!shown || !plan) return <p className="muted">Loading today&apos;s plan...</p>;
    if (!day) return <p className="muted">No plan for today.</p>;

    const name = (placeId: string) => shown.registry[placeId]?.name ?? "the hotel";
    const view = liveView(day, minute);
    const steps = daySteps(day);
    const position = travelerPosition(day, shown.registry, minute);

    const w = dayWindow(day);
    // the ride the presentation makes late, marked on the player's scale so the presenter sees it coming
    const lateIndex = sim ? sim.lateLeg : lateTrainLeg(day, w.from + 150);
    const lateLeg = lateIndex >= 0 ? day.legs[lateIndex] : undefined;
    const lateBy = sim?.lateBy ?? 30;
    // a minute of the day as a share of the player's time scale
    const pct = (m: number) => (w.to > w.from ? Math.min(100, Math.max(0, ((m - w.from) / (w.to - w.from)) * 100)) : 0);
    // a label on the scale: centred on its minute, held inside the scale near either end
    const at = (m: number) => {
        const p = pct(m);
        return { left: `${p}%`, transform: `translateX(${p < 10 ? 0 : p > 90 ? -100 : -50}%)` };
    };

    // `at`: the moment the delay starts from. late for a ride, it is just before the ride left: the traveler is still
    // where they were (the plan alone would put them on the ride by now), so the day goes on from there
    async function runningLate(by = late, at = minute, why = `the rest of today delayed by ${by} minutes`) {
        if (!plan) return;
        // Play the trip's late traveler: the re-plan was asked for when the day started playing
        const ready = pending.current?.key === `${dayIndex}|${at}|${by}` ? pending.current.result : null;
        setBusy(ready ? `Delaying the rest of today by ${by} min...` : `Delaying the rest of today by ${by} min: checking real transit, about a minute...`);
        setNote(null);
        if (sim) setSim({ ...sim, running: false });
        try {
            setProposal({ ...(await (ready ?? rebuildRest(plan, dayIndex, at, by, why))), why });
        } catch (e) {
            setNote(failureText(e));
        } finally {
            setBusy(null);
        }
    }

    function startSim() {
        if (!day || !plan) return;
        const w = dayWindow(day);
        const s: Sim = sim && sim.minute < w.to ? { ...sim, running: true } : newSim(day, { running: true, speed: sim?.speed ?? 10, ...(sim && { lateKind: sim.lateKind, lateLeg: sim.lateLeg, lateBy: sim.lateBy }) });
        setSim(s);
        prefetch(s);
    }

    // the scenario's re-plan starts as soon as the simulation does, in the background, so the audience does not
    // wait for it, whether the day is played or stepped through. the late traveler's is the one the banner's
    // "Re-plan the rest of today" asks for (lib/leaveNow.ts lateBy, from just before leave-by)
    function prefetch(s: Sim) {
        if (!day || !plan) return;
        const leg = s.lateLeg >= 0 && !s.fired && !proposal ? day.legs[s.lateLeg] : undefined;
        if (!leg) return;
        const at = s.lateKind === "train" ? trouble(leg, "train") : trouble(leg, "you") - 1;
        const by = s.lateKind === "train" ? s.lateBy : Math.max(5, Math.ceil(s.lateBy / 5) * 5);
        const key = `${dayIndex}|${at}|${by}`;
        if (pending.current?.key === key) return;
        const ride = leg.lines.join(", ") || "ride";
        const result = rebuildRest(plan, dayIndex, at, by, s.lateKind === "train" ? `the ${ride} ran ${by} minutes late` : `you left ${by} minutes late`);
        result.catch(() => {});
        pending.current = { key, result };
    }

    // one step back or on: to the previous or next departure or arrival. stepping past the late train's
    // departure sets it off, the same as playing through it
    // the late traveler's two moments: leave-by ("Leave now", and they stay) and as late as the scenario says
    const youMoments = sim && sim.lateKind === "you" && sim.lateLeg >= 0 && !sim.fired && !proposal ? [trouble(day.legs[sim.lateLeg], "you"), trouble(day.legs[sim.lateLeg], "you") + sim.lateBy] : [];
    const moments = [...new Set([...stepMoments(day), ...youMoments])].filter((m) => m >= w.from && m <= w.to).sort((a, b) => a - b);
    const prevMoment = [...moments].reverse().find((m) => m < clock - 0.5);
    const nextMoment = moments.find((m) => m > clock + 0.5);
    function stepTo(m: number | undefined) {
        if (m === undefined || !day) return;
        setLook(null);
        setOverview(false);
        const base: Sim = sim ?? newSim(day);
        prefetch(base);
        const leg = base.lateLeg >= 0 && !base.fired && !proposal ? day.legs[base.lateLeg] : undefined;
        if (leg && base.lateKind === "train" && m >= trouble(leg, "train") && clock < trouble(leg, "train")) {
            const at = trouble(leg, "train");
            setSim({ ...base, minute: at, running: false, fired: true });
            lateTrain.current(at, base.lateBy, leg.lines.join(", ") || "ride");
            return;
        }
        // stepping past leave-by while the traveler is late stops where "You are N min late" shows
        const late = leg && base.lateKind === "you" ? trouble(leg, "you") + base.lateBy : null;
        if (late !== null && m >= late && clock < late) {
            setSim({ ...base, minute: late, running: false, fired: true });
            return;
        }
        setSim({ ...base, running: false, minute: m });
    }

    // back to the live day: the simulation and any re-plan not kept go, and the timeline follows the clock again,
    // moving on to each step by itself. the date stays as it is (a pretend one from /dev too)

    function resetSim() {
        setLook(null);
        setOverview(false);
        setSim(null);
        setProposal(null);
        setNote(null);
        pending.current = null;
    }

    // the traveler overruled the re-plan for some sights (a day for each, or leave it out): ask again from the same
    // moment with those choices added to any made before. the saved plan stays as it was until "Keep this plan"
    async function applyCuts(changes: Choices) {
        if (!plan || !proposal) return;
        const p = proposal;
        const choices = { ...p.choices, ...changes };
        setBusy("Re-planning with your changes, about a minute...");
        setNote(null);
        try {
            const next = await rebuildRest(plan, p.dayIndex, p.at, p.lateBy, p.why, choices);
            setProposal(next);
            // a sight given a day that still could not go there, e.g. closed that day or too long for what is left
            const missed = Object.entries(choices).filter(([id, d]) => d && next.cuts.some((c) => c.placeId === id && c.to !== d));
            if (missed.length) setNote(`${missed.map(([id]) => next.plan.registry[id]?.name ?? id).join(", ")} could not go on the day you picked, even with the rest moved.`);
        } catch (e) {
            setNote(failureText(e));
        } finally {
            setBusy(null);
        }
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

    return (
        <div className="live">
            <div className="live-head">
                {/* the date over the day, the way the trip's head puts its dates over its name; the time beside the day at
                    full size (while the player shows, it has the time instead) */}
                <p className="live-date">{dayDate(day.date)}</p>
                <h2>
                    Day {dayIndex + 1} of {days.length}
                    {!(sim || play) && <span className="live-clock"> {minToHhmm(minute)}</span>}
                </h2>
            </div>

            {/* Play the trip, development and demo only (turned on from the dev box, which folds away so the map
                stays clear; the player stays): the player, in the dev yellow, with its own way out */}
            {(sim || play) && (
                <section className="dev-panel" aria-label="Play the trip">
                    <div className="dev-panel-head">
                        <p className="dev-panel-title">Play the trip</p>
                        <button type="button" className="dev-bar-hide" onClick={stopPlaying} aria-label="stop playing the trip" title="Stop playing">
                            ×
                        </button>
                    </div>
                    <div
                        className="live-sim"
                        role="group"
                        aria-label="Play the trip"
                        onKeyDown={(e) => {
                            // the arrow keys step through the day, except inside a menu or the time slider
                            if ((e.target as HTMLElement).closest("select, input")) return;
                            if (e.key === "ArrowLeft") stepTo(prevMoment);
                            else if (e.key === "ArrowRight") stepTo(nextMoment);
                            else return;
                            e.preventDefault();
                        }}
                    >
                        <div className="live-sim-deck">
                            <div className="live-sim-buttons">
                                <button type="button" className="live-sim-btn" disabled={!!busy || prevMoment === undefined} onClick={() => stepTo(prevMoment)} aria-label="previous step" title="Previous step (←)">
                                    <span aria-hidden>◀</span>
                                </button>
                                <button
                                    type="button"
                                    className="live-sim-btn live-sim-play"
                                    disabled={!!busy}
                                    onClick={() => {
                                        setLook(null);
                                        setOverview(false);
                                        if (sim?.running) setSim({ ...sim, running: false });
                                        else startSim();
                                    }}
                                >
                                    {sim?.running ? "Pause" : sim && sim.minute > w.from ? "Play" : "Play the day"}
                                </button>
                                <button type="button" className="live-sim-btn" disabled={!!busy || nextMoment === undefined} onClick={() => stepTo(nextMoment)} aria-label="next step" title="Next step (→)">
                                    <span aria-hidden>▶</span>
                                </button>
                            </div>
                            <span className="live-sim-clock">{minToHhmm(clock)}</span>
                            <div className="live-sim-options">
                            <label>
                                Speed{" "}
                                <select value={sim?.speed ?? 10} onChange={(e) => setSim({ ...(sim ?? newSim(day)), speed: Number(e.target.value) })}>
                                    {SPEEDS.map((s) => (
                                        <option key={s} value={s}>
                                            {s} min a second
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                What goes wrong{" "}
                                <select
                                    value={sim?.lateLeg === -1 ? "none" : `${sim?.lateKind ?? "train"}:${sim?.lateBy ?? 30}`}
                                    disabled={!!sim?.fired}
                                    onChange={(e) => {
                                        const [kind, by] = e.target.value.split(":");
                                        const base = sim ?? newSim(day);
                                        // a new scenario's re-plan is asked for again from the start
                                        pending.current = null;
                                        const next: Sim =
                                            kind === "none"
                                                ? { ...base, lateLeg: -1 }
                                                : { ...base, lateKind: kind as LateKind, lateBy: Number(by), lateLeg: lateTrainLeg(day, w.from + 150) };
                                        setSim(next);
                                        if (next.running) prefetch(next);
                                    }}
                                >
                                    <option value="none">nothing</option>
                                    <optgroup label="Your train is late">
                                        {LATE.map((m) => (
                                            <option key={m} value={`train:${m}`}>
                                                train {m} min late
                                            </option>
                                        ))}
                                    </optgroup>
                                    <optgroup label="You leave late">
                                        {YOU_LATE.map((m) => (
                                            <option key={m} value={`you:${m}`}>
                                                you leave {m} min late
                                            </option>
                                        ))}
                                    </optgroup>
                                </select>
                            </label>
                            {days.length > 1 && (
                                <label>
                                    Day{" "}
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
                                Start over
                            </button>
                            </div>
                        </div>
                        {/* the day as a ruled scale: a tick for each stop, the late ride in red */}
                        <div className="live-scrub">
                            <div className="live-scrub-track">
                                <span className="live-scrub-ticks" aria-hidden>
                                    {day.stops.map((s) => (
                                        <span key={s.index} className="live-scrub-tick" style={{ left: `${pct(s.startMin)}%` }} />
                                    ))}
                                    {lateLeg && (
                                        <>
                                            <span className={`live-scrub-tick is-late${sim?.fired ? " is-fired" : ""}`} style={{ left: `${pct(lateLeg.departMin)}%` }} />
                                            <span className={`live-scrub-label${sim?.fired ? " is-fired" : ""}`} style={at(lateLeg.departMin)}>
                                                {minToHhmm(lateLeg.departMin)}{" "}
                                                {sim?.lateKind === "you" ? `you ${sim.fired ? "left" : "leave"} ${lateBy} min late` : `${lateLeg.lines[0] ?? "ride"} ${sim?.fired ? "ran" : "runs"} ${lateBy} min late`}
                                            </span>
                                        </>
                                    )}
                                </span>
                                <label>
                                    <span className="sr-only">time of day</span>
                                    <input
                                        type="range"
                                        min={w.from}
                                        max={w.to}
                                        step={1}
                                        value={Math.round(Math.min(Math.max(clock, w.from), w.to))}
                                        onChange={(e) => setSim({ ...(sim ?? newSim(day)), running: false, minute: Number(e.target.value) })}
                                    />
                                </label>
                            </div>
                            <span className="live-scrub-ends" aria-hidden>
                                <span>{minToHhmm(w.from)}</span>
                                <span>{minToHhmm(w.to)}</span>
                            </span>
                        </div>
                    </div>
                </section>
            )}

            {proposal && (
                <div className="live-proposal" role="status">
                    <p className="live-proposal-title">New plan for the rest of today: {proposal.why}</p>
                    {proposal.cuts.length > 0 && (
                        <CutChoices
                            // a new proposal starts its menus over at what it did
                            key={proposal.lines.join("|")}
                            cuts={proposal.cuts}
                            days={proposal.plan.draft.days.map((d) => d.date).filter((d) => d >= proposal.plan.evaluation.days[proposal.dayIndex].date)}
                            today={proposal.plan.evaluation.days[proposal.dayIndex].date}
                            startDate={proposal.plan.intake.startDate}
                            viewer={viewer}
                            busy={!!busy}
                            onApply={applyCuts}
                        />
                    )}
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
                    {alert && alertText && (
                        <LeaveBanner
                            alert={alert}
                            text={alertText}
                            canReplan={!viewer}
                            busy={!!busy}
                            onLeft={() => setLeft(new Set([...left, alert.key]))}
                            onReplan={() => runningLate(lateFor(alert), alert.leaveBy - 1, `you are ${alert.minutes} minutes late ${alertText.to}`)}
                        />
                    )}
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
                                        {/* on the clock, not where the traveler is: a traveler leaving late is past it */}
                                        Leave by <b className="live-time">{minToHhmm(leaving)}</b> ({leaving >= clock ? `${Math.round(leaving - clock)} min` : `${Math.round(clock - leaving)} min ago`}){" · "}
                                    </>
                                ) : (
                                    <>
                                        Leave at <b className="live-time">{minToHhmm(nextStop.leg.departMin)}</b>
                                        {" · "}
                                    </>
                                )}
                                {rideText(nextStop.leg)}
                                {nextStop.leg.mode === "transit" && `, ${travelTime(nextStop.leg.minutes)}`}
                            </p>
                            <LeaveReminders {...reminders} />
                        </section>
                    )}
                    {!viewer && view.status !== "over" && (
                        <div className="live-late">
                            <div className="live-late-row">
                                <label>
                                    Delay the rest of today by{" "}
                                    <select value={late} onChange={(e) => setLate(Number(e.target.value))}>
                                        {LATE.map((m) => (
                                            <option key={m} value={m}>
                                                {m} min
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <button type="button" className="btn-secondary btn-small" disabled={!!busy} onClick={() => runningLate()}>
                                    Re-plan the rest of today
                                </button>
                            </div>
                        </div>
                    )}

                    <ol className="live-timeline" aria-label="today">
                        {steps.map((s, i) => {
                            const leg = day.legs[s.leg];
                            const stop = s.stop !== null ? day.stops[s.stop] : null;
                            const legState = minute >= leg.arriveMin ? "is-done" : view.status === "riding" && view.step === i ? "is-now" : "";
                            const stopState = stop ? (minute >= stop.endMin ? "is-done" : view.status === "visiting" && view.stop === s.stop ? "is-now" : "") : "";
                            // paying happens on the spot: offered once the stop is under way or made, where there is
                            // something to pay (a price, or a meal), or shown as paid
                            const paid = stop && expenses ? paidAt(expenses, day.date, stop.placeId) : null;
                            const pay = !!stop && !!expenses && (!!paid || (!!stopState && (stop.cost > 0 || !!stop.meal)));
                            return (
                                <li key={i} className={[stop && later.includes(s.stop!) ? "is-later" : "", pay ? "has-pay" : ""].filter(Boolean).join(" ") || undefined}>
                                    {/* a row shows its ride and stop on the map */}
                                    <button
                                        type="button"
                                        className={`live-row${mapStep === i ? " is-shown" : ""}`}
                                        aria-pressed={mapStep === i}
                                        onClick={() => {
                                            setOverview(false);
                                            setLook(looked === i ? null : { step: i, while: following });
                                        }}
                                    >
                                        <span className={`live-leg ${legState}`}>
                                            <span className="live-t">{minToHhmm(leg.departMin)}</span>
                                            <span>
                                                {rideText(leg)}
                                                {!stop && <> to {name(leg.toId)}</>}
                                            </span>
                                        </span>
                                        {stop && (
                                            <span className={`live-stop ${stopState}`}>
                                                <span className="live-t">{minToHhmm(stop.startMin)}</span>
                                                <span>
                                                    <b>{stop.name}</b>
                                                    {stop.meal && <span className="muted"> ({stop.meal})</span>}
                                                    <span className="muted"> until {minToHhmm(stop.endMin)}</span>
                                                </span>
                                                {stopState === "is-done" && <span className="live-mark">✓</span>}
                                            </span>
                                        )}
                                    </button>
                                    {/* on the stop's own line, at its right end (a link cannot sit inside the row's button) */}
                                    {pay && stop && expenses && (
                                        <span className="live-pay">
                                            <PayLink pay={{ tripId: id, expenses }} date={day.date} index={stop.index} placeId={stop.placeId} name={stop.name} cost={stop.cost} picked={!!stop.meal} />
                                        </span>
                                    )}
                                </li>
                            );
                        })}
                    </ol>
                </div>
                <aside className="live-map" aria-label="map">
                    {/* as tall as the timeline beside it, never taller than the screen, and stays in view as it scrolls */}
                    <div className="live-map-stick" ref={fitToScreen}>
                    <div className="live-map-view" role="group" aria-label="map view">
                        <button type="button" aria-pressed={!overview} onClick={() => setOverview(false)}>
                            {looked !== null ? "This step" : "Follow me"}
                        </button>
                        <button
                            type="button"
                            aria-pressed={overview}
                            onClick={() => {
                                setLook(null);
                                setOverview(true);
                            }}
                        >
                            Whole day
                        </button>
                    </div>
                    <TripMap
                        evaluation={shown.evaluation}
                        registry={shown.registry}
                        hotelId={shown.draft.hotel_place_id}
                        traveler={position}
                        day={dayIndex}
                        onDay={() => {}}
                        pickDay={false}
                        fitWhenClear
                        focus={mapFocus}
                        onFocus={(f) => {
                            // a ride tapped on the map is shown like a tapped row
                            setOverview(!f);
                            setLook(f ? { step: f.step, while: following } : null);
                        }}
                    />
                    </div>
                </aside>
            </div>
        </div>
    );
}

// the map beside the timeline reaches from where it starts down to the bottom of the screen: short while the page's
// head is above it, the screen's full height once it sticks. measured, as CSS cannot know where the map starts; the
// height goes into a CSS variable, so scrolling never re-renders the page
function fitToScreen(el: HTMLDivElement | null) {
    if (!el) return;
    const fit = () => {
        const top = Math.max(12, el.parentElement?.getBoundingClientRect().top ?? 12);
        el.style.setProperty("--fit", `${Math.max(320, window.innerHeight - top - 12)}px`);
    };
    fit();
    window.addEventListener("scroll", fit, { passive: true });
    window.addEventListener("resize", fit);
    return () => {
        window.removeEventListener("scroll", fit);
        window.removeEventListener("resize", fit);
    };
}

// the step the map follows: the ride under way, or the ride to the next stop (-1 once the day is over)
function followStep(view: LiveView): number {
    if (view.status === "riding") return view.step;
    return view.next?.step ?? -1;
}

// the moments a step-by-step walk through the day stops at: each departure and each arrival, in order
function stepMoments(day: TimedDay): number[] {
    const at = daySteps(day).flatMap((s) => {
        const leg = day.legs[s.leg];
        return [leg.departMin, s.stop !== null ? day.stops[s.stop].startMin : leg.arriveMin];
    });
    return [...new Set(at.map(Math.round))].sort((a, b) => a - b);
}

// "Sunday, January 17" for a trip day's date, read as a calendar date wherever the browser is
function dayDate(date: string): string {
    return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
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
// `choices`: the traveler's own say over sights the re-plan moved or left out (a day for each, or null to leave it
// out of the trip). a sight given a day is held to it as a must-see, so the rebuild makes room some other way
async function rebuildRest(base: Plan, dayIndex: number, at: number, lateBy: number, why: string, choices: Choices = {}): Promise<Proposal> {
    const state = base.draft.state;
    const before = base.evaluation.days[dayIndex];
    if (!state || !before) throw new Error("this trip was planned before rebuilding was possible; ask for a change on the Plan tab instead");
    const next = replanState(state, base.draft, before, at, lateBy);
    const { adjustments, ...built } = await revisePlan(base, applyChoices(next.state, choices));
    const p: Plan = built.draft.state ? { ...built, draft: { ...built.draft, state: keepDays(built.draft.state, state) } } : built;
    const cuts = planCuts(base.draft, p.draft, before.date, p.registry);
    // the cuts have their own rows above the rest, so their "moved"/"dropped" lines are left out here
    const cutLine = (l: string) => cuts.some((c) => l.startsWith(`moved ${c.name} from `) || l.startsWith(`dropped ${c.name} (`));
    const start = base.intake.startDate;
    const asked = Object.entries(choices).map(([id, d]) => `${p.registry[id]?.name ?? id} ${d ? `on day ${dayOf(start, d) + 1}` : "left out"}`);
    const lines = [
        // named as the timeline names it (the English name where the map has one), not the map's local name
        `the rest of the day starts from ${before.stops.find((s) => s.placeId === next.from.from)?.name ?? base.registry[next.from.from]?.name ?? "where you are"} at ${minToHhmm(next.from.start)}`,
        ...(asked.length ? [`your changes: ${asked.join(", ")}`] : []),
        ...timeChanges(before, p.evaluation.days[dayIndex], at),
        ...changeText(planChanges(base.draft, p.draft, p.registry).filter((l) => !cutLine(l)), base.intake.startDate),
        // the rebuild's own notes that say more than the changes above (restaurant picks and re-arranging are listed already)
        ...adjustments.filter((a) => !/^(could not fix|picked|re-arranged)/.test(a)),
    ];
    return { plan: p, cuts, lines, at, why, dayIndex, lateBy, choices };
}

// the sights a re-plan moved or left out, each with a menu: keep it on its day, move it to another day still ahead,
// or leave it out of the trip. the menus start at what the re-plan did; changing any of them offers one re-plan for
// all the changes together (each takes about a minute)
function CutChoices({ cuts, days, today, startDate, viewer, busy, onApply }: { cuts: Cut[]; days: string[]; today: string; startDate: string; viewer: boolean; busy: boolean; onApply: (c: Choices) => void }) {
    const [picks, setPicks] = useState<Record<string, string>>({});
    const DROP = "drop";
    const n = (d: string) => dayOf(startDate, d) + 1;
    const outcome = (c: Cut) => c.to ?? DROP;
    const changed = cuts.filter((c) => (picks[c.placeId] ?? outcome(c)) !== outcome(c));
    return (
        <div className="live-cuts">
            <p className="live-cuts-title">Moved or left out</p>
            <ul>
                {cuts.map((c) => (
                    <li key={c.placeId}>
                        <span>
                            <b>{c.name}</b> {c.to ? `moves from day ${n(c.from)} to day ${n(c.to)}` : `is left out of the trip (was day ${n(c.from)})`}
                        </span>
                        {!viewer && (
                            <select
                                aria-label={`what to do with ${c.name}`}
                                className={(picks[c.placeId] ?? outcome(c)) !== outcome(c) ? "is-changed" : undefined}
                                value={picks[c.placeId] ?? outcome(c)} disabled={busy} onChange={(e) => setPicks({ ...picks, [c.placeId]: e.target.value })}>
                                {days.map((d) => (
                                    <option key={d} value={d}>
                                        {d === c.from ? "Keep on" : "Move to"} day {n(d)}
                                        {d === today ? " (today)" : ""}
                                    </option>
                                ))}
                                <option value={DROP}>Leave it out of the trip</option>
                            </select>
                        )}
                    </li>
                ))}
            </ul>
            {changed.length > 0 && (
                <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={() => onApply(Object.fromEntries(changed.map((c) => [c.placeId, picks[c.placeId] === DROP ? null : picks[c.placeId]])))}>
                    Re-plan with my {changed.length === 1 ? "change" : `${changed.length} changes`}
                </button>
            )}
        </div>
    );
}
