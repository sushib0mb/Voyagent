"use client";

import { useEffect, useState } from "react";
import { failureText } from "@/components/planClient";
import { useAccount } from "@/components/useAccount";
import type { Action, ActivityEntry } from "@/lib/store";
import { authedFetch, savingAvailable } from "@/lib/supabase/browser";
import { readJson } from "./planClient";
import { remember, remembered } from "./tabCache";
import TripMissing, { isMissing, MISSING } from "./TripMissing";

// the trip's history, newest first, grouped by day: who added, changed or deleted expenses, and who joined, left or
// was added. everyone on the trip sees the same list

const MARKS: Record<Action, string> = {
    expense_added: "+",
    expense_changed: "~",
    expense_deleted: "−",
    receipt_added: "+",
    receipt_removed: "−",
    person_added: "+",
    person_renamed: "~",
    person_removed: "−",
    member_joined: "+",
    member_left: "−",
    member_removed: "−",
    payment_recorded: "+",
    payment_confirmed: "~",
    payment_removed: "−",
};

const tone = (a: Action) => (MARKS[a] === "+" ? "is-add" : MARKS[a] === "−" ? "is-remove" : "is-change");
const dayOf = (at: string) => new Date(at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const timeOf = (at: string) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export default function History({ id }: { id: string }) {
    const [account] = useAccount();
    const [entries, setEntries] = useState<ActivityEntry[] | null>(() => remembered<ActivityEntry[]>(`history:${id}`) ?? null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!savingAvailable) return;
        let live = true;
        authedFetch(`/api/trips/${encodeURIComponent(id)}/history`)
            .then((res) => readJson<ActivityEntry[]>(res))
            .then((list) => {
                remember(`history:${id}`, list);
                if (live) setEntries(list);
            })
            .catch((e: unknown) => live && setError(isMissing(e) ? MISSING : failureText(e).replace(/^error: /, "")));
        return () => {
            live = false;
        };
    }, [id]);

    if (error === MISSING) return <TripMissing />;
    if (error) return <p className="alert">Could not load the history: {error}</p>;
    if (!entries) return <p className="muted">Loading history...</p>;
    if (!entries.length) return <p className="muted history-empty">Nothing yet. Adding, changing or deleting an expense shows up here, with who did it.</p>;

    const me = account && account.kind !== "none" ? account.id : null;
    const days: { day: string; items: ActivityEntry[] }[] = [];
    for (const e of entries) {
        const day = dayOf(e.at);
        if (days[days.length - 1]?.day !== day) days.push({ day, items: [] });
        days[days.length - 1].items.push(e);
    }

    return (
        <div className="history">
            {days.map((d) => (
                <section key={d.day} className="history-day" aria-label={d.day}>
                    <h2>{d.day}</h2>
                    <ol className="history-list">
                        {d.items.map((e) => (
                            <li key={e.id} className={`history-item ${tone(e.action)}`}>
                                <span className="history-mark" aria-hidden>
                                    {MARKS[e.action]}
                                </span>
                                <span className="history-text">
                                    <b>{e.actorId && e.actorId === me ? "You" : e.actor}</b> {e.summary}
                                </span>
                                <time className="history-time" dateTime={e.at}>
                                    {timeOf(e.at)}
                                </time>
                            </li>
                        ))}
                    </ol>
                </section>
            ))}
        </div>
    );
}
