"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { failureText } from "@/components/planClient";
import { renameTrip, tripHead } from "@/components/shareClient";
import { remember, remembered } from "@/components/tabCache";
import { isMissing } from "@/components/TripMissing";
import type { TripHead } from "@/lib/store";
import { savingAvailable } from "@/lib/supabase/browser";
import { tripDates, tripName } from "@/lib/tripName";

// the head every tab of a trip shares: its dates over its name (the owner renames it with the pencil), a place
// on the right for the open page's own actions, and the pages as tabs underlined on the head's rule

// the plan page tells the head when the trip's dates change, so the two never disagree
const EVENT = "trip-head";

export function announceDates(id: string, startDate: string, nights: number) {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: { id, startDate, nights } }));
}

// the element on the head's right where a page puts its own actions (the plan's budget and change button), shared
// through a tiny store because the head and the page mount separately
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();
const setSlot = (el: HTMLDivElement | null) => {
    slot = el;
    listeners.forEach((f) => f());
};
const subscribe = (f: () => void) => {
    listeners.add(f);
    return () => void listeners.delete(f);
};

export function useHeadActions(): HTMLElement | null {
    return useSyncExternalStore(
        subscribe,
        () => slot,
        () => null,
    );
}

export default function TripPageHead({ id }: { id: string }) {
    const path = usePathname();
    const [head, setHead] = useState<TripHead | null>(() => remembered<TripHead>(`head:${id}`) ?? null);
    const [editing, setEditing] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // no such trip, or not shared with this user: the tab shows TripMissing, and the head steps aside
    const [missing, setMissing] = useState(false);

    const tabs = [
        { href: `/trips/${id}`, label: "Plan" },
        { href: `/trips/${id}/expenses`, label: "Expenses" },
        { href: `/trips/${id}/people`, label: "People" },
        { href: `/trips/${id}/history`, label: "History" },
    ];
    const tab = tabs.find((t) => t.href === path)?.label ?? "";

    useEffect(() => {
        if (!savingAvailable) return;
        let live = true;
        // a missing trip is the tab's own message to show (TripMissing); the head just stays empty
        tripHead(id)
            .then((h) => live && setHead(h))
            .catch((e: unknown) => live && isMissing(e) && setMissing(true));
        const onDates = (e: Event) => {
            const d = (e as CustomEvent<{ id: string; startDate: string; nights: number }>).detail;
            if (d.id === id) setHead((h) => (h ? { ...h, startDate: d.startDate, nights: d.nights } : h));
        };
        window.addEventListener(EVENT, onDates);
        return () => {
            live = false;
            window.removeEventListener(EVENT, onDates);
        };
    }, [id]);

    const name = head ? tripName(head.title) : "";

    useEffect(() => {
        if (head) remember(`head:${id}`, head);
    }, [id, head]);

    // the browser tab: the trip, then the page of it
    useEffect(() => {
        if (name) document.title = `${name}${tab && tab !== "Plan" ? ` · ${tab}` : ""} · Voyagent`;
    }, [name, tab]);

    function save(e: FormEvent) {
        e.preventDefault();
        const title = editing?.trim();
        if (!title || !head) return;
        if (title === name) return setEditing(null);
        setBusy(true);
        setError(null);
        renameTrip(id, title)
            .then(() => {
                setHead({ ...head, title });
                setEditing(null);
            })
            .catch((err: unknown) => setError(failureText(err).replace(/^error: /, "")))
            .finally(() => setBusy(false));
    }

    if (missing) return null;
    return (
        <header className="trip-header">
            <div className="trip-header-top">
                <div className="trip-header-name">
                    {head?.startDate && <p className="trip-dates">{tripDates(head.startDate, head.nights)}</p>}
                    <div className="trip-title">
                        {editing !== null ? (
                            <form className="trip-rename" onSubmit={save}>
                                <input
                                    className="input"
                                    value={editing}
                                    maxLength={80}
                                    onChange={(e) => setEditing(e.target.value)}
                                    onKeyDown={(e) => e.key === "Escape" && (setEditing(null), setError(null))}
                                    aria-label="trip name"
                                    autoFocus
                                />
                                <button type="submit" className="btn-primary btn-small" disabled={busy || !editing.trim()}>
                                    Save
                                </button>
                                <button type="button" className="link" onClick={() => (setEditing(null), setError(null))}>
                                    cancel
                                </button>
                            </form>
                        ) : (
                            <>
                                {/* a non-breaking space keeps the head's height while the name loads */}
                                <h1>{name || " "}</h1>
                                {head?.role === "owner" && (
                                    <button
                                        type="button"
                                        className="trip-rename-btn"
                                        aria-label="rename the trip"
                                        title="Rename"
                                        onClick={() => setEditing(name)}
                                    >
                                        <svg viewBox="0 0 16 16" aria-hidden>
                                            <path d="M10.5 2.5l3 3L6 13H3v-3z" />
                                        </svg>
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                    {error && <p className="alert">Could not rename the trip: {error}</p>}
                </div>
                <div className="trip-actions" ref={setSlot} />
            </div>
            <nav className="trip-tabs" aria-label="trip">
                {tabs.map((t) => (
                    <Link key={t.href} href={t.href} className={path === t.href ? "is-on" : undefined} aria-current={path === t.href ? "page" : undefined}>
                        {t.label}
                    </Link>
                ))}
            </nav>
        </header>
    );
}
