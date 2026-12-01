"use client";

import Link from "next/link";
import { useState } from "react";
import { statusText } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";

// my saved trips: open, delete, or start a new one
export default function TripsPage() {
    const saved = useSavedTrips();
    const [error, setError] = useState<string | null>(null);

    function deleteTrip(id: string, title: string) {
        if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) return;
        saved.remove(id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    }

    return (
        <section>
            <h1>My trips</h1>
            <p>
                <Link href="/trips/new">New trip</Link>
            </p>
            {!saved.available ? (
                <p>{statusText(saved.status)}</p>
            ) : (
                <>
                    {(saved.status.kind === "error" || error) && <p className="alert">{error ?? statusText(saved.status)}</p>}
                    {saved.trips.length === 0 ? (
                        <p>
                            No saved trips yet. <Link href="/try">Try a sample trip</Link>.
                        </p>
                    ) : (
                        <ul className="trip-list">
                            {saved.trips.map((t) => (
                                <li key={t.id}>
                                    <Link href={`/trips/${t.id}`}>{t.title}</Link> ({t.nights + 1} days, from {t.startDate}, updated{" "}
                                    {new Date(t.updatedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}){" "}
                                    <button type="button" onClick={() => deleteTrip(t.id, t.title)}>
                                        delete
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
        </section>
    );
}
