"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { photoFor, unsplash } from "@/components/cityPhotos";
import { statusText } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { clockNow } from "@/lib/devClock";
import { addDays } from "@/lib/time";
import { tripDates, tripName } from "@/lib/tripName";
import type { TripSummary } from "@/lib/store";

// today as yyyy-mm-dd in the browser's own time zone, to split trips still to come from those already over
// (development may pretend another date, lib/devClock.ts)
function today() {
    const d = clockNow();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// one saved trip as a postcard: the destination's photo, the name, the dates. the whole card opens the trip; the
// delete button sits above that link. a trip that is over opens on its money (recap and settle-up), the rest on the plan
function TripCard({ trip, over, onDelete }: { trip: TripSummary; over?: boolean; onDelete?: () => void }) {
    const photo = photoFor(trip.destination || trip.title);
    const days = trip.nights + 1;
    return (
        <li className="trip-card">
            <div className="trip-card-photo">
                <Image loader={unsplash} src={photo.photo} alt="" fill sizes="(max-width: 640px) 100vw, (max-width: 1100px) 50vw, 33vw" style={{ objectFit: "cover", objectPosition: photo.focus }} />
            </div>
            <div className="trip-card-body">
                <h2>
                    <Link href={over ? `/trips/${trip.id}/expenses` : `/trips/${trip.id}`} className="trip-card-link">
                        {tripName(trip.title)}
                    </Link>
                </h2>
                <p className="trip-card-dates">
                    {tripDates(trip.startDate, trip.nights) || "no dates yet"}
                    <span>
                        {days} day{days === 1 ? "" : "s"}
                    </span>
                </p>
                <p className="trip-card-foot">
                    <span>Edited {new Date(trip.updatedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
                    {onDelete ? (
                        <button type="button" className="trip-card-delete" onClick={onDelete}>
                            Delete
                        </button>
                    ) : (
                        <span className="trip-card-shared">Shared with you</span>
                    )}
                </p>
            </div>
        </li>
    );
}

// my saved trips: open, delete, or start a new one
export default function TripsPage() {
    const saved = useSavedTrips();
    const [error, setError] = useState<string | null>(null);

    function deleteTrip(id: string, title: string) {
        if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) return;
        saved.remove(id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    }

    // trips still to come first, soonest at the front; then the ones that are over, latest first
    // only read once trips have loaded in the browser, so the prerendered page never depends on the clock
    const now = saved.trips.length > 0 ? today() : "";
    const ends = (t: TripSummary) => (t.startDate ? addDays(t.startDate, t.nights) : "");
    const ahead = saved.trips.filter((t) => !t.startDate || ends(t) >= now).sort((a, b) => a.startDate.localeCompare(b.startDate));
    const past = saved.trips.filter((t) => t.startDate && ends(t) < now).sort((a, b) => b.startDate.localeCompare(a.startDate));
    const grid = (trips: TripSummary[]) => (
        <ul className="trip-cards">
            {trips.map((t) => (
                <TripCard key={t.id} trip={t} over={trips === past} onDelete={() => deleteTrip(t.id, tripName(t.title))} />
            ))}
        </ul>
    );

    return (
        <section className="my-trips">
            <header className="my-trips-head">
                <h1>My trips</h1>
                <Link href="/trips/new" className="btn-primary my-trips-new">
                    New trip
                </Link>
            </header>
            {!saved.available ? (
                <p className="muted">{statusText(saved.status)}</p>
            ) : (
                <>
                    {(saved.status.kind === "error" || error) && <p className="alert">{error ?? statusText(saved.status)}</p>}
                    {!saved.loaded ? (
                        // placeholder postcards in the shape of the real ones, shimmering until the list arrives
                        <div role="status" aria-live="polite">
                            <span className="visually-hidden">Loading your trips…</span>
                            <ul className="trip-cards" aria-hidden="true">
                                {[0, 1, 2].map((i) => (
                                    <li key={i} className="trip-card trip-card--loading">
                                        <div className="trip-card-photo" />
                                        <div className="trip-card-body">
                                            <span className="skeleton skeleton--title" />
                                            <span className="skeleton skeleton--line" />
                                            <span className="skeleton skeleton--short" />
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ) : saved.trips.length === 0 && saved.shared.length === 0 ? (
                        <div className="my-trips-empty">
                            <h2>No trips yet.</h2>
                            <p>Plan one from a city and your dates. It takes a few minutes, and every leg is checked before you see it.</p>
                            <p className="my-trips-empty-actions">
                                <Link href="/trips/new" className="btn-primary">
                                    Start a trip
                                </Link>
                            </p>
                        </div>
                    ) : (
                        <>
                            {ahead.length > 0 && (
                                <>
                                    {past.length > 0 && <h2 className="my-trips-group">Coming up</h2>}
                                    {grid(ahead)}
                                </>
                            )}
                            {past.length > 0 && (
                                <>
                                    <h2 className="my-trips-group">Past trips</h2>
                                    {grid(past)}
                                </>
                            )}
                            {saved.shared.length > 0 && (
                                <>
                                    <h2 className="my-trips-group">Shared with you</h2>
                                    <ul className="trip-cards">
                                        {saved.shared.map((t) => (
                                            <TripCard key={t.id} trip={t} />
                                        ))}
                                    </ul>
                                </>
                            )}
                        </>
                    )}
                </>
            )}
        </section>
    );
}
