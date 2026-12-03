"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { failureText } from "@/components/planClient";
import { tripFacts } from "@/components/shareClient";
import { isOpen, phaseView, withTicks, type CheckItem, type TripFacts, type TripTab } from "@/lib/prepare";
import { onPretendToday, pretendToday } from "@/lib/devClock";
import { savingAvailable } from "@/lib/supabase/browser";
import TodayLive from "./TodayLive";
import { remember, remembered } from "./tabCache";
import TripMissing, { isMissing, MISSING } from "./TripMissing";
import { announceHash } from "./announceHash";

// the tab that follows the trip: getting ready before it, the day at hand during it, wrapping up after it
// (lib/prepare.ts, phaseView). each item links to where it is done; the before-trip help's lines (bookings,
// entry, packing) are ticked off here, and the ticks are kept in this browser

const TAB_NAMES: Record<TripTab, string> = { plan: "Plan", prepare: "Prepare", money: "Money", people: "People" };

// the traveler's ticks for one trip, in this browser only (a per-person list: what I packed is not what you packed)
const TICKS = (id: string) => `voyagent.ticks.${id}`;
const TICKS_EVENT = "voyagent-ticks";

function readTicks(id: string): string {
    try {
        return window.localStorage.getItem(TICKS(id)) ?? "[]";
    } catch {
        return "[]";
    }
}

function writeTicks(id: string, ticks: Set<string>) {
    try {
        window.localStorage.setItem(TICKS(id), JSON.stringify([...ticks]));
    } catch {
        // storage blocked: the tick lasts until the page is left
    }
    window.dispatchEvent(new Event(TICKS_EVENT));
}

function onTicks(f: () => void) {
    window.addEventListener(TICKS_EVENT, f);
    window.addEventListener("storage", f);
    return () => {
        window.removeEventListener(TICKS_EVENT, f);
        window.removeEventListener("storage", f);
    };
}

function parseTicks(raw: string): Set<string> {
    try {
        const v: unknown = JSON.parse(raw);
        return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    } catch {
        return new Set();
    }
}

export default function Prepare({ id }: { id: string }) {
    const [facts, setFacts] = useState<TripFacts | null>(() => remembered<TripFacts>(`facts:${id}`) ?? null);
    const [error, setError] = useState<string | null>(null);
    const raw = useSyncExternalStore(onTicks, () => readTicks(id), () => "[]");
    const ticked = useMemo(() => parseTicks(raw), [raw]);
    // in development the dev box's pretend date reads the trip again, so the tab turns from Prepare to Today at once
    const pretend = useSyncExternalStore(onPretendToday, pretendToday, () => null);

    useEffect(() => {
        if (!savingAvailable) return;
        let live = true;
        tripFacts(id)
            .then((f) => {
                remember(`facts:${id}`, f);
                if (live) setFacts(f);
            })
            .catch((e: unknown) => live && setError(isMissing(e) ? MISSING : failureText(e).replace(/^error: /, "")));
        return () => {
            live = false;
        };
    }, [id, pretend]);

    if (error === MISSING) return <TripMissing />;
    if (error) return <p className="alert">Could not load the checklist: {error}</p>;
    if (!facts) return <p className="muted">Loading the checklist...</p>;

    const view = phaseView(facts);
    const items = withTicks(view.items, ticked);
    const todo = items.filter((i) => !i.info);
    const open = todo.filter(isOpen).length;
    const hrefs: Record<TripTab, string> = { plan: `/trips/${id}`, prepare: `/trips/${id}/prepare`, money: `/trips/${id}/expenses`, people: `/trips/${id}/people` };

    const toggle = (check: string) => {
        const next = new Set(ticked);
        if (next.has(check)) next.delete(check);
        else next.add(check);
        writeTicks(id, next);
    };

    // open items link to where they are done; a done one with a place of its own (flights) can be changed. lines
    // ticked here, and information, need no link
    const link = (item: CheckItem) => !item.info && item.tab !== "prepare" && (item.checks ? !item.done : !item.done || item.anchor);

    // three groups: what is still to do, what is settled, and beside them the lists to read or tick through at
    // leisure (packing, good to know)
    const aside = (i: CheckItem) => i.info || i.id === "packing";
    const groups = [
        { key: "todo", title: "To do", items: items.filter((i) => !aside(i) && !i.done) },
        // the packing list first, then good to know
        { key: "side", title: "Packing and local info", items: items.filter(aside).sort((a, b) => Number(b.id === "packing") - Number(a.id === "packing")) },
        { key: "done", title: "Done", items: items.filter((i) => !aside(i) && i.done) },
    ].filter((g) => g.items.length);
    const packing = items.find((i) => i.id === "packing");
    const packed = packing?.checks?.filter((c) => ticked.has(c.id)).length ?? 0;

    return (
        <div className={`prepare${groups.some((g) => g.key === "side") ? " has-side" : ""}`}>
            {/* during the trip the day's own heading (TodayLive) is the page's heading */}
            {view.phase !== "during" && (
                <div className="prepare-head">
                    <h2>{view.heading}</h2>
                    {view.phase === "before" && <p className="muted">{open ? `${open} of ${todo.length} still to do` : "Everything here is settled"}</p>}
                </div>
            )}
            {/* during the trip, today's plan as a live timeline (and, in development, "Play the trip" on any phase via #play) */}
            <TodayLive id={id} during={view.phase === "during"} />
            <div className="prepare-groups">
                {groups.map((g) => (
                    <section key={g.key} className={`prepare-group is-${g.key}`}>
                        <h3 className="prepare-group-title">{g.title}</h3>
                        <ol className="prepare-list">{g.items.map(row)}</ol>
                    </section>
                ))}
            </div>
            {view.phase === "before" && <p className="muted prepare-note">Ticks are kept in this browser. Entry rules, tipping and the like are general guidance: check official sites before you go.</p>}
        </div>
    );

    function row(item: CheckItem) {
        return (
            <li key={item.id} className={item.info ? "is-info" : item.done ? "is-done" : undefined}>
                <span className="prepare-mark" aria-label={item.info ? "good to know" : item.done ? "done" : "to do"}>
                    {item.info ? "i" : item.done ? "✓" : ""}
                </span>
                <div className="prepare-body">
                    <p className="prepare-title">
                        {item.title}
                        {item.id === "packing" && item.checks && <span className="prepare-count">{packed} of {item.checks.length} packed</span>}
                    </p>
                    {item.detail && <p className="prepare-detail">{item.detail}</p>}
                    {item.lines && (
                        <ul className="prepare-lines">
                            {item.lines.map((l) => (
                                <li key={l}>{l}</li>
                            ))}
                        </ul>
                    )}
                    {item.checks && (
                        <ul className="prepare-checks">
                            {item.checks.map((c) => (
                                <li key={c.id}>
                                    <label>
                                        <input type="checkbox" checked={ticked.has(c.id)} onChange={() => toggle(c.id)} /> <span>{c.text}</span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                {link(item) && (
                    <Link href={`${hrefs[item.tab]}${item.anchor ? `#${item.anchor}` : ""}`} className="prepare-go" onClick={(e) => announceHash(e.currentTarget.href)}>
                        {item.done ? "Change" : `${TAB_NAMES[item.tab]} →`}
                    </Link>
                )}
            </li>
        );
    }
}
