"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import TripView from "@/components/TripView";
import { checkPlan, failureText, readJson, statusText, type Plan } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { QUESTIONS, questionLine } from "@/lib/intakeQuestions";
import { upcoming } from "@/lib/sampleDates";
import { SAMPLES, type Sample } from "@/lib/samplePlan";
import type { Draft, Evaluation, Registry } from "@/lib/types";

// development tools, none of which call claude: the sample trips (moved to upcoming dates, saved as new trips and
// opened; this was /try), and
// rescheduling or keeping a saved trip as a sample file. with saving off, they work on the sample shown here
export default function DevTools() {
    const router = useRouter();
    const saved = useSavedTrips();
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

    // `noHotel` loads it as if the traveler had left the hotel empty and asked for help choosing: the sample's
    // hotel stays as the planner's base, and the Plan tab shows the "Choose your base" card
    const loadSample = (sample: Sample, noHotel = false) =>
        act(async () => {
            // a sample whose dates have passed moves forward by whole weeks, so timetables and hours still apply
            const moved = upcoming(sample, new Date().toISOString().slice(0, 10));
            const { name, draft, registry } = moved;
            const intake = noHotel ? { ...moved.intake, hotel: "", hotelHelp: true } : moved.intake;
            setUnsaved(null);
            setLog([`checking the ${name} sample plan, no claude call`]);
            // without saving, the check runs on the dev-only route, which needs no sign-in
            if (!saved.available) {
                const res = await fetch("/api/dev/check", { method: "POST", body: JSON.stringify({ intake, draft, registry }) });
                const { evaluation } = await readJson<{ evaluation: Evaluation }>(res);
                return keep({ intake, draft, evaluation, registry }, true);
            }
            await keep(await checkPlan(intake, draft, registry), true);
        });

    // a trip as an agent's start_trip leaves it: the request and the known places, no plan yet. the Plan tab then
    // says the agent is still planning
    const emptyTrip = (sample: Sample) =>
        act(async () => {
            const { intake, draft, registry } = upcoming(sample, new Date().toISOString().slice(0, 10));
            const known = Object.fromEntries(Object.entries(registry).filter(([id]) => id === "ARR" || id === "DEP" || id === draft.hotel_place_id));
            const empty: Plan = {
                intake,
                draft: { hotel_place_id: "", local_costs: draft.local_costs, days: [], summary: "" },
                evaluation: { days: [], issues: [], totals: { activities: 0, transport: 0, car: 0, total: 0, budget: intake.budget }, timezone: "", transitCalls: 0 },
                registry: known,
            };
            setLog([`a ${intake.destination} trip with no plan yet, as start_trip leaves it`]);
            await keep(empty, true);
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

    // rebuilds the plan from its state with the scheduler and real transit, then saves it over the trip
    const reschedule = () =>
        act(async () => {
            const plan = await target();
            addLog("rescheduling, no claude call");
            const res = await fetch("/api/dev/reschedule", { method: "POST", body: JSON.stringify({ intake: plan.intake, draft: plan.draft, registry: plan.registry }) });
            const d = await readJson<{ draft: Draft; evaluation: Evaluation; registry: Registry; report: string; adjustments: string[] }>(res);
            addLog(d.report, ...d.adjustments);
            if (saved.available) setUnsaved(null);
            await keep({ ...plan, draft: d.draft, evaluation: d.evaluation, registry: d.registry }, false);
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

            <h2>Sample trips</h2>
            <p>A ready-made plan, moved to upcoming dates, checked against real transit and opening hours, saved as a new trip and opened.</p>
            <ul className="dev-samples">
                {SAMPLES.map((s) => (
                    <li key={s.name}>
                        <button type="button" disabled={busy} onClick={() => loadSample(s)}>
                            Load {s.intake.destination}
                        </button>
                        <span>
                            {s.intake.nights + 1} days, {s.intake.pace} pace: {s.intake.interests}
                        </span>
                    </li>
                ))}
            </ul>
            {busy && <p role="status">Working: checking against transit timetables and opening hours can take a minute.</p>}

            <h2>See a condition: hotel help and agents</h2>
            <p>States that otherwise need a real plan or an agent connected over MCP. Nothing here calls Claude.</p>
            <ul className="dev-conditions">
                {SAMPLES.map((s) => (
                    <li key={s.name}>
                        <button type="button" disabled={busy} onClick={() => loadSample(s, true)}>
                            {s.intake.destination} without a hotel
                        </button>
                        <span>the sample with its hotel cleared and help asked for: the Plan tab&apos;s &quot;Choose your base&quot; card (it times three hotels by transit, about a minute), and &quot;Choose where to stay&quot; on Prepare</span>
                    </li>
                ))}
                <li>
                    <button type="button" disabled={busy || !saved.available} onClick={() => emptyTrip(SAMPLES[0])}>
                        Trip an agent just started
                    </button>
                    <span>saved with no plan, as MCP start_trip leaves it: the Plan tab&apos;s &quot;No plan yet&quot; message</span>
                </li>
            </ul>
            <details className="dev-notes">
                <summary>What start_trip asks an agent&apos;s user before planning</summary>
                <pre className="log">{QUESTIONS.map(questionLine).join("\n")}</pre>
            </details>
            <p className="muted">
                An agent&apos;s edit showing up live: open a trip in another tab and press reschedule below; the edits over MCP save the same way. The
                elicitation form needs a real MCP client with a session (not the stateless /api/mcp).
            </p>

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
                <pre className="log" ref={(el) => el?.scrollTo(0, el.scrollHeight)}>
                    {log.join("\n")}
                </pre>
            )}
            {unsaved && <TripView key={shown} initial={unsaved} />}
        </section>
    );
}
