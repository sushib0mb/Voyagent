"use client";

import { useEffect, useRef, useState } from "react";
import { failureText, findHotels, type Plan } from "@/components/planClient";
import { isMultiCity } from "@/lib/cities";
import { bookingLink, hotelMinutes, type HotelOptions } from "@/lib/hotels";
import { BASE_ANCHOR } from "@/lib/prepare";
import type { Place } from "@/lib/types";

// "Choose your base": shown on the Plan tab while the traveler has not said where they stay. Three hotels near
// the plan's sights, each with its average transit time to them, on the map too; picking one rebuilds the
// days around it (real transit, no model). the map data has no prices, so each has a booking-site link instead.
// on a trip of several cities the card is per city: a switch picks the city, and its hotels are timed against that
// city's own sights only

// a place to stay, by its map tag, as lib/hotelSearch.ts finds them; the planner's base can be a station or a square
const isLodging = (p: Place) => /^tourism=(hotel|hostel|guest_house|motel|apartment)$/.test(p.kind ?? "");

interface Props {
    plan: Plan;
    busy: boolean;
    // the cities with no hotel yet: index (0 the first city) and name; one entry on a one-city trip
    cities: { k: number; name: string }[];
    // the options found, for the map; null when there are none to show
    onOptions: (options: HotelOptions | null) => void;
    onPick: (place: Place, city: number) => void;
}

export default function ChooseBase({ plan, busy, cities, onOptions, onPick }: Props) {
    // a trip of several cities names the city, also when only one is left to choose
    const several = isMultiCity(plan.intake);
    // the city shown; when it gets its hotel the card moves on to the next city without one
    const [picked, setPicked] = useState(cities[0]?.k ?? 0);
    const city = cities.some((c) => c.k === picked) ? picked : (cities[0]?.k ?? 0);
    const cityName = cities.find((c) => c.k === city)?.name ?? "";
    // the search per city, so switching back shows what was found without asking again
    const [results, setResults] = useState<Record<number, HotelOptions>>({});
    const found: HotelOptions | null = results[city] ?? null;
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
    const cityRef = useRef(city);
    useEffect(() => {
        cityRef.current = city;
    });
    function look() {
        search.current?.abort();
        const controller = new AbortController();
        search.current = controller;
        const k = cityRef.current;
        setLoading(true);
        setError(null);
        findHotels(planRef.current, k, controller.signal)
            .then((f) => {
                setResults((r) => ({ ...r, [k]: f }));
                if (cityRef.current === k) optionsRef.current(f.options.length ? f : null);
            })
            .catch((e: unknown) => {
                if (!controller.signal.aborted) setError(failureText(e).replace(/^error: /, ""));
            })
            .finally(() => {
                if (search.current === controller) setLoading(false);
            });
    }

    const auto = wanted || opened;
    // and again for each city switched to, also when the city left was still searching
    useEffect(() => {
        if (auto && !found && !search.current) look();
    }, [auto, found, city]);

    // another city: the map shows its hotels, or none until they are found; a search still running is for the
    // city left, so it stops
    function switchTo(k: number) {
        if (k === city) return;
        search.current?.abort();
        search.current = null;
        setLoading(false);
        setError(null);
        setPicked(k);
        const f = results[k];
        optionsRef.current(f?.options.length ? f : null);
    }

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
                <h3 id="base-card-title">{several ? `Choose your base in ${cityName}` : "Choose your base"}</h3>
                <p className="muted">
                    {several
                        ? `No hotel chosen in ${cityName} yet, so its days start from ${city === 0 ? "the planner's pick" : "the city centre"} (H on the map).`
                        : "No hotel chosen yet, so each day starts from the planner's pick (H on the map)."}
                </p>
                {cities.length > 1 && (
                    <div className="segmented base-cities" role="radiogroup" aria-label="city">
                        {cities.map((c) => (
                            <label key={c.k} className={c.k === city ? "is-on" : undefined}>
                                <input type="radio" name="base-city" checked={c.k === city} onChange={() => switchTo(c.k)} />
                                {c.name}
                            </label>
                        ))}
                    </div>
                )}
            </div>
            {!found && !loading && !error && (
                <button type="button" className="btn-primary btn-small" onClick={look}>
                    {several ? `Show 3 hotels near your sights in ${cityName}` : "Show 3 hotels near your sights"}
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
                                        <a href={bookingLink(o.place, plan.intake, city)} target="_blank" rel="noopener noreferrer">
                                            Search it on Booking.com ↗
                                        </a>
                                    </p>
                                </div>
                                <button type="button" className="btn-primary btn-small" disabled={busy} onClick={() => onPick(o.place, city)}>
                                    Stay here
                                </button>
                            </li>
                        ))}
                    </ol>
                    {/* the H on the map: where the days start now. a hotel the planner picked can be kept as it is */}
                    {found.base && (
                        <div className="base-list base-list--current">
                            <span className="trip-marker trip-marker--hotel trip-marker--badge" aria-hidden>
                                H
                            </span>
                            <div className="base-body">
                                <p className="base-name">
                                    {found.base.place.name} <span className="muted">({city === 0 ? "the planner's pick" : "the city centre"}, H on the map)</span>
                                </p>
                                <p className="base-detail">
                                    <b>{hotelMinutes(found.base)}</b> on average {unit} to your {found.stops} sights
                                    {found.base.place.area ? ` · ${found.base.place.area}` : ""}
                                </p>
                                {!isLodging(found.base.place) && <p className="base-detail muted">A central spot, not a hotel: pick one of the hotels above to stay at.</p>}
                            </div>
                            {isLodging(found.base.place) && (
                                <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={() => onPick(found.base!.place, city)}>
                                    Stay here
                                </button>
                            )}
                        </div>
                    )}
                    {found.base && found.base.avgMin <= found.options[0].avgMin && (
                        <p className="base-detail">{city === 0 ? "The planner's spot" : "The city centre"} is already as quick to reach your sights as these, so any of them keeps the days about the same.</p>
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
