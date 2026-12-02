"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { tripHead } from "@/components/shareClient";
import { devClockAvailable, devToolsHidden, onDevTools, onPretendToday, PLAY_HASH, pretendTime, pretendToday, setDevToolsHidden, setPretendTime, setPretendToday } from "@/lib/devClock";
import { addDays } from "@/lib/time";

// development only, for building and presenting: a box floating over the page under the nav, top right, in the dev
// yellow so it never passes for part of the app. it sets the pretend date (on a trip: a week before, each day, the day after, so the
// trip's tab turns from Prepare to Today to Wrap up) and the time of day, and turns "Play the trip" on and off.
// the × folds it to a small tab (and hides the player with it), remembered in this browser. never shown in production

const onHash = (f: () => void) => {
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
};
const readPlay = () => window.location.hash === PLAY_HASH;

const shortDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export default function DevBar() {
    const path = usePathname();
    const router = useRouter();
    const today = useSyncExternalStore(onPretendToday, pretendToday, () => null);
    const time = useSyncExternalStore(onPretendToday, pretendTime, () => null);
    const hidden = useSyncExternalStore(onDevTools, devToolsHidden, () => false);
    const play = useSyncExternalStore(onHash, readPlay, () => false);
    const id = path.match(/^\/trips\/([^/]+)/)?.[1];
    const tripId = id && id !== "new" ? id : null;
    const [dates, setDates] = useState<{ id: string; startDate: string; nights: number } | null>(null);

    useEffect(() => {
        if (!devClockAvailable || !tripId) return;
        let live = true;
        tripHead(tripId)
            .then((h) => live && h.startDate && setDates({ id: tripId, startDate: h.startDate, nights: h.nights }))
            .catch(() => undefined);
        return () => {
            live = false;
        };
    }, [tripId]);

    if (!devClockAvailable) return null;
    if (hidden) {
        return (
            <div className="dev-bar-row">
                <button type="button" className="dev-bar-show" onClick={() => setDevToolsHidden(false)}>
                    Developer tools
                </button>
            </div>
        );
    }

    // the Prepare and Today tab follows a new date by itself; other pages read the date once, so they reload
    const pretend = (date: string | null) => {
        setPretendToday(date);
        if (!path.endsWith("/prepare")) window.location.reload();
    };

    const trip = tripId && dates?.id === tripId ? dates : null;
    const choices = trip
        ? [
              { date: addDays(trip.startDate, -7), label: "A week before the trip" },
              ...Array.from({ length: trip.nights + 1 }, (_, i) => ({ date: addDays(trip.startDate, i), label: `Day ${i + 1}, ${shortDate(addDays(trip.startDate, i))}` })),
              { date: addDays(trip.startDate, trip.nights + 1), label: "The day after the trip" },
          ]
        : [];
    if (today && !choices.some((c) => c.date === today)) choices.unshift({ date: today, label: shortDate(today) });

    const togglePlay = () => {
        if (play) {
            window.history.replaceState(null, "", window.location.pathname + window.location.search);
            window.dispatchEvent(new HashChangeEvent("hashchange"));
        } else if (path === `/trips/${tripId}/prepare`) {
            window.location.hash = PLAY_HASH;
        } else {
            router.push(`/trips/${tripId}/prepare${PLAY_HASH}`);
        }
    };

    return (
        <div className="dev-bar-row">
            <section className="dev-bar" aria-label="developer tools">
                <strong className="dev-bar-title">Developer tools</strong>
                <label>
                    Pretend today is{" "}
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
                {tripId && (
                    <label>
                        at <input type="time" value={time ?? ""} onChange={(e) => setPretendTime(e.target.value || null)} aria-label="pretend time of day, trip time" />
                    </label>
                )}
                {tripId && (
                    <button type="button" className="dev-bar-play" aria-pressed={play} onClick={togglePlay}>
                        Play the trip
                    </button>
                )}
                <button type="button" className="dev-bar-hide" onClick={() => setDevToolsHidden(true)} aria-label="hide developer tools" title="Hide">
                    ×
                </button>
            </section>
        </div>
    );
}
