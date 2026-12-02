"use client";

import { useSyncExternalStore } from "react";
import { onPretendToday, pretendTime, pretendToday, setPretendTime, setPretendToday } from "@/lib/devClock";

// a strip on every page while development pretends another date, so a recap or a "day 2" is never mistaken for
// the real state of a trip
export default function DevClockBanner() {
    const today = useSyncExternalStore(onPretendToday, pretendToday, () => null);
    const time = useSyncExternalStore(onPretendToday, pretendTime, () => null);
    if (!today && !time) return null;
    const shown = !today ? "today" : new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    return (
        <p className="dev-clock-banner" role="status">
            Dev: pretending today is <b>{shown}</b>
            {time && (
                <>
                    {" "}
                    at <b>{time}</b> trip time
                </>
            )}
            <button
                type="button"
                className="link"
                onClick={() => {
                    setPretendToday(null);
                    setPretendTime(null);
                    window.location.reload();
                }}
            >
                use the real date and time
            </button>
        </p>
    );
}
