"use client";

import { useEffect, useState } from "react";
import { failureText, readJson } from "@/components/planClient";
import type { TravelerProfile as Profile } from "@/lib/profile";
import { authedFetch, savingAvailable } from "@/lib/supabase/browser";

// the Profile page's "What Voyagent knows about you": the lines the planner reads with each new trip, learned from
// the traveler's own saved trips (what they removed, kept as must-sees, slowed down or ran late on), and the counts
// behind them. read only for now; nothing here calls Claude

export default function TravelerProfile() {
    const [profile, setProfile] = useState<Profile | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!savingAvailable) return;
        let live = true;
        authedFetch("/api/profile")
            .then((res) => readJson<Profile>(res))
            .then((p) => live && setProfile(p))
            .catch((e: unknown) => live && setError(failureText(e)));
        return () => {
            live = false;
        };
    }, []);

    if (!savingAvailable) return <p>Accounts are not set up on this server, so there are no saved trips to learn from.</p>;
    if (error) return <p className="error">{error}</p>;
    if (!profile) return <p className="muted">Reading your trips...</p>;

    const seen = Object.entries(profile.visited);
    return (
        <>
            <p>
                Each new trip starts from what your earlier ones show: the places you removed, the ones you kept when a day ran late, the days you slowed down.
                It is background only: what you ask for on a trip always wins.
            </p>
            {profile.lines.length ? (
                <>
                    <p className="muted">
                        Learned from {profile.trips} trip{profile.trips === 1 ? "" : "s"}:
                    </p>
                    <ul className="traveler-lines">
                        {profile.lines.map((l) => (
                            <li key={l}>{l}</li>
                        ))}
                    </ul>
                </>
            ) : (
                <p className="muted">
                    Nothing yet{profile.trips ? ` from ${profile.trips} trip${profile.trips === 1 ? "" : "s"}` : ""}. It takes a pattern across a few places or trips, such as
                    removing churches twice, before a line shows here.
                </p>
            )}
            {seen.length > 0 && (
                <p className="muted">
                    Places you have been: {seen.map(([city, names]) => `${city[0].toUpperCase()}${city.slice(1)} (${names.length} sights)`).join(", ")}. A trip back skips what you already saw unless you ask for it.
                </p>
            )}
            {profile.groups.length > 0 && (
                <details className="traveler-counts">
                    <summary>The counts behind it</summary>
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">Kind of place</th>
                                <th scope="col">On your plans</th>
                                <th scope="col">Removed</th>
                                <th scope="col">Must-sees</th>
                            </tr>
                        </thead>
                        <tbody>
                            {profile.groups.map((g) => (
                                <tr key={g.group}>
                                    <th scope="row">{g.group}</th>
                                    <td>{g.planned}</td>
                                    <td>{g.removed}</td>
                                    <td>{g.must}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </details>
            )}
        </>
    );
}
