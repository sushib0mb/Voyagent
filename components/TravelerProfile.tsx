"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { failureText, readJson } from "@/components/planClient";
import type { TravelerProfile as Profile } from "@/lib/profile";
import { authedFetch, savingAvailable } from "@/lib/supabase/browser";

// what Voyagent has learned from the traveler's own saved trips (lib/profile.ts): a short summary on the Profile page
// (`TravelerSummary`) and everything behind it on /account/learned (`TravelerDetails`). read only; nothing here calls
// Claude

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const titleCase = (city: string) => city.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
const longDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function useProfile() {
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
    return { profile, error };
}

// the loading, error and no-accounts states both views share; null once there is a profile to show
function Waiting({ profile, error }: { profile: Profile | null; error: string | null }) {
    if (!savingAvailable) return <p>Accounts are not set up on this server, so there are no saved trips to learn from.</p>;
    if (error) return <p className="error">{error}</p>;
    if (!profile) return <p className="muted">Reading your trips...</p>;
    return null;
}

function Nothing({ profile }: { profile: Profile }) {
    return (
        <p className="muted">
            Nothing yet{profile.trips ? ` from ${plural(profile.trips, "trip")}` : ""}. A line shows here once a pattern repeats, such as removing churches on two
            trips.
        </p>
    );
}

export function TravelerSummary() {
    const { profile, error } = useProfile();
    if (!profile) return <Waiting profile={profile} error={error} />;
    const rows = [
        ["Likes", profile.summary.likes],
        ["Skips", profile.summary.skips],
        ["Habits", profile.summary.habits],
    ].filter(([, words]) => words.length) as [string, string[]][];
    return (
        <>
            {rows.length ? (
                <dl className="traveler-summary">
                    {rows.map(([label, words]) => (
                        <div key={label}>
                            <dt>{label}</dt>
                            <dd>{words.join(", ")}</dd>
                        </div>
                    ))}
                </dl>
            ) : (
                <Nothing profile={profile} />
            )}
            {profile.trips > 0 && (
                <p>
                    <Link href="/account/learned" className="traveler-more">
                        See everything Voyagent knows
                    </Link>
                </p>
            )}
        </>
    );
}

export function TravelerDetails() {
    const { profile, error } = useProfile();
    if (!profile) return <Waiting profile={profile} error={error} />;
    const seen = Object.entries(profile.visited);
    return (
        <>
            <section className="profile-section" aria-labelledby="learned-lines">
                <h2 id="learned-lines">What the planner reads</h2>
                <div className="profile-body">
                    {profile.lines.length ? (
                        <>
                            <p>
                                Learned from {plural(profile.trips, "trip")}. These lines go with each new trip you plan, on the website or through your agent, as background
                                that your request overrides.
                            </p>
                            <ul className="traveler-lines">
                                {profile.lines.map((l) => (
                                    <li key={l}>{l}</li>
                                ))}
                            </ul>
                        </>
                    ) : (
                        <Nothing profile={profile} />
                    )}
                </div>
            </section>

            <section className="profile-section" aria-labelledby="learned-words">
                <h2 id="learned-words">In your own words</h2>
                <div className="profile-body">
                    <p>
                        What you asked for on the trip form, the changes you typed and the reasons your agent passed along with its edits, sorted into kinds of
                        thing.
                    </p>
                    {(profile.topics.more.length > 0 || profile.topics.less.length > 0) && (
                        <dl className="traveler-summary">
                            {profile.topics.more.length > 0 && (
                                <div>
                                    <dt>More of</dt>
                                    <dd>{profile.topics.more.map((t) => t.topic).join(", ")}</dd>
                                </div>
                            )}
                            {profile.topics.less.length > 0 && (
                                <div>
                                    <dt>Less of</dt>
                                    <dd>{profile.topics.less.map((t) => t.topic).join(", ")}</dd>
                                </div>
                            )}
                        </dl>
                    )}
                    {profile.asks.length ? (
                        <table className="traveler-table">
                            <thead>
                                <tr>
                                    <th scope="col">When</th>
                                    <th scope="col">What you said</th>
                                    <th scope="col">Trip</th>
                                </tr>
                            </thead>
                            <tbody>
                                {profile.asks.map((a, i) => (
                                    <tr key={`${a.date}-${i}`}>
                                        <td>{longDate(a.date)}</td>
                                        <td>
                                            &ldquo;{a.text}&rdquo; <span className="muted">{a.via === "agent" ? "through your agent" : "typed"}</span>
                                        </td>
                                        <td>{a.trip}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <p className="muted">Nothing yet.</p>
                    )}
                </div>
            </section>

            <section className="profile-section" aria-labelledby="learned-kinds">
                <h2 id="learned-kinds">Kinds of place</h2>
                <div className="profile-body">
                    <p>
                        &ldquo;Chosen by you&rdquo; counts places you added, moved to another day or kept when a day ran late. The planner&apos;s own picks only count as
                        on your plans.
                    </p>
                    {profile.groups.length ? (
                        <table className="traveler-table traveler-counts">
                            <thead>
                                <tr>
                                    <th scope="col">Kind of place</th>
                                    <th scope="col">On your plans</th>
                                    <th scope="col">Removed</th>
                                    <th scope="col">Chosen by you</th>
                                </tr>
                            </thead>
                            <tbody>
                                {profile.groups.map((g) => (
                                    <tr key={g.group}>
                                        <th scope="row">{g.group}</th>
                                        <td>{g.planned}</td>
                                        <td>{g.removed}</td>
                                        <td>{g.chosen}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <p className="muted">Nothing yet.</p>
                    )}
                </div>
            </section>

            <section className="profile-section" aria-labelledby="learned-visited">
                <h2 id="learned-visited">Places you have been</h2>
                <div className="profile-body">
                    <p>From trips that are over. A trip back to the same city leans toward places you have not seen, unless you ask for them.</p>
                    {seen.length ? (
                        seen.map(([city, names]) => (
                            <details key={city} className="traveler-visited">
                                <summary>
                                    {titleCase(city)} <span className="muted">{plural(names.length, "sight")}</span>
                                </summary>
                                <p>{names.join(", ")}</p>
                            </details>
                        ))
                    ) : (
                        <p className="muted">No trips that are over yet.</p>
                    )}
                </div>
            </section>

            <section className="profile-section" aria-labelledby="learned-how">
                <h2 id="learned-how">How it works</h2>
                <div className="profile-body">
                    <p>
                        Nothing is stored apart from your trips: this is worked out from them each time, by counting, with no AI involved. A line is only written when a
                        pattern repeats, so one odd removal never becomes &ldquo;dislikes museums&rdquo;. Delete a trip and what it taught goes with it.
                    </p>
                </div>
            </section>
        </>
    );
}
