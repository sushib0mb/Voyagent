"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { failureText } from "@/components/planClient";
import { tripFacts } from "@/components/shareClient";
import { phaseView, type TripFacts, type TripTab } from "@/lib/prepare";
import { savingAvailable } from "@/lib/supabase/browser";
import TodayLive from "./TodayLive";
import { remember, remembered } from "./tabCache";
import TripMissing, { isMissing, MISSING } from "./TripMissing";

// the tab that follows the trip: getting ready before it, the day at hand during it, wrapping up after it
// (lib/prepare.ts, phaseView). each item links to where it is done

const TAB_NAMES: Record<TripTab, string> = { plan: "Plan", prepare: "Prepare", money: "Money", people: "People" };

export default function Prepare({ id }: { id: string }) {
    const [facts, setFacts] = useState<TripFacts | null>(() => remembered<TripFacts>(`facts:${id}`) ?? null);
    const [error, setError] = useState<string | null>(null);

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
    }, [id]);

    if (error === MISSING) return <TripMissing />;
    if (error) return <p className="alert">Could not load the checklist: {error}</p>;
    if (!facts) return <p className="muted">Loading the checklist...</p>;

    const view = phaseView(facts);
    const items = view.items;
    const open = items.filter((i) => !i.done).length;
    const hrefs: Record<TripTab, string> = { plan: `/trips/${id}`, prepare: `/trips/${id}/prepare`, money: `/trips/${id}/expenses`, people: `/trips/${id}/people` };

    return (
        <div className="prepare">
            <div className="prepare-head">
                <h2>{view.heading}</h2>
                {view.phase === "before" && <p className="muted">{open ? `${open} of ${items.length} still to do.` : "Everything here is settled."}</p>}
            </div>
            {/* during the trip, today's plan as a live timeline (and, in development, "Play the trip" on any phase via #play) */}
            <TodayLive id={id} during={view.phase === "during"} />
            <ol className="prepare-list">
                {items.map((item) => (
                    <li key={item.id} className={item.done ? "is-done" : undefined}>
                        <span className="prepare-mark" aria-label={item.done ? "done" : "to do"}>
                            {item.done ? "✓" : ""}
                        </span>
                        <div className="prepare-body">
                            <p className="prepare-title">{item.title}</p>
                            <p className="prepare-detail">{item.detail}</p>
                            {item.lines && (
                                <ul className="prepare-lines">
                                    {item.lines.map((l) => (
                                        <li key={l}>{l}</li>
                                    ))}
                                </ul>
                            )}
                        </div>
                        {/* open items link to where they are done; a done one with a place of its own (flights) can be changed */}
                        {(!item.done || item.anchor) && (
                            <Link href={`${hrefs[item.tab]}${item.anchor ? `#${item.anchor}` : ""}`} className="prepare-go">
                                {item.done ? "Change" : `${TAB_NAMES[item.tab]} →`}
                            </Link>
                        )}
                    </li>
                ))}
            </ol>
        </div>
    );
}
