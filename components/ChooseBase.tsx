"use client";

import { useEffect, useRef, useState } from "react";
import { failureText, findHotels, type Plan } from "@/components/planClient";
import { bookingLink, hotelMinutes, type HotelOptions } from "@/lib/hotels";
import { BASE_ANCHOR } from "@/lib/prepare";
import type { Place } from "@/lib/types";

// "Choose your base": shown on the Plan tab while the traveler has not said where they stay. Three hotels near
// the plan's sights, each with its average transit time to them, on the map too; picking one rebuilds the
// days around it (real transit, no model). the map data has no prices, so each has a booking-site link instead

interface Props {
    plan: Plan;
    busy: boolean;
    // the options found, for the map; null when there are none to show
    onOptions: (options: HotelOptions | null) => void;
    onPick: (place: Place) => void;
}

export default function ChooseBase({ plan, busy, onOptions, onPick }: Props) {
    const [found, setFound] = useState<HotelOptions | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const box = useRef<HTMLElement>(null);
    const planRef = useRef(plan);
    useEffect(() => {
        planRef.current = plan;
    });
    const optionsRef = useRef(onOptions);
    useEffect(() => {
        optionsRef.current = onOptions;
    });

    // asked for on the form ("help me choose"), or opened from the checklist's link: look right away
    const wanted = plan.intake.hotelHelp === true;
    const [opened, setOpened] = useState(false);
    useEffect(() => {
        const fromLink = () => {
            if (window.location.hash !== `#${BASE_ANCHOR}`) return;
            setOpened(true);
            box.current?.scrollIntoView({ block: "start", behavior: "smooth" });
        };
        fromLink();
        window.addEventListener("hashchange", fromLink);
        return () => window.removeEventListener("hashchange", fromLink);
    }, []);

    const search = useRef<AbortController | null>(null);
    function look() {
        search.current?.abort();
        const controller = new AbortController();
        search.current = controller;
        setLoading(true);
        setError(null);
        findHotels(planRef.current, controller.signal)
            .then((f) => {
                setFound(f);
                optionsRef.current(f.options.length ? f : null);
            })
            .catch((e: unknown) => {
                if (!controller.signal.aborted) setError(failureText(e).replace(/^error: /, ""));
            })
            .finally(() => {
                if (search.current === controller) setLoading(false);
            });
    }

    const auto = wanted || opened;
    useEffect(() => {
        if (auto && !found && !search.current) look();
    }, [auto, found]);

    // the map's markers go when the card does
    useEffect(
        () => () => {
            // forgotten too, so a remount (React mounts twice in development) looks again
            search.current?.abort();
            search.current = null;
            optionsRef.current(null);
        },
        [],
    );

    const unit = found?.mode === "drive" ? "by car" : "by transit";
    return (
        <section className="base-card" id={BASE_ANCHOR} ref={box} aria-labelledby="base-card-title">
            <div className="base-card-head">
                <h3 id="base-card-title">Choose your base</h3>
                <p className="muted">
                    No hotel yet, so each day starts from a central spot the planner picked
                    {found?.base ? ` (${found.base.place.name}, ${hotelMinutes(found.base)} on average to your sights)` : ""}.
                </p>
            </div>
            {!found && !loading && !error && (
                <button type="button" className="btn-primary btn-small" onClick={look}>
                    Show 3 hotels near your sights
                </button>
            )}
            {loading && <p className="muted">Finding hotels and timing the rides to each of your sights...</p>}
            {error && (
                <p className="alert">
                    Could not find hotels: {error}.{" "}
                    <button type="button" onClick={look}>
                        try again
                    </button>
                </p>
            )}
            {found && found.options.length === 0 && <p className="muted">No hotels were found in the map data near your sights.</p>}
            {found && found.options.length > 0 && (
                <>
                    <ol className="base-list">
                        {found.options.map((o, i) => (
                            <li key={o.place.id}>
                                <span className="trip-marker trip-marker--candidate trip-marker--badge" aria-hidden>
                                    {i + 1}
                                </span>
                                <div className="base-body">
                                    <p className="base-name">{o.place.name}</p>
                                    <p className="base-detail">
                                        <b>{hotelMinutes(o)}</b> on average {unit} to your {found.stops} sights
                                        {o.place.area ? ` · ${o.place.area}` : ""}
                                    </p>
                                    <p className="base-detail muted">
                                        Price not checked.{" "}
                                        <a href={bookingLink(o.place, plan.intake)} target="_blank" rel="noopener noreferrer">
                                            Search it on Booking.com ↗
                                        </a>
                                    </p>
                                </div>
                                <button type="button" className="btn-primary btn-small" disabled={busy} onClick={() => onPick(o.place)}>
                                    Stay here
                                </button>
                            </li>
                        ))}
                    </ol>
                    {found.base && found.base.avgMin <= found.options[0].avgMin && (
                        <p className="base-detail">The planner&apos;s spot is already as quick to reach your sights as these, so any of them keeps the days about the same.</p>
                    )}
                    <p className="field-hint">
                        {found.mode === "drive"
                            ? "Times are driving estimates."
                            : "Times are real transit for a weekday morning, waiting included; a ~ means some of it is an estimate where transit had no answer."}{" "}
                        Staying here re-arranges the days around it and checks them again with real transit.
                    </p>
                </>
            )}
        </section>
    );
}
