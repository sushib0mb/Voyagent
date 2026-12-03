"use client";

import Image from "next/image";
import { useState } from "react";
import { photoFor, unsplash, type CityPhoto } from "@/components/cityPhotos";
import { tripCities } from "@/lib/cities";
import { addDays } from "@/lib/time";
import type { Intake } from "@/lib/types";

const day = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

// the new trip's head: a photo of the place being typed (a wing over the clouds for places we have no photo of),
// with the trip so far set over it. photos already shown stay mounted, so switching back fades instead of loading
export default function TripHeader({ intake }: { intake: Intake }) {
    const photo = photoFor(intake.destination);
    const [seen, setSeen] = useState<CityPhoto[]>([photo]);
    if (!seen.includes(photo)) setSeen([...seen, photo]);

    const place = intake.destination.trim() && tripCities(intake);
    const travelers = intake.adults + intake.kids;
    const facts = [
        !intake.startDate ? null : intake.nights === 0 ? "a day trip" : `${intake.nights} night${intake.nights === 1 ? "" : "s"}`,
        intake.startDate ? `${day(intake.startDate)} → ${day(addDays(intake.startDate, intake.nights))}` : null,
        `${travelers} traveler${travelers === 1 ? "" : "s"}`,
    ].filter(Boolean);

    return (
        <header className="trip-hero">
            <div className="trip-hero-photos" aria-hidden="true">
                {seen.map((p) => (
                    <div key={p.photo} className={`trip-hero-photo${p === photo ? " is-shown" : ""}`}>
                        <Image loader={unsplash} src={p.photo} alt="" fill sizes="100vw" preload={p === seen[0]} style={{ objectFit: "cover", objectPosition: p.focus }} />
                    </div>
                ))}
            </div>
            <div className="trip-hero-copy">
                <h1>
                    <span className="visually-hidden">New trip: </span>
                    {place || "Where to?"}
                </h1>
                <p>{facts.join("  ·  ")}</p>
            </div>
        </header>
    );
}
