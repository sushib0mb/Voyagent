"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import TripForm from "@/components/TripForm";
import TripView from "@/components/TripView";
import { DEFAULT_INTAKE, devPlanner, failureText, streamPlan, type Plan } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import type { Intake } from "@/lib/types";

// the trip form. planning streams its log here; the plan is saved as a new trip and the browser moves to it.
// when saving is off on this server, the plan is shown here instead, unsaved
export default function NewTripPage() {
    const router = useRouter();
    const saved = useSavedTrips();
    const [intake, setIntake] = useState<Intake>(DEFAULT_INTAKE);
    const [log, setLog] = useState<string[]>([]);
    const [running, setRunning] = useState<AbortController | null>(null);
    const [unsaved, setUnsaved] = useState<Plan | null>(null);
    const addLog = (line: string) => setLog((l) => [...l, line]);

    async function arrived(plan: Plan) {
        if (!saved.available) {
            setUnsaved(plan);
            return;
        }
        addLog("saving the trip...");
        const result = await saved.save(plan);
        if (result) router.push(`/trips/${result.id}`);
        else addLog("the trip could not be saved; see the status above");
    }

    function plan() {
        const controller = new AbortController();
        setRunning(controller);
        setUnsaved(null);
        setLog([]);
        // every plan made from the form is a new trip
        saved.startNew();
        streamPlan({ intake, planner: devPlanner() }, controller.signal, addLog, (p) => void arrived(p))
            .catch((e: unknown) => addLog(failureText(e)))
            .finally(() => setRunning(null));
    }

    return (
        <section>
            <h1>New trip</h1>
            {saved.status.kind === "error" && <p style={{ color: "#b42318" }}>{saved.status.message}</p>}
            <TripForm intake={intake} busy={!!running} onChange={setIntake} onSubmit={plan} />
            {running && (
                <button type="button" onClick={() => running.abort()}>
                    stop planning
                </button>
            )}
            {log.length > 0 && (
                // stays scrolled to the newest line
                <pre ref={(el) => el?.scrollTo(0, el.scrollHeight)} style={{ maxHeight: 160, overflow: "auto" }}>
                    {log.join("\n")}
                </pre>
            )}
            {unsaved && <TripView initial={unsaved} />}
        </section>
    );
}
