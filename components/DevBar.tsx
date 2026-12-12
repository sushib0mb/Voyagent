"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { addExpense, listExpenses } from "@/components/moneyClient";
import { readJson } from "@/components/planClient";
import { addPerson, listPeople, tripHead } from "@/components/shareClient";
import { sampleSpending } from "@/lib/demoSpending";
import type { Trip } from "@/lib/store";
import { authedFetch } from "@/lib/supabase/browser";
import { devBuild, devToolsHidden, devToolsOn, onDemo, onDevTools, onPretendToday, PLAY_HASH, pretendTime, pretendToday, setDevToolsHidden, setPretendTime, setPretendToday, stopPlaying } from "@/lib/devClock";
import { addDays } from "@/lib/time";

// development only, for building and presenting: a small yellow pull tab on every page, fixed on the right edge of
// the screen above the bottom corner, in the dev yellow so it never passes for part of the app. it reads "Dev", or
// "Dev · Dec 4 11:30" while the clock is faked. clicking it opens a drawer that sets the pretend date (on a trip's
// pages a pick of the trip's days: a week before, each day, the day after, so the tab turns from Prepare to Today to
// Wrap up; elsewhere any date) and the time of day, resets both to the real ones, links to /dev and, on the trip's
// Prepare/Today page, turns "Play the trip" on and off.
// the drawer starts folded; open or folded is remembered in this browser. Escape, ×, a click elsewhere on the page or
// pressing Play the trip folds it, so it never stays over the map; the player (components/TodayLive.tsx) stays. on a trip's pages it also adds sample spending
// (lib/demoSpending.ts) for Money and People. never shown in production, except in demo mode (/demo, lib/devClock.ts)

const onHash = (f: () => void) => {
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
};
const readPlay = () => window.location.hash === PLAY_HASH;

const shortDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const tabDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export default function DevBar() {
    const path = usePathname();
    const router = useRouter();
    const today = useSyncExternalStore(onPretendToday, pretendToday, () => null);
    const time = useSyncExternalStore(onPretendToday, pretendTime, () => null);
    const hidden = useSyncExternalStore(onDevTools, devToolsHidden, () => true);
    const play = useSyncExternalStore(onHash, readPlay, () => false);
    const tools = useSyncExternalStore(onDemo, devToolsOn, () => devBuild);
    // a trip's pages (not the new trip form): the trip's days to pick from
    const tripId = path.match(/^\/trips\/([^/]+)(?:\/|$)/)?.[1] ?? null;
    const onTrip = tripId !== null && tripId !== "new";
    const onPrepare = onTrip && /^\/trips\/[^/]+\/prepare$/.test(path);
    const [dates, setDates] = useState<{ id: string; startDate: string; nights: number } | null>(null);
    const [filling, setFilling] = useState<string | null>(null);
    const panelId = useId();
    const tabRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLElement>(null);
    // focus moves only when the person opens or folds the drawer, not when a page loads with it open
    const moved = useRef(false);

    useEffect(() => {
        if (!tools || !onTrip || !tripId) return;
        let live = true;
        tripHead(tripId)
            .then((h) => live && h.startDate && setDates({ id: tripId, startDate: h.startDate, nights: h.nights }))
            .catch(() => undefined);
        return () => {
            live = false;
        };
    }, [tripId, onTrip, tools]);

    useEffect(() => {
        if (!moved.current) return;
        moved.current = false;
        if (hidden) tabRef.current?.focus();
        else (panelRef.current?.querySelector<HTMLElement>("select, input") ?? panelRef.current)?.focus();
    }, [hidden]);

    // Escape folds the drawer, and so does a click anywhere else on the page, so it never stays over the map
    const dock = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (hidden) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape") return;
            moved.current = true;
            setDevToolsHidden(true);
        };
        const onPoint = (e: PointerEvent) => {
            if (e.target instanceof Node && !dock.current?.contains(e.target)) setDevToolsHidden(true);
        };
        document.addEventListener("keydown", onKey);
        document.addEventListener("pointerdown", onPoint);
        return () => {
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("pointerdown", onPoint);
        };
    }, [hidden]);

    if (!tools) return null;

    const toggle = (hide: boolean) => {
        moved.current = true;
        setDevToolsHidden(hide);
    };

    const faked = [today && tabDate(today), time].filter(Boolean).join(" ");

    // the tab follows a new date by itself
    const pretend = (date: string | null) => setPretendToday(date);

    const trip = onTrip && dates?.id === tripId ? dates : null;
    const choices = trip
        ? [
              { date: addDays(trip.startDate, -7), label: "A week before the trip" },
              ...Array.from({ length: trip.nights + 1 }, (_, i) => ({ date: addDays(trip.startDate, i), label: `Day ${i + 1}, ${shortDate(addDays(trip.startDate, i))}` })),
              { date: addDays(trip.startDate, trip.nights + 1), label: "The day after the trip" },
          ]
        : [];
    if (today && !choices.some((c) => c.date === today)) choices.unshift({ date: today, label: shortDate(today) });

    // the player has its own controls on the page, so the drawer folds out of the way of the map
    const togglePlay = () => {
        if (play) stopPlaying();
        else {
            window.location.hash = PLAY_HASH;
            setDevToolsHidden(true);
        }
    };

    // Sam on the trip and the plan's spending up to the pretend date (the whole trip without one), then Money
    const fillSpending = async () => {
        if (!tripId) return;
        setFilling("adding...");
        try {
            if ((await listExpenses(tripId)).length) throw new Error("this trip already has spending");
            const trip = await readJson<Trip>(await authedFetch(`/api/trips/${encodeURIComponent(tripId)}`));
            let folks = await listPeople(tripId);
            if (folks.length < 2) folks = [...folks, await addPerson(tripId, "Sam")];
            // a few at a time: one by one takes half a minute
            const all = sampleSpending(trip, folks, today ?? undefined);
            for (let i = 0; i < all.length; i += 6) await Promise.all(all.slice(i, i + 6).map((e) => addExpense(tripId, e)));
            setFilling(null);
            router.push(`/trips/${tripId}/expenses`);
            router.refresh();
        } catch (e) {
            setFilling(e instanceof Error ? e.message : String(e));
        }
    };

    const reset = () => {
        setPretendToday(null);
        setPretendTime(null);
    };

    return (
        <div className="dev-bar-dock" ref={dock}>
            <section ref={panelRef} id={panelId} className="dev-bar" aria-label="developer tools" hidden={hidden}>
                <div className="dev-bar-head">
                    <strong className="dev-bar-title">Developer tools</strong>
                    <button type="button" className="dev-bar-hide" onClick={() => toggle(true)} aria-label="close developer tools" title="Close">
                        ×
                    </button>
                </div>
                <label>
                    Pretend today is
                    {trip ? (
                        <select value={today ?? ""} onChange={(e) => pretend(e.target.value || null)}>
                            <option value="">the real date</option>
                            {choices.map((c) => (
                                <option key={c.date} value={c.date}>
                                    {c.label}
                                </option>
                            ))}
                        </select>
                    ) : (
                        <input type="date" value={today ?? ""} onChange={(e) => pretend(e.target.value || null)} />
                    )}
                </label>
                <label>
                    at the time
                    <input type="time" value={time ?? ""} onChange={(e) => setPretendTime(e.target.value || null)} aria-describedby={`${panelId}-zone`} />
                </label>
                <p id={`${panelId}-zone`} className="dev-bar-note">
                    The time is in the trip&apos;s own time zone.
                </p>
                <div className="dev-bar-actions">
                    <button type="button" className="dev-bar-reset" onClick={reset} disabled={!today && !time}>
                        Use the real date and time
                    </button>
                    {onPrepare && (
                        <button type="button" className="dev-bar-play" aria-pressed={play} onClick={togglePlay}>
                            Play the trip
                        </button>
                    )}
                </div>
                {onTrip && (
                    <div className="dev-bar-actions">
                        <button type="button" className="dev-bar-reset" onClick={() => void fillSpending()} disabled={filling === "adding..."}>
                            Add sample spending
                        </button>
                        {filling && <span className="dev-bar-note">{filling}</span>}
                    </div>
                )}
                <Link href="/dev" className="dev-bar-link">
                    All developer shortcuts on /dev
                </Link>
            </section>
            <button ref={tabRef} type="button" className="dev-bar-tab" aria-expanded={!hidden} aria-controls={panelId} onClick={() => toggle(!hidden)} title={hidden ? "Open developer tools" : "Close developer tools"}>
                Dev{faked && <span className="dev-bar-faked"> · {faked}</span>}
                <span className="visually-hidden">{hidden ? ", open developer tools" : ", close developer tools"}</span>
            </button>
        </div>
    );
}
