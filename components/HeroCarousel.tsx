"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Logo from "@/components/Logo";
import { CAROUSEL, unsplash } from "@/components/cityPhotos";

// the landing page's opening: city photos that crossfade on a timer, with the pitch set over them and the cities
// listed along the bottom like a departure board
const SLIDES = CAROUSEL;

// how long each city stays up; the strip under the open city fills over the same time
const HOLD_MS = 6500;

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

            <div className="hero-copy">
                {/* the name lives here, not in the masthead: the mark and the wordmark set together once */}
                <div className="hero-brand">
                    <Logo className="hero-mark" />
                    Voyagent
                </div>
                <h1>
                    Get to each sight
                    <br /> while it&rsquo;s open.
                </h1>
                {/* beside the headline on a wide screen, under it on a phone */}
                <div className="hero-side">
                    <p>Tell Voyagent where you&rsquo;re going and what you like. You get a day-by-day plan with the rides between stops timed to the local transit and a total that fits your budget.</p>
                    <div className="hero-actions">
                        <Link href="/trips/new" className="hero-btn hero-btn--solid">
                            Start a trip
                        </Link>
                        {/* glides down to the steps (a jump with reduced motion); the plain link still works without script */}
                        <a
                            href="#how"
                            className="hero-btn"
                            onClick={(e) => {
                                const how = document.getElementById("how");
                                if (!how) return;
                                e.preventDefault();
                                how.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
                            }}
                        >
                            How it works
                        </a>
                    </div>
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
                {/* where the photo was taken, at the end of the board */}
                <p className="hero-place" aria-live="polite">
                    <span className="hero-place-city">
                        {slide.city}, {slide.country}
                    </span>
                    <span className="hero-place-at">{slide.at}</span>
                </p>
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
