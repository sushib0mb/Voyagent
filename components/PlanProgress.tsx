"use client";

import { useEffect, useRef, useState } from "react";

// the planner's log, read into the five steps a plan goes through. each pattern matches lines the planner already
// writes (lib/planner.ts, lib/planSession.ts, lib/trip.ts, lib/verify.ts); a line that matches none keeps the step
const STEPS = [
    { name: "Find places", note: "the agent searches for sights", match: /^(agent:|web search)/ },
    { name: "Arrange days", note: "a scheduler fits them into days", match: /^(scheduling|scheduled:|editing the trip)/ },
    { name: "Check transit", note: "every leg on real timetables", match: /(real transit|rescheduling with|rechecking after)/ },
    { name: "Pick restaurants", note: "meals near the day's sights", match: /^(finding restaurants|meals chosen|picked \d+ nearby restaurant)/ },
    { name: "Save", note: "your trip, ready to edit", match: /^saving the trip/ },
];

const isError = (line: string) => line.startsWith("error:") || line.includes("could not be saved");

function clock(ms: number) {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

interface Props {
    log: string[];
    running: boolean;
    startedAt: number | null;
    onStop: () => void;
}

// what the planner is doing while it works: the steps lit as it reaches them, the agent's latest words, the time
// so far, and the full log folded underneath
export default function PlanProgress({ log, running, startedAt, onStop }: Props) {
    const [now, setNow] = useState(() => Date.now());
    const panel = useRef<HTMLElement>(null);

    useEffect(() => {
        if (!running) return;
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [running]);

    // bring the panel into view when planning starts; the form is above it and may fill the screen
    useEffect(() => {
        panel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, []);

    let current = 0;
    const reached = new Set<number>([0]);
    for (const line of log) {
        const i = STEPS.findIndex((s) => s.match.test(line));
        if (i >= 0) {
            current = i;
            reached.add(i);
        }
    }
    const said = [...log].reverse().find((l) => l.startsWith("agent: "))?.slice(7);
    const errors = log.filter(isError);
    const stopped = !running && (errors.length > 0 || log[log.length - 1] === "stopped");

    return (
        <section className="plan-progress" ref={panel} aria-label="planning progress">
            <div className="plan-progress-head">
                <h2>{running ? "Planning your trip" : stopped ? "Planning stopped" : "Planned"}</h2>
                {startedAt && <span className="plan-progress-clock">{clock(Math.max(0, now - startedAt))}</span>}
                {running && (
                    <button type="button" className="plan-progress-stop" onClick={onStop}>
                        Stop planning
                    </button>
                )}
            </div>

            <ol className="plan-steps">
                {STEPS.map((s, i) => {
                    const state = i === current && running ? "is-active" : i === current && stopped ? "is-failed" : reached.has(i) ? "is-done" : "";
                    return (
                        <li key={s.name} className={state} aria-current={state === "is-active" ? "step" : undefined}>
                            <span className="plan-step-mark" aria-hidden="true">
                                {state === "is-done" && (
                                    <svg viewBox="0 0 12 12">
                                        <path d="M2.5 6.2l2.4 2.4 4.6-5" />
                                    </svg>
                                )}
                            </span>
                            <span className="plan-step-name">{s.name}</span>
                            <span className="plan-step-note">{s.note}</span>
                        </li>
                    );
                })}
            </ol>

            {said && running && <p className="plan-said">{said}</p>}
            {errors.length > 0 && (
                <p className="alert" role="alert">
                    {errors[errors.length - 1]}
                </p>
            )}

            <details className="plan-log">
                <summary>Planner log ({log.length} lines)</summary>
                {/* stays scrolled to the newest line */}
                <pre className="log" ref={(el) => el?.scrollTo(0, el.scrollHeight)}>
                    {log.join("\n")}
                </pre>
            </details>
        </section>
    );
}
