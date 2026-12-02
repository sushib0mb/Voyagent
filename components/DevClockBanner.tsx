"use client";

import { useSyncExternalStore } from "react";
import { onPretendToday, pretendToday, setPretendToday } from "@/lib/devClock";

// a strip on every page while development pretends another date, so a recap or a "day 2" is never mistaken for
// the real state of a trip
export default function DevClockBanner() {
    const today = useSyncExternalStore(onPretendToday, pretendToday, () => null);
    if (!today) return null;
    const shown = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    return (
        <p className="dev-clock-banner" role="status">
            Dev: pretending today is <b>{shown}</b>
            <button
                type="button"
                className="link"
                onClick={() => {
                    setPretendToday(null);
                    window.location.reload();
                }}
            >
                use the real date
            </button>
        </p>
    );
}
