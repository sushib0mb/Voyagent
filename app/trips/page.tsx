"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { photoFor, unsplash } from "@/components/cityPhotos";
import { statusText } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { clockNow } from "@/lib/devClock";
import { addDays, daysBetween } from "@/lib/time";
import { tripDates, tripName } from "@/lib/tripName";
import type { TripSummary } from "@/lib/store";

// today as yyyy-mm-dd in the browser's own time zone, to split trips still to come from those already over
// (development may pretend another date, lib/devClock.ts)
function today() {
    const d = clockNow();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// the trip's first day, set like a departures board: the weekday small beside the date
function departs(date: string) {
    const d = new Date(`${date}T12:00:00Z`);
    const f = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
    return { weekday: f({ weekday: "short" }), date: f({ month: "short", day: "numeric" }) };
}

// where the trip stands today: still ahead, under way (the row in hand, marked yellow) or over, and then settled
// up or not
function status(trip: TripSummary, now: string): { text: string; on?: boolean } {
    if (!trip.startDate) return { text: "No dates yet" };
    if (!now) return { text: "" };
    const until = daysBetween(now, trip.startDate);
    if (until > 1) return { text: `In ${until} days` };
    if (until === 1) return { text: "Tomorrow" };
    const day = 1 - until;
    if (day <= trip.nights + 1) return { text: `Day ${day} of ${trip.nights + 1}`, on: true };
    // a shared trip that is over says whether everyone has settled up (lib/closeTrip.ts)
    if (trip.settle === "settled") return { text: "Over · settled" };
    if (trip.settle === "open" || trip.settle === "waiting") return { text: "Over · not settled" };
    return { text: "Over" };
}

// one trip as a row of the board: departs, destination, length, status. the whole row opens the trip (a trip
// that is over opens on its money, recap and settle-up); the delete button sits above that link
function TripRow({ trip, now, over, onDelete }: { trip: TripSummary; now: string; over?: boolean; onDelete?: () => void }) {
    const days = trip.nights + 1;
    const when = trip.startDate ? departs(trip.startDate) : null;
    const state = status(trip, now);
    return (
        <li className={`board-row${state.on ? " is-on" : ""}`}>
            <p className="board-departs">
                {when ? (
                    <>
                        <span>{when.weekday}</span> {when.date}
                    </>
                ) : (
                    <span>No date</span>
                )}
            </p>
            <div className="board-dest">
                <h3>
                    <Link href={over ? `/trips/${trip.id}/expenses` : `/trips/${trip.id}`} className="board-link">
                        {tripName(trip.title)}
                    </Link>
                    {!onDelete && <span className="trip-card-shared">Shared with you</span>}
                </h3>
                <p>
                    {tripDates(trip.startDate, trip.nights) || "Dates not set"}, edited{" "}
                    {new Date(trip.updatedAt).toLocaleDateString([], { month: "short", day: "numeric" })}
                </p>
            </div>
            <p className="board-length">
                {days} day{days === 1 ? "" : "s"}
            </p>
            <p className="board-status">{state.text}</p>
            <div className="board-actions">
                {onDelete && (
                    <button type="button" className="board-delete" onClick={onDelete}>
                        Delete
                    </button>
                )}
            </div>
        </li>
    );
}

// one saved trip as a postcard: the destination's photo, the name, the dates. the whole card opens the trip; the
// delete button sits above that link. a trip that is over opens on its money (recap and settle-up), the rest on the plan
function TripCard({ trip, now, over, onDelete }: { trip: TripSummary; now: string; over?: boolean; onDelete?: () => void }) {
    const photo = photoFor(trip.destination || trip.title);
    const days = trip.nights + 1;
    const state = status(trip, now);
    return (
        <li className="trip-card">
            <div className="trip-card-photo">
                <Image loader={unsplash} src={photo.photo} alt="" fill sizes="(max-width: 640px) 100vw, (max-width: 1100px) 50vw, 33vw" style={{ objectFit: "cover", objectPosition: photo.focus }} />
                {state.text && <span className={`trip-card-status${state.on ? " is-on" : ""}`}>{state.text}</span>}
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

// list or cards, remembered in this browser
type View = "list" | "cards";
const VIEW_KEY = "voyagent.tripsView";
const VIEW_EVENT = "voyagent-trips-view";

function readView(): View {
    try {
        return window.localStorage.getItem(VIEW_KEY) === "cards" ? "cards" : "list";
    } catch {
        return "list";
    }
}

function setView(view: View) {
    try {
        window.localStorage.setItem(VIEW_KEY, view);
    } catch {
        // storage blocked: the choice lasts until the page is left
    }
    window.dispatchEvent(new Event(VIEW_EVENT));
}

function onView(f: () => void) {
    window.addEventListener(VIEW_EVENT, f);
    return () => window.removeEventListener(VIEW_EVENT, f);
}

// the column heads over each board
function BoardHead() {
    return (
        <li className="board-head" aria-hidden="true">
            <span>Departs</span>
            <span>Destination</span>
            <span>Length</span>
            <span>Status</span>
        </li>
    );
}

// my saved trips: open, delete, or start a new one
export default function TripsPage() {
    const saved = useSavedTrips();
    const [error, setError] = useState<string | null>(null);
    const view = useSyncExternalStore(onView, readView, () => "list" as View);

    function deleteTrip(id: string, title: string) {
        if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) return;
        saved.remove(id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    }

    // trips still to come first, soonest at the front; then the ones that are over, latest first
    // only read once trips have loaded in the browser, so the prerendered page never depends on the clock
    const now = saved.loaded ? today() : "";
    const ends = (t: TripSummary) => (t.startDate ? addDays(t.startDate, t.nights) : "");
    const ahead = saved.trips.filter((t) => !t.startDate || ends(t) >= now).sort((a, b) => a.startDate.localeCompare(b.startDate));
    const past = saved.trips.filter((t) => t.startDate && ends(t) < now).sort((a, b) => b.startDate.localeCompare(a.startDate));
    // shared trips have no delete
    const board = (trips: TripSummary[], mine = true) =>
        view === "cards" ? (
            <ul className="trip-cards">
                {trips.map((t) => (
                    <TripCard key={t.id} trip={t} now={now} over={trips === past} onDelete={mine ? () => deleteTrip(t.id, tripName(t.title)) : undefined} />
                ))}
            </ul>
        ) : (
            <ul className="board">
                <BoardHead />
                {trips.map((t) => (
                    <TripRow key={t.id} trip={t} now={now} over={trips === past} onDelete={mine ? () => deleteTrip(t.id, tripName(t.title)) : undefined} />
                ))}
            </ul>
        );

    return (
        <section className="my-trips">
            <header className="my-trips-head">
                <h1>My trips</h1>
                <div className="my-trips-tools">
                    <div className="segmented my-trips-view" role="radiogroup" aria-label="show trips as">
                        {(["list", "cards"] as const).map((v) => (
                            <label key={v} className={view === v ? "is-on" : undefined} title={v === "list" ? "List" : "Cards"}>
                                <input type="radio" name="trips-view" value={v} checked={view === v} onChange={() => setView(v)} />
                                <svg viewBox="0 0 18 18" aria-hidden="true">
                                    {v === "list" ? (
                                        <path d="M2 4h14M2 9h14M2 14h14" fill="none" stroke="currentColor" strokeWidth="2" />
                                    ) : (
                                        <path d="M2 2h6v6H2zM10 2h6v6h-6zM2 10h6v6H2zM10 10h6v6h-6z" fill="currentColor" />
                                    )}
                                </svg>
                                <span className="visually-hidden">{v === "list" ? "List" : "Cards"}</span>
                            </label>
                        ))}
                    </div>
                    <Link href="/trips/new" className="btn-primary my-trips-new">
                        New trip
                    </Link>
                </div>
            </header>
            {!saved.available ? (
                <p className="muted">{statusText(saved.status)}</p>
            ) : (
                <>
                    {(saved.status.kind === "error" || error) && <p className="alert">{error ?? statusText(saved.status)}</p>}
                    {!saved.loaded ? (
                        // placeholder rows in the shape of the real ones, shimmering until the list arrives
                        <div role="status" aria-live="polite">
                            <span className="visually-hidden">Loading your trips…</span>
                            {view === "cards" ? (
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
                            ) : (
                                <ul className="board" aria-hidden="true">
                                    <BoardHead />
                                    {[0, 1, 2].map((i) => (
                                        <li key={i} className="board-row board-row--loading">
                                            <span className="skeleton skeleton--short" />
                                            <span className="skeleton skeleton--title" />
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    ) : saved.trips.length === 0 && saved.shared.length === 0 ? (
                        <div className="my-trips-empty">
                            <h2>No trips yet.</h2>
                            <p>Plan one from a city and your dates. It takes a few minutes, and the rides and opening hours are checked before you see it.</p>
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
                                    <h2 className="my-trips-group">Coming up</h2>
                                    {board(ahead)}
                                </>
                            )}
                            {past.length > 0 && (
                                <>
                                    <h2 className="my-trips-group">Past trips</h2>
                                    {board(past)}
                                </>
                            )}
                            {saved.shared.length > 0 && (
                                <>
                                    <h2 className="my-trips-group">Shared with you</h2>
                                    {board(saved.shared, false)}
                                </>
                            )}
                        </>
                    )}
                </>
            )}
        </section>
    );
}
