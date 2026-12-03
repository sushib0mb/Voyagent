"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import PlanProgress from "@/components/PlanProgress";
import TripForm from "@/components/TripForm";
import TripHeader from "@/components/TripHeader";
import TripView from "@/components/TripView";
import { DEFAULT_INTAKE, failureText, streamPlan, type Plan } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { DEMO_INTAKE, matchesDemo } from "@/lib/demo";
import { devToolsOn } from "@/lib/devClock";
import type { Intake } from "@/lib/types";

// the trip form. planning streams its log here; the plan is saved as a new trip and the browser moves to it.
// when saving is off on this server, the plan is shown here instead, unsaved
export default function NewTripPage() {
    const router = useRouter();
    const saved = useSavedTrips({ list: false });
    const [intake, setIntake] = useState<Intake>(DEFAULT_INTAKE);
    const [log, setLog] = useState<string[]>([]);
    const [running, setRunning] = useState<AbortController | null>(null);
    const [unsaved, setUnsaved] = useState<Plan | null>(null);
    const [startedAt, setStartedAt] = useState<number | null>(null);
    const addLog = (line: string) => setLog((l) => [...l, line]);

    // Next keeps a page left behind alive (cacheComponents, React's Activity), so after a trip is planned and saved
    // the form would come back with the finished run's log under it. once the browser has moved to the new trip, the
    // page starts over the next time it is shown; a run stopped or failed keeps its log and the form, to try again
    const done = useRef(false);
    useLayoutEffect(
        () => () => {
            if (!done.current) return;
            done.current = false;
            setIntake(DEFAULT_INTAKE);
            setLog([]);
            setStartedAt(null);
            setUnsaved(null);
        },
        [],
    );

    async function arrived(plan: Plan) {
        if (!saved.available) {
            setUnsaved(plan);
            return;
        }
        addLog("saving the trip...");
        const result = await saved.save(plan);
        if (result) {
            done.current = true;
            router.push(`/trips/${result.id}`);
        } else addLog("the trip could not be saved; see the status above");
    }

    function plan() {
        const controller = new AbortController();
        setRunning(controller);
        setUnsaved(null);
        setLog([]);
        setStartedAt(Date.now());
        // every plan made from the form is a new trip
        saved.startNew();
        // the class demo's trip plays back a plan recorded for DEMO_INTAKE, so it is saved with that request, and the
        // recorded hotel picks still match whatever budget or interests were typed (lib/demo.ts)
        const asked = devToolsOn() && matchesDemo(intake) ? DEMO_INTAKE : intake;
        streamPlan({ intake: asked }, controller.signal, addLog, (p) => void arrived(p))
            .catch((e: unknown) => addLog(failureText(e)))
            .finally(() => setRunning(null));
    }

    return (
        <section className="new-trip">
            <TripHeader intake={intake} />
            <div className="new-trip-body">
                {saved.status.kind === "error" && <p className="alert">{saved.status.message}</p>}
                <TripForm intake={intake} busy={!!running} onChange={setIntake} onSubmit={plan} />
                {(running || log.length > 0) && <PlanProgress log={log} running={!!running} startedAt={startedAt} onStop={() => running?.abort()} />}
            </div>
            {unsaved && <TripView initial={unsaved} />}
        </section>
    );
}
