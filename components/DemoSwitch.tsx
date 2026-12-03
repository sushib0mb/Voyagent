"use client";

import { useState, useSyncExternalStore } from "react";
import { readJson } from "@/components/planClient";
import { demoOn, onDemo, setDemo, setPretendTime, setPretendToday } from "@/lib/devClock";
import { dropCarry } from "@/lib/guestCarry";
import { enterServerSession, signOut } from "@/lib/supabase/browser";

// /demo: demo mode on or off in this browser. starting it resets the demo traveler's trips, signs in as them and
// opens the landing page with the dev tools on; ending it signs out, turns the tools off and stays here (DEMO.md)

const localDate = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// the pretend date and time from a rehearsal would leave every trip looking over
function realClock() {
    setPretendToday(null);
    setPretendTime(null);
}

export default function DemoSwitch() {
    const on = useSyncExternalStore(onDemo, demoOn, () => false);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);

    async function start() {
        setBusy(true);
        setProblem(null);
        try {
            const tokens = await readJson<{ access_token: string; refresh_token: string }>(await fetch("/api/demo", { method: "POST", body: JSON.stringify({ today: localDate() }) }));
            // the guest trips of this browser stay where they are, so no offer to bring them pops up mid-demo
            dropCarry();
            setDemo(true);
            realClock();
            await enterServerSession(tokens);
            // a full load, not router.push: Next keeps pages already visited alive in the background (cacheComponents),
            // and a rehearsal's new trip form, trip pages and lists would come back as they were before the reset
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the full load is the point
            window.location.href = "/";
        } catch (e) {
            setProblem(e instanceof Error ? e.message : String(e));
            setBusy(false);
        }
    }

    async function stop() {
        setBusy(true);
        realClock();
        setDemo(false);
        await signOut().catch(() => undefined);
        // the demo traveler's pages kept in the background go too
        window.location.reload();
    }

    return (
        <section className="trip-missing">
            <h1>Demo mode</h1>
            {on ? (
                <>
                    <p className="muted">Demo mode is on in this browser: the Dev tab, Play the trip and the recorded Tokyo plan.</p>
                    <p>
                        <button type="button" className="btn-primary" onClick={() => void start()} disabled={busy}>
                            {busy ? "Starting..." : "Start over"}
                        </button>{" "}
                        <button type="button" className="btn-secondary" onClick={() => void stop()} disabled={busy}>
                            Exit demo
                        </button>
                    </p>
                </>
            ) : (
                <>
                    <p className="muted">
                        Resets the demo traveler&apos;s trips, signs this browser in as them and turns on the Dev tab, Play the trip and the
                        recorded Tokyo plan. It signs you out of the account you are using here.
                    </p>
                    <p>
                        <button type="button" className="btn-primary" onClick={() => void start()} disabled={busy}>
                            {busy ? "Starting..." : "Start demo"}
                        </button>
                    </p>
                </>
            )}
            {problem && <p className="alert">{problem}</p>}
        </section>
    );
}
