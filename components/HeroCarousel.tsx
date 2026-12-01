"use client";

import Image, { type ImageLoaderProps } from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Logo from "@/components/Logo";

// the landing page's opening: city photos that crossfade on a timer, with the pitch set over them and the cities
// listed along the bottom like a departure board. the photos come straight from Unsplash's image server, sized
// there, so they skip Next's image optimizer
const SLIDES = [
    { city: "Kyoto", country: "Japan", at: "34.998° N  135.779° E", photo: "1493976040374-85c8e12f0c0e", focus: "50% 60%" },
    { city: "Paris", country: "France", at: "48.858° N  2.294° E", photo: "1502602898657-3e91760cbb34", focus: "60% 50%" },
    { city: "Lisbon", country: "Portugal", at: "38.711° N  9.139° W", photo: "1585208798174-6cedd86e019a", focus: "55% 55%" },
    { city: "Bangkok", country: "Thailand", at: "13.750° N  100.491° E", photo: "1563492065599-3520f775eeed", focus: "50% 100%" },
    { city: "Santorini", country: "Greece", at: "36.461° N  25.376° E", photo: "1570077188670-e3a8d69ac5ff", focus: "50% 55%" },
    { city: "Venice", country: "Italy", at: "45.431° N  12.334° E", photo: "1514890547357-a9ee288728e0", focus: "50% 80%" },
    { city: "Tokyo", country: "Japan", at: "35.694° N  139.703° E", photo: "1540959733332-eab4deabeeaf", focus: "50% 50%" },
];

// how long each city stays up; the strip under the open city fills over the same time
const HOLD_MS = 6500;

function unsplash({ src, width, quality }: ImageLoaderProps) {
    return `https://images.unsplash.com/photo-${src}?auto=format&fit=crop&w=${width}&q=${quality ?? 72}`;
}

export default function HeroCarousel() {
    const [shown, setShown] = useState(0);
    const [paused, setPaused] = useState(false);
    const [held, setHeld] = useState(false); // pointer or focus inside: hold the city without changing the button
    const [still, setStill] = useState(false); // the visitor asked for reduced motion

    useEffect(() => {
        const query = window.matchMedia("(prefers-reduced-motion: reduce)");
        const sync = () => setStill(query.matches);
        sync();
        query.addEventListener("change", sync);
        return () => query.removeEventListener("change", sync);
    }, []);

    const running = !paused && !held && !still;

    useEffect(() => {
        if (!running) return;
        const timer = window.setTimeout(() => setShown((i) => (i + 1) % SLIDES.length), HOLD_MS);
        return () => window.clearTimeout(timer);
    }, [running, shown]);

    // on a phone the cities scroll sideways: keep the open one in view, without moving the page
    const cities = useRef<HTMLOListElement>(null);
    useEffect(() => {
        const list = cities.current;
        const on = list?.querySelector<HTMLElement>("[aria-current]");
        if (!list || !on || list.scrollWidth <= list.clientWidth) return;
        list.scrollTo({ left: on.parentElement!.offsetLeft - list.offsetLeft, behavior: still ? "auto" : "smooth" });
    }, [shown, still]);

    const slide = SLIDES[shown];

    return (
        <div
            className={`hero${running ? " is-running" : ""}`}
            style={{ "--hold": `${HOLD_MS}ms` } as React.CSSProperties}
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false);
            }}
        >
            <div className="hero-photos" aria-hidden="true">
                {SLIDES.map((s, i) => (
                    <div
                        key={s.photo}
                        className={`hero-photo${i === shown ? " is-shown" : ""}`}
                        // the slow zoom grows from the subject, so it never drifts off the frame
                        style={{ transformOrigin: s.focus }}
                    >
                        <Image
                            loader={unsplash}
                            src={s.photo}
                            alt=""
                            fill
                            sizes="100vw"
                            // the first photo is preloaded; the rest load right after, quietly, so none is blank when its turn comes
                            preload={i === 0}
                            loading={i === 0 ? undefined : "eager"}
                            fetchPriority={i === 0 ? undefined : "low"}
                            style={{ objectFit: "cover", objectPosition: s.focus }}
                        />
                    </div>
                ))}
            </div>

            <div className="hero-place" aria-live="polite">
                <span className="hero-place-city">{slide.city}</span>
                <span>{slide.country}</span>
                <span className="hero-place-at">{slide.at}</span>
            </div>

            <div className="hero-copy">
                <Logo className="hero-mark" />
                <h1>
                    Trips that hold up
                    <br /> on the day.
                </h1>
                <p>Say where and when. An agent picks real places, then every leg is checked against live timetables and opening hours.</p>
                <div className="hero-actions">
                    <Link href="/trips/new" className="hero-btn hero-btn--solid">
                        Start a trip
                    </Link>
                    <Link href="/try" className="hero-btn">
                        Try a sample
                    </Link>
                </div>
            </div>

            <div className="hero-board">
                <ol className="hero-cities" aria-label="cities" ref={cities}>
                    {SLIDES.map((s, i) => (
                        <li key={s.city}>
                            <button
                                type="button"
                                className={i === shown ? "is-on" : undefined}
                                aria-current={i === shown ? "true" : undefined}
                                onClick={() => setShown(i)}
                            >
                                {s.city}
                                {/* keyed on the city shown, so the fill restarts with each new photo */}
                                <span className="hero-fill" key={i === shown ? `on-${shown}` : "off"} />
                            </button>
                        </li>
                    ))}
                </ol>
                <button type="button" className="hero-pause" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
                    {paused ? (
                        <svg viewBox="0 0 12 12" aria-hidden="true">
                            <path d="M3 1.5v9l7.5-4.5z" fill="currentColor" />
                        </svg>
                    ) : (
                        <svg viewBox="0 0 12 12" aria-hidden="true">
                            <path d="M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z" fill="currentColor" />
                        </svg>
                    )}
                    <span className="visually-hidden">{paused ? "Play the photos" : "Pause the photos"}</span>
                </button>
            </div>
        </div>
    );
}
