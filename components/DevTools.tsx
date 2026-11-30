"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import TripView from "@/components/TripView";
import { checkPlan, devPlanner, failureText, readJson, setDevPlanner, statusText, type Plan, type Planner } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { SAMPLES, type Sample } from "@/lib/samplePlan";
import type { Draft, Evaluation } from "@/lib/types";

// development tools, none of which call claude: sample plans saved as new trips, the planner toggle, and
// rescheduling or keeping a saved trip as a sample file. with saving off, they work on the sample shown here
export default function DevTools() {
    const router = useRouter();
    const saved = useSavedTrips();
    const [planner, setPlanner] = useState<Planner>("scheduler");
    const [log, setLog] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    // the trip the reschedule and save-as-sample buttons work on
    const [tripId, setTripId] = useState("");
    // the last sample, shown here when it cannot be saved
    const [unsaved, setUnsavedPlan] = useState<Plan | null>(null);
    // bumped with each plan shown, so the view below starts fresh instead of keeping the previous plan
    const [shown, setShown] = useState(0);
    const setUnsaved = (p: Plan | null) => {
        setUnsavedPlan(p);
        setShown((n) => n + 1);
    };
    const addLog = (...lines: string[]) => setLog((l) => [...l, ...lines]);

    // the stored choice is only readable in the browser, so it is picked up after the first render
    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => setPlanner(devPlanner()), []);

    function act(work: () => Promise<void>) {
        setBusy(true);
        work()
            .catch((e: unknown) => addLog(failureText(e)))
            .finally(() => setBusy(false));
    }

    // saves a plan as a new trip and opens it, or shows it here when saving is off
    async function keep(plan: Plan, asNew: boolean) {
        if (!saved.available) {
            setUnsaved(plan);
            return;
        }
        if (asNew) saved.startNew();
        const result = await saved.save(plan);
        if (result) router.push(`/trips/${result.id}`);
        else addLog("not saved; see the status above");
    }

    const loadSample = ({ name, intake, draft, registry }: Sample) =>
        act(async () => {
            setUnsaved(null);
            setLog([`checking the ${name} sample plan, no claude call`]);
            await keep(await checkPlan(intake, draft, registry), true);
        });

    // the selected saved trip, or the sample on screen when saving is off. opening it makes it the trip saves update
    async function target(): Promise<Plan> {
        if (!saved.available) {
            if (!unsaved) throw new Error("load a sample first");
            return unsaved;
        }
        if (!tripId) throw new Error("pick a saved trip first");
        const trip = await saved.open(tripId);
        return { intake: trip.intake, draft: trip.draft, evaluation: trip.evaluation, registry: trip.registry };
    }

    // rearranges the plan with the scheduler and real transit, then saves it over the trip
    const reschedule = () =>
        act(async () => {
            const plan = await target();
            addLog("rescheduling, no claude call");
            const res = await fetch("/api/dev/reschedule", { method: "POST", body: JSON.stringify({ intake: plan.intake, draft: plan.draft, registry: plan.registry }) });
            const d = await readJson<{ draft: Draft; evaluation: Evaluation; report: string; adjustments: string[] }>(res);
            addLog(d.report, ...d.adjustments);
            if (saved.available) setUnsaved(null);
            await keep({ ...plan, draft: d.draft, evaluation: d.evaluation }, false);
        });

    // keeps the plan as a sample file, named after the destination
    const saveSample = () =>
        act(async () => {
            const plan = await target();
            const name = plan.intake.destination.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
            const res = await fetch("/api/dev/save-sample", { method: "POST", body: JSON.stringify({ name, intake: plan.intake, draft: plan.draft, registry: plan.registry }) });
            addLog(`saved ${(await readJson<{ saved: string }>(res)).saved}`);
        });

    return (
        <section>
            <h1>Dev tools</h1>
            <p>Development only. Nothing here calls Claude. {statusText(saved.status)}</p>

            <h2>Samples</h2>
            <p>Checks a fixed plan against real transit and hours, saves it as a new trip and opens it.</p>
            {SAMPLES.map((s) => (
                <button key={s.name} type="button" disabled={busy} onClick={() => loadSample(s)}>
                    {s.name} sample
                </button>
            ))}

            <h2>Planner</h2>
            <label>
                planner used by new trips and replans{" "}
                <select
                    value={planner}
                    onChange={(e) => {
                        const p = e.target.value as Planner;
                        setPlanner(p);
                        setDevPlanner(p);
                    }}
                >
                    <option value="scheduler">agent picks, scheduler arranges</option>
                    <option value="agent">agent writes every day (old)</option>
                </select>
            </label>

            <h2>Trip tools</h2>
            {saved.available && (
                <label>
                    trip{" "}
                    <select value={tripId} onChange={(e) => setTripId(e.target.value)}>
                        <option value="">{saved.trips.length ? "pick a saved trip..." : "no saved trips yet"}</option>
                        {saved.trips.map((t) => (
                            <option key={t.id} value={t.id}>
                                {t.title}
                            </option>
                        ))}
                    </select>{" "}
                </label>
            )}
            <button type="button" disabled={busy} onClick={reschedule}>
                reschedule
            </button>
            <button type="button" disabled={busy} onClick={saveSample}>
                save as sample
            </button>

            {log.length > 0 && (
                <pre ref={(el) => el?.scrollTo(0, el.scrollHeight)} style={{ maxHeight: 160, overflow: "auto" }}>
                    {log.join("\n")}
                </pre>
            )}
            {unsaved && <TripView key={shown} initial={unsaved} />}
        </section>
    );
}
