"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { checkPlan, failureText, statusText } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { upcoming } from "@/lib/sampleDates";
import { SAMPLES, type Sample } from "@/lib/samplePlan";

// the free demo: a ready-made plan is checked against real transit and hours, saved as the visitor's own trip
// and opened. claude is never called
export default function SampleTrips() {
    const router = useRouter();
    const saved = useSavedTrips();
    // the sample being checked
    const [loading, setLoading] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    async function use(sample: Sample) {
        setLoading(sample.name);
        setError(null);
        try {
            const { intake, draft, registry } = upcoming(sample, new Date().toISOString().slice(0, 10));
            const plan = await checkPlan(intake, draft, registry);
            saved.startNew();
            const result = await saved.save(plan);
            if (result) router.push(`/trips/${result.id}`);
            else setError("the trip could not be saved");
        } catch (e) {
            setError(failureText(e));
        } finally {
            setLoading(null);
        }
    }

    if (!saved.available) return <p>{statusText(saved.status)}</p>;

    return (
        <>
            <ul>
                {SAMPLES.map((s) => (
                    <li key={s.name}>
                        <button type="button" disabled={!!loading} onClick={() => use(s)}>
                            try {s.intake.destination}
                        </button>{" "}
                        {s.intake.nights + 1} days, {s.intake.pace} pace: {s.intake.interests}
                    </li>
                ))}
            </ul>
            {loading && <p role="status">Checking the plan against transit timetables and opening hours. This can take a minute...</p>}
            {(error || saved.status.kind === "error") && (
                <p role="alert" style={{ color: "#b42318" }}>
                    {error ?? statusText(saved.status)}
                </p>
            )}
        </>
    );
}
