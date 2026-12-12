"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import TripView from "@/components/TripView";
import { checkPlan, failureText, readJson, statusText, type Plan } from "@/components/planClient";
import { addExpense, confirmPayment, listExpenses, listPayments, recordPayment } from "@/components/moneyClient";
import { addPerson, listPeople } from "@/components/shareClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { moveEvaluation, withTravelerEdits } from "@/lib/devPastTrip";
import { onPretendToday, pretendTime, pretendToday, setPretendTime, setPretendToday } from "@/lib/devClock";
import { QUESTIONS, questionLine } from "@/lib/intakeQuestions";
import { SETTLE_ANCHOR } from "@/lib/closeTrip";
import { TINY_MIN } from "@/lib/leaveNow";
import { daySteps } from "@/lib/mapData";
import { plannedTotal, withBudget } from "@/lib/money";
import { paidPrefill } from "@/lib/paid";
import { settle } from "@/lib/settle";
import { shiftWeeks, upcoming } from "@/lib/sampleDates";
import { addDays, minToHhmm } from "@/lib/time";
import { isMultiCity, tripCities } from "@/lib/cities";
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
    const today = useSyncExternalStore(onPretendToday, pretendToday, () => null);
    const time = useSyncExternalStore(onPretendToday, pretendTime, () => null);
    const picked = saved.trips.find((t) => t.id === tripId);

    // pretends today is a day relative to the picked trip, then opens the tab where that phase shows
    function pretend(date: string | null, open?: "plan" | "prepare" | "expenses", hash = "") {
        setPretendToday(date);
        addLog(date ? `pretending today is ${date}` : "back to the real date");
        if (open && picked) router.push(`/trips/${picked.id}${open === "plan" ? "" : `/${open}`}${hash}`);
    }

    // the Today tab at a time of day on day 2 (the trip's own time zone): the live timeline mid-day
    function pretendAt(time: string | null) {
        setPretendTime(time);
        addLog(time ? `pretending it is ${time} trip time` : "back to the real time of day");
    }

    // sets the picked trip's budget to half of what the plan expects to spend, so Money shows the over-budget
    // projection and the re-plan that leaves paid sights out
    const overBudget = () =>
        act(async () => {
            const plan = await target();
            const half = Math.max(1, Math.round(plannedTotal(plan.intake, plan.evaluation) / 2));
            addLog(`budget set to ${half} ${plan.intake.currency}`);
            await keep(withBudget(plan, half), false);
        });

    // adds "Sam" to the picked trip (when only the owner is on it) and an expense the owner paid for everyone, so
    // the settle-up shows a payment to make, with "Mark as paid", and the Wrap up tab its settle-up item
    const sharedExpense = () =>
        act(async () => {
            if (!picked) throw new Error("pick a saved trip first");
            let folks = await listPeople(picked.id);
            if (folks.length < 2) folks = [...folks, await addPerson(picked.id, "Sam")];
            const me = folks[0];
            const plan = await target();
            await addExpense(picked.id, { amount: 80, currency: plan.intake.currency, category: "activity", note: "dev: shared tickets", day: picked.startDate || null, placeId: null, split: folks.length, paidBy: me.id, sharedWith: null });
            addLog(`added an 80 ${plan.intake.currency} expense paid by ${me.name} for ${folks.length} people`);
            router.push(`/trips/${picked.id}/expenses`);
        });

    // "I paid" already used: an expense filled in from the picked trip's first paid sight, as the Money tab's form
    // would save it, then the Plan tab on that day, where the stop shows "paid ... " linking to the expense
    const paidStop = () =>
        act(async () => {
            if (!picked) throw new Error("pick a saved trip first");
            const plan = await target();
            const di = plan.evaluation.days.findIndex((d) => d.stops.some((s) => s.cost > 0 && !s.meal));
            if (di < 0) throw new Error("this trip has no paid sight");
            const day = plan.evaluation.days[di];
            const stop = day.stops.find((s) => s.cost > 0 && !s.meal)!;
            const folks = await listPeople(picked.id).catch(() => []);
            await addExpense(picked.id, { ...paidPrefill(plan.intake, day.date, stop, folks, null), note: "dev: paid from the plan" });
            addLog(`marked ${stop.name} on day ${di + 1} as paid`);
            router.push(`/trips/${picked.id}#day-${di + 1}`);
        });

    // a settled trip: Sam and a shared expense as above (unless the trip already has spending to settle), then every
    // payment the settle-up asks for recorded and confirmed, and today after the trip. Wrap up and Money then show
    // it settled, with the split's download; adding an expense on Money opens it again
    const settledTrip = () =>
        act(async () => {
            if (!picked) throw new Error("pick a saved trip first");
            const plan = await target();
            const currency = plan.intake.currency;
            let folks = await listPeople(picked.id);
            if (folks.length < 2) folks = [...folks, await addPerson(picked.id, "Sam")];
            let spent = await listExpenses(picked.id);
            if (!spent.some((e) => e.paidBy)) {
                spent = [...spent, await addExpense(picked.id, { amount: 80, currency, category: "activity", note: "dev: shared tickets", day: picked.startDate || null, placeId: null, split: folks.length, paidBy: folks[0].id, sharedWith: null })];
                addLog(`added an 80 ${currency} expense paid by ${folks[0].name} for ${folks.length} people`);
            }
            const made = await listPayments(picked.id);
            const name = (pid: string) => folks.find((p) => p.id === pid)?.name ?? "someone";
            for (const t of settle(folks, spent, currency, made).transfers) {
                made.push(await recordPayment(picked.id, { ...t, currency }));
                addLog(`recorded: ${name(t.from)} paid ${name(t.to)} ${t.amount.toFixed(2)} ${currency}`);
            }
            for (const p of made.filter((x) => !x.confirmedAt))
                await confirmPayment(picked.id, p.id).then(
                    () => addLog(`confirmed as ${name(p.to)}`),
                    // only the account tied to the person who received it can confirm
                    () => addLog(`${name(p.to)} must confirm ${p.amount.toFixed(2)} ${p.currency} from their own account`),
                );
            pretend(addDays(picked.startDate, picked.nights + 1), "expenses", `#${SETTLE_ANCHOR}`);
        });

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
    // hotel stays as the planner's base, and the Plan tab shows the "Choose your base" card. a sample of several
    // cities loses every city's hotel, and the later cities start from their centre, as start_trip leaves them
    const loadSample = (sample: Sample, noHotel = false, weeks = 0) =>
        act(async () => {
            // a sample whose dates have passed moves forward by whole weeks, so timetables and hours still apply;
            // weeks moves it further, e.g. into the other season
            const moved = shiftWeeks(upcoming(sample, new Date().toISOString().slice(0, 10)), weeks);
            const { name, draft } = moved;
            const intake = noHotel ? { ...moved.intake, hotel: "", hotelHelp: true, moreCities: moved.intake.moreCities?.map((c) => ({ ...c, hotel: "" })) } : moved.intake;
            const registry = { ...moved.registry };
            if (noHotel) for (const k of (intake.moreCities ?? []).keys()) if (registry[`CITY${k + 1}`]) registry[`HOTEL${k + 1}`] = { ...registry[`CITY${k + 1}`], id: `HOTEL${k + 1}` };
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

    // the running-late demo in one click: the Boston sample saved as a new trip, the clock at 11:30 on day 2 and the
    // Today tab open. a 30 minute delay there pushes two sights to day 4, and day 4 then loses one of its own, so the
    // re-plan's "Moved or left out" box shows a move and a sight left out, each with its keep/move/leave-out menu
    const runningLateDemo = () =>
        act(async () => {
            if (!saved.available) throw new Error("the demo opens a saved trip's Today tab, which needs Supabase");
            const boston = SAMPLES.find((s) => s.name === "boston") ?? SAMPLES[0];
            const { intake, draft, registry } = upcoming(boston, new Date().toISOString().slice(0, 10));
            setLog([`checking the ${boston.name} sample plan for the running-late demo, no claude call`]);
            const plan = await checkPlan(intake, draft, registry);
            saved.startNew();
            const result = await saved.save(plan);
            if (!result) return addLog("not saved; see the status above");
            setPretendTime("11:30");
            setPretendToday(addDays(intake.startDate, 1));
            addLog("pretending it is day 2 at 11:30: on Today, press Re-plan the rest of today (30 min)");
            router.push(`/trips/${result.id}/prepare`);
        });

    // the leave-now reminder in one click: the Boston sample saved as a new trip and the Today tab open on day 2, a
    // few minutes before (or after, `offset` > 0) the leave-by time of the first ride from late morning on that
    // still has a stop after it. the pretend time stands still, so the banner stays; moving the time in the dev
    // drawer to the leave-by minute shows "Leave now" (and the notification, once turned on)
    const leaveNowDemo = (offset: number) =>
        act(async () => {
            if (!saved.available) throw new Error("the demo opens a saved trip's Today tab, which needs Supabase");
            const boston = SAMPLES.find((s) => s.name === "boston") ?? SAMPLES[0];
            const { intake, draft, registry } = upcoming(boston, new Date().toISOString().slice(0, 10));
            setLog([`checking the ${boston.name} sample plan for the leave-now demo, no claude call`]);
            const plan = await checkPlan(intake, draft, registry);
            const day = plan.evaluation.days[1] ?? plan.evaluation.days[0];
            const rides = daySteps(day)
                .filter((s, i, all) => day.legs[s.leg].minutes >= TINY_MIN && all.slice(i).some((x) => x.stop !== null))
                .map((s) => day.legs[s.leg]);
            const leg = rides.find((l) => l.mode === "transit" && l.departMin >= 11 * 60) ?? rides.find((l) => l.departMin >= 11 * 60) ?? rides[0];
            if (!leg) throw new Error("no ride on that day to leave for");
            saved.startNew();
            const result = await saved.save(plan);
            if (!result) return addLog("not saved; see the status above");
            const at = Math.round(leg.departMin) + offset;
            setPretendTime(minToHhmm(at));
            setPretendToday(day.date);
            addLog(
                `pretending it is ${minToHhmm(at)} on ${day.date}: the ride to ${registry[leg.toId]?.name ?? leg.toId} leaves by ${minToHhmm(leg.departMin)}`,
                `set the time to ${minToHhmm(leg.departMin)} in the dev drawer for "Leave now" (and the notification, once turned on), later for "late"`,
            );
            router.push(`/trips/${result.id}/prepare`);
        });

    // two trips already taken, for the Profile page's "What Voyagent knows about you": the Boston and Tokyo samples
    // with churches and shrines removed, museums kept as must-sees, a late start and a slower day each, checked on
    // upcoming dates (timetables exist) and then moved back by whole weeks so they are over
    const pastTrips = () =>
        act(async () => {
            if (!saved.available) throw new Error("the profile learns from saved trips, which needs Supabase");
            const today = new Date().toISOString().slice(0, 10);
            setLog(["saving two past trips for the profile, no claude call"]);
            const trips = [
                { name: "boston", weeks: 20, said: { text: "skip the churches, more museums instead", via: "web" as const } },
                { name: "tokyo", weeks: 40, said: { text: "we have seen enough shrines, and mornings are slow for us", via: "agent" as const } },
            ];
            for (const { name, weeks, said } of trips) {
                const sample = SAMPLES.find((s) => s.name === name);
                if (!sample) continue;
                const ahead = withTravelerEdits(upcoming(sample, today), said);
                const checked = await checkPlan(ahead.intake, ahead.draft, ahead.registry);
                const back = Math.ceil((Date.parse(ahead.intake.startDate) - Date.parse(today)) / (7 * 86400000)) + weeks;
                const past = shiftWeeks({ ...ahead, draft: checked.draft }, -back);
                saved.startNew();
                const result = await saved.save({ ...checked, intake: past.intake, draft: past.draft, evaluation: moveEvaluation(checked.evaluation, -back * 7) });
                if (!result) return addLog("not saved; see the status above");
                addLog(`saved ${sample.intake.destination}, ${past.intake.startDate}`);
            }
            router.push("/account#knows");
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
                            Load {tripCities(s.intake)}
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
                            {tripCities(s.intake)} without a hotel
                        </button>
                        <span>
                            {isMultiCity(s.intake) ? "every city's hotel cleared and help asked for: the card has a switch per city, each timed against its own sights; " : ""}the sample with its hotel cleared and help asked for: the Plan tab&apos;s &quot;Choose your base&quot; card (it times three hotels by transit, about a minute), and &quot;Choose where to stay&quot; on Prepare
                        </span>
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

            <h2>See a condition: running late</h2>
            <ul className="dev-conditions">
                <li>
                    <button type="button" disabled={busy || !saved.available} onClick={runningLateDemo}>
                        Running late: moved and left out
                    </button>
                    <span>
                        a new Boston trip, day 2 at 11:30 on the Today tab. Press &quot;Re-plan the rest of today&quot; at 30 min (about a minute): Old North Church
                        and Skinny House move to day 4 and Massachusetts State House is left out of day 4. Change their menus (e.g. leave Skinny House out, keep
                        the State House on day 4) and &quot;Re-plan with my changes&quot;. Uses real timetables, so the exact moves can vary
                    </span>
                </li>
            </ul>

            <h2>See a condition: leave-now reminders</h2>
            <ul className="dev-conditions">
                <li>
                    <button type="button" disabled={busy || !saved.available} onClick={() => leaveNowDemo(-6)}>
                        Leave in a few minutes
                    </button>
                    <span>
                        a new Boston trip, day 2 on the Today tab six minutes before a ride&apos;s leave-by time: the yellow &quot;Leave in 6 min&quot; banner.
                        Press &quot;Remind me when to leave&quot;, then set the dev drawer&apos;s time to the leave-by minute for &quot;Leave now&quot; and the
                        browser notification (only while the page is open). Play the trip shows the banners on the fast clock
                    </span>
                </li>
                <li>
                    <button type="button" disabled={busy || !saved.available} onClick={() => leaveNowDemo(8)}>
                        Late for a ride
                    </button>
                    <span>the same, eight minutes after the leave-by time: the red &quot;You are 8 min late: re-plan the rest of today&quot; banner (the re-plan takes about a minute); &quot;On my way&quot; hides it</span>
                </li>
            </ul>

            <h2>See a condition: what Voyagent knows about you</h2>
            <ul className="dev-conditions">
                <li>
                    <button type="button" disabled={busy || !saved.available} onClick={pastTrips}>
                        Two past trips for the profile
                    </button>
                    <span>
                        saves Boston and Tokyo as trips that are over, with the churches and shrines removed, museums kept by the traveler, day 2 started at
                        10:30, day 3 slowed down and a change asked for in their own words (one typed, one from an agent), then opens the Profile page. A new plan reads those lines (two checks, about two minutes)
                    </span>
                </li>
            </ul>

            <h2>See a condition: before-trip help</h2>
            <p>
                The Prepare tab&apos;s bookings, entry rules, good-to-know and packing list come from tables in lib/beforeTrip.ts (no Claude). The samples are in
                winter; these load one half a year later, for the warm-weather packing list (Bangkok: the wet season). The booking deadlines are under
                &quot;dates and budget&quot; below, once a saved trip is picked.
            </p>
            <ul className="dev-conditions">
                {SAMPLES.map((s) => (
                    <li key={s.name}>
                        <button type="button" disabled={busy} onClick={() => loadSample(s, false, 26)}>
                            {s.intake.destination} in summer
                        </button>
                        <span>the sample 26 weeks later: Prepare packs for the heat (and rain), the weekdays and so the plan stay the same</span>
                    </li>
                ))}
            </ul>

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

            <h2>See a condition: dates and budget</h2>
            <p>
                Features that only show in a certain state of a trip. The date is pretended in this browser only and shown in a strip at the top of every page.
                {today ? ` Now pretending ${today}.` : " Using the real date."}
            </p>
            {saved.available && !picked && <p className="muted">Pick a saved trip above for the shortcuts tied to its dates.</p>}
            {picked && picked.startDate && (
                <ul className="dev-conditions">
                    <li>
                        <button type="button" onClick={() => pretend(addDays(picked.startDate, -7), "prepare")}>
                            Before the trip
                        </button>
                        <span>a week ahead: the Prepare checklist, the next step, the countdown</span>
                    </li>
                    <li>
                        <button type="button" onClick={() => pretend(addDays(picked.startDate, -30), "prepare")}>
                            Booking deadlines ahead
                        </button>
                        <span>a month ahead: sights to book with their &quot;book by&quot; dates still to come (Boston: the Gardner Museum)</span>
                    </li>
                    <li>
                        <button type="button" onClick={() => pretend(addDays(picked.startDate, -2), "prepare")}>
                            Booking deadlines passed
                        </button>
                        <span>two days ahead: the same sights, now &quot;book now&quot;</span>
                    </li>
                    <li>
                        <button type="button" onClick={() => pretend(addDays(picked.startDate, Math.min(1, picked.nights)), "expenses")}>
                            During: day {Math.min(2, picked.nights + 1)}
                        </button>
                        <span>&quot;add what you spend today&quot;, spending so far and the projection</span>
                    </li>
                    <li>
                        <button
                            type="button"
                            onClick={() => {
                                pretendAt("11:30");
                                pretend(addDays(picked.startDate, Math.min(1, picked.nights)), "prepare");
                            }}
                        >
                            Today, live: day {Math.min(2, picked.nights + 1)} at 11:30
                        </button>
                        <span>the Today tab&apos;s live timeline: now, the next stop with its ride and leave-by time, the rest of the day, you on the map, and Running late (a free rebuild you can keep or discard)</span>
                    </li>
                    <li>
                        <button type="button" onClick={() => pretend(addDays(picked.startDate, Math.min(1, picked.nights)), "prepare", "#play")}>
                            Play the trip
                        </button>
                        <span>
                            the demo: day {Math.min(2, picked.nights + 1)} runs fast on the Today tab, the dot follows the rides, a train runs 30 minutes late and the rest of the day is
                            re-planned (no Claude, nothing saved unless you keep it)
                        </span>
                    </li>
                    <li>
                        <button type="button" onClick={() => pretend(addDays(picked.startDate, picked.nights + 1), "expenses")}>
                            After the trip
                        </button>
                        <span>the recap, the final settle-up, the trip under Past on My trips (opens on Money)</span>
                    </li>
                    <li>
                        <button type="button" disabled={busy} onClick={overBudget}>
                            Over budget
                        </button>
                        <span>sets the budget to half the plan: the warning, the projection and the re-plan on Money</span>
                    </li>
                    <li>
                        <button type="button" disabled={busy} onClick={sharedExpense}>
                            A shared expense
                        </button>
                        <span>adds Sam and an expense you paid for everyone: the settle-up with Mark as paid on Money (and on Wrap up after the trip)</span>
                    </li>
                    <li>
                        <button type="button" disabled={busy} onClick={paidStop}>
                            A stop already paid
                        </button>
                        <span>
                            adds an expense for the first paid sight, as &quot;I paid&quot; would, and opens its day on the Plan tab: the stop shows &quot;paid ...&quot;
                            linking to it on Money. Every other paid stop offers &quot;I paid&quot; (a free one once its row is picked; on Today once it is under way)
                        </span>
                    </li>
                    <li>
                        <button type="button" disabled={busy} onClick={settledTrip}>
                            A settled trip
                        </button>
                        <span>
                            after the trip, every settle-up payment recorded and confirmed: &quot;Settled&quot; on Money, Wrap up, the next step and My trips, and Download the split (CSV).
                            Add an expense on Money to see it open again
                        </span>
                    </li>
                </ul>
            )}
            <label>
                pretend today is{" "}
                <input type="date" value={today ?? ""} onChange={(e) => pretend(e.target.value || null)} />
            </label>{" "}
            <button type="button" disabled={!today} onClick={() => pretend(null)}>
                use the real date
            </button>{" "}
            <label>
                at{" "}
                <input type="time" value={time ?? ""} onChange={(e) => pretendAt(e.target.value || null)} />
            </label>{" "}
            <button type="button" disabled={!time} onClick={() => pretendAt(null)}>
                use the real time
            </button>
            <h3>Conditions that need a second person or a real event</h3>
            <ul className="dev-notes">
                <li>
                    <b>A member&apos;s view</b> (shared trip, expenses by someone else, History entries): save this account, create an invite link on People,
                    open it in a private window and sign up there.
                </li>
                <li>
                    <b>Live updates</b> (a trip saved elsewhere, e.g. by an agent over MCP): open the trip in another tab, then press reschedule above; the other
                    tab reloads by itself.
                </li>
                <li>
                    <b>Guest notices</b> (save your account first): shown while you are a guest, as now on a fresh browser.
                </li>
                <li>
                    <b>Plan problems</b> (&quot;Fix N problems&quot;, red marks): only when the real check finds one, e.g. remove a stop so a later one arrives after
                    closing.
                </li>
            </ul>

            {log.length > 0 && (
                <pre className="log" ref={(el) => el?.scrollTo(0, el.scrollHeight)}>
                    {log.join("\n")}
                </pre>
            )}
            {unsaved && <TripView key={shown} initial={unsaved} />}
        </section>
    );
}
