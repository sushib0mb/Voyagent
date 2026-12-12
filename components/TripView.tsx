"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Itinerary from "@/components/Itinerary";
import TripMissing, { isMissing, MISSING } from "@/components/TripMissing";
import { announceDates, announceSaved, useHeadActions } from "@/components/TripPageHead";
import BudgetEditor from "@/components/BudgetEditor";
import ChangePlan from "@/components/ChangePlan";
import ChooseBase from "@/components/ChooseBase";
import { stayLabel } from "@/lib/cities";
import FlightsCard, { type Flights } from "@/components/FlightsCard";
import type { Focus } from "@/components/TripMap";
import { listExpenses } from "@/components/moneyClient";
import { checkPlan, failureText, revisePlan, statusText, streamPlan, type Plan } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { cityBaseId, citiesWithoutHotel, withHotel, type HotelOptions } from "@/lib/hotels";
import { plannedTotal, withBudget, type Expense } from "@/lib/money";
import { watchTrip } from "@/lib/supabase/browser";
import type { Draft, Place, TripState } from "@/lib/types";

// the map needs the browser
const TripMap = dynamic(() => import("@/components/TripMap"), { ssr: false });

const SIGNS = ["*", "†", "‡", "§", "¶"];


// one trip: summary, map, itinerary, remove a stop and ask for a change. with an id it loads the saved trip and
// autosaves every change to it; with only a plan (saving is off on this server) it shows that plan unsaved
type Props = { id: string; initial?: undefined } | { id?: undefined; initial: Plan };

export default function TripView({ id, initial }: Props) {
    const [plan, setPlanState] = useState<Plan | null>(initial ?? null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [log, setLog] = useState<string[]>([]);
    const [busy, setBusy] = useState(!!id);
    const [instruction, setInstruction] = useState("");
    // whether the ask-for-a-change field is open
    const [asking, setAsking] = useState(false);
    // what the map shows and points at, shared with the itinerary
    // the timetable and the map show one day at a time, the first to begin with; null shows every day
    const [day, setDay] = useState<number | null>(0);
    const [focus, setFocus] = useState<Focus | null>(null);
    // the replan in progress, so it can be stopped before it spends more tokens
    const [running, setRunning] = useState<AbortController | null>(null);
    const saved = useSavedTrips({ list: false });
    const { open, isNewer } = saved;
    // set when the trip was changed somewhere else, e.g. by the user's agent, and reloaded here
    const [liveNote, setLiveNote] = useState<string | null>(null);
    // a trip shared with this user: shown, never changed
    const [viewer, setViewer] = useState(false);
    // hotels the "Choose your base" card offers, shown on the map while it is open
    const [hotels, setHotels] = useState<HotelOptions | null>(null);
    // the trip's expenses, for "I paid" and "paid 24 USD" on each stop; null until loaded (or when they cannot be)
    const [expenses, setExpenses] = useState<Expense[] | null>(null);

    // the days and the map fill the rest of the screen: the days scroll, the map stays put
    const body = useRef<HTMLDivElement>(null);
    useFitToScreen(body);
    const actions = useHeadActions();

    const addLog = (...lines: string[]) => setLog((l) => [...l, ...lines]);

    // a link to one day (#day-3, e.g. from a problem on the Prepare tab) opens that day once the plan is here
    const loaded = plan !== null;
    useEffect(() => {
        if (!loaded) return;
        const fromLink = () => {
            const m = /^#day-(\d+)$/.exec(window.location.hash);
            if (!m) return;
            setDay(Number(m[1]) - 1);
            setFocus(null);
            requestAnimationFrame(() => document.getElementById(`day-${m[1]}`)?.scrollIntoView({ block: "start" }));
        };
        fromLink();
        window.addEventListener("hashchange", fromLink);
        return () => window.removeEventListener("hashchange", fromLink);
    }, [loaded]);
    const fail = (e: unknown) => addLog(failureText(e));

    // loads the saved trip, which also makes it the one later saves update
    function load(tripId: string) {
        setBusy(true);
        return open(tripId)
            .then((trip) => {
                setPlanState({ intake: trip.intake, draft: trip.draft, evaluation: trip.evaluation, registry: trip.registry });
                setViewer(trip.role === "viewer");
                setLoadError(null);
            })
            .catch((e: unknown) => setLoadError(isMissing(e) ? MISSING : e instanceof Error ? e.message : String(e)))
            .finally(() => setBusy(false));
    }

    useEffect(() => {
        if (!id || !saved.available) return;
        let live = true;
        open(id)
            .then((trip) => {
                if (!live) return;
                setPlanState({ intake: trip.intake, draft: trip.draft, evaluation: trip.evaluation, registry: trip.registry });
                setViewer(trip.role === "viewer");
            })
            .catch((e: unknown) => live && setLoadError(isMissing(e) ? MISSING : e instanceof Error ? e.message : String(e)))
            .finally(() => live && setBusy(false));
        return () => {
            live = false;
        };
    }, [id, open, saved.available]);

    useEffect(() => {
        if (!id || !saved.available) return;
        let live = true;
        listExpenses(id)
            .then((list) => live && setExpenses(list))
            .catch(() => live && setExpenses(null));
        return () => {
            live = false;
        };
    }, [id, saved.available]);

    // an edit saved anywhere else, such as by the user's agent over MCP, shows up here without a reload
    useEffect(() => {
        if (!id || !saved.available) return;
        let live = true;
        const stop = watchTrip(id, (version) => {
            void isNewer(id, version).then((newer) => {
                if (!newer || !live) return;
                open(id)
                    .then((trip) => {
                        if (!live) return;
                        setPlanState({ intake: trip.intake, draft: trip.draft, evaluation: trip.evaluation, registry: trip.registry });
                setViewer(trip.role === "viewer");
                        setDay((d) => (d !== null && d < trip.evaluation.days.length ? d : null));
                        setFocus(null);
                        setLiveNote(`updated from elsewhere at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
                    })
                    .catch(() => {});
            });
        });
        return () => {
            live = false;
            stop();
        };
    }, [id, open, isNewer, saved.available]);

    // the shared head shows the dates: a re-plan or an edit from elsewhere can move them
    const startDate = plan?.intake.startDate;
    const nights = plan?.intake.nights;
    useEffect(() => {
        if (id && startDate && nights !== undefined) announceDates(id, startDate, nights);
    }, [id, startDate, nights]);

    // shows a changed plan with the whole trip in view, and saves it over this trip
    function setPlan(next: Plan) {
        setPlanState(next);
        setFocus(null);
        setDay((d) => (d !== null && d < next.evaluation.days.length ? d : null));
        // once saved, the head's next step is read again: a change here (a hotel chosen, a problem fixed) can settle it
        if (id) void saved.save(next).then((r) => r && announceSaved(id));
    }

    function replan(current: Plan) {
        const controller = new AbortController();
        setRunning(controller);
        setBusy(true);
        setLog([]);
        const body = { intake: current.intake, prior: { draft: current.draft, evaluation: current.evaluation, registry: current.registry, instruction } };
        streamPlan(body, controller.signal, addLog, setPlan)
            .catch(fail)
            .finally(() => {
                setRunning(null);
                setBusy(false);
                // the change is made (or stopped): fold the field away again, the log stays to say what happened
                setAsking(false);
            });
    }

    // by position in the day, so removing a sight never takes the meal held at the same place with it. a sight
    // leaves the trip and the days are arranged again; a restaurant is swapped for another one nearby. a plan with
    // no state, e.g. one an agent edited stop by stop, only loses the stop and is checked again
    function removeStop(date: string, index: number) {
        if (!plan) return;
        const stop = plan.draft.days.find((d) => d.date === date)?.stops[index];
        if (!stop) return;
        setBusy(true);
        const state = plan.draft.state;
        if (!state) {
            const draft: Draft = {
                ...plan.draft,
                days: plan.draft.days.map((d) => (d.date === date ? { ...d, stops: d.stops.filter((_, i) => i !== index) } : d)),
            };
            checkPlan(plan.intake, draft, plan.registry)
                .then(setPlan)
                .catch(fail)
                .finally(() => setBusy(false));
            return;
        }
        const { list, meals, rejected = [] } = state;
        const name = stop.name_en ?? plan.registry[stop.place_id]?.name ?? stop.place_id;
        const next: TripState = stop.meal
            ? { list, meals: meals.filter((m) => !(m.date === date && m.kind === stop.meal)), rejected: [...rejected, stop.place_id] }
            : // a removed sight is rejected too, so filling the time it frees never brings it back
              { list: { ...list, items: list.items.filter((i) => i.meal || i.place_id !== stop.place_id) }, meals, rejected: [...rejected, stop.place_id] };
        addLog(stop.meal ? `finding another place for ${stop.meal} instead of ${name}` : `removing ${name} and arranging the days again`);
        revisePlan(plan, next, { fillSights: !stop.meal })
            .then(({ adjustments, ...p }) => {
                setPlan(p);
                addLog(...adjustments);
            })
            .catch(fail)
            .finally(() => setBusy(false));
    }

    // the traveler picked a place to stay: the request names it and the days are arranged around it again, with
    // real transit and no model, then saved like any other change (with the version check)
    // city: on a trip of several cities, the one the hotel is in (0 the first)
    function chooseHotel(place: Place, city = 0) {
        if (!plan) return;
        const next = withHotel(plan, place, city);
        // the planner's own base kept as the hotel: the days already start there, so only the request changes
        if (place.id === cityBaseId(plan.draft, city)) {
            setPlan({ ...plan, intake: next.intake, registry: next.registry, draft: next.draft });
            setHotels(null);
            return;
        }
        setBusy(true);
        setLog([]);
        addLog(`moving your base to ${place.name} and arranging the days around it`);
        const done = next.state
            ? revisePlan({ ...plan, intake: next.intake, registry: next.registry }, next.state).then(({ adjustments, ...p }) => {
                  setPlan(p);
                  addLog(...adjustments);
              })
            : checkPlan(next.intake, next.draft, next.registry).then(setPlan);
        done.then(() => setHotels(null))
            .catch(fail)
            .finally(() => setBusy(false));
    }

    // the traveler added or changed their flights: the airports are found again and the days rebuilt around them,
    // with real transit and no model, then saved like any other change
    function changeFlights(flights: Flights) {
        if (!plan) return;
        const state = plan.draft.state;
        if (!state) return addLog("this trip was planned before rebuilding was possible; ask for the change with Change plan instead");
        setBusy(true);
        setLog([]);
        addLog("finding your airports and arranging the first and last days around your flights");
        revisePlan({ ...plan, intake: { ...plan.intake, ...flights } }, state, { airports: true })
            .then(({ adjustments, ...p }) => {
                setPlan(p);
                addLog(...adjustments);
            })
            .catch(fail)
            .finally(() => setBusy(false));
    }

    if (id && !saved.available) return <p>Saved trips need Supabase, which is not configured on this server.</p>;
    if (loadError === MISSING) return <TripMissing />;
    if (loadError)
        return (
            <p>
                Could not open this trip: {loadError}. <Link href="/trips">Back to my trips</Link>
            </p>
        );
    if (!plan) return <p>Loading trip...</p>;

    const bad = saved.status.kind === "conflict" || saved.status.kind === "error";
    // the whole trip's budget, and problems that belong to no day, as footnotes marked with signs so they never
    // clash with a day's letters
    const t = plan.evaluation.totals;
    // meals are left out, also for trips checked before they were (their saved total still has them)
    const total = plannedTotal(plan.intake, plan.evaluation);
    const over = total > t.budget;
    // the budget note is worded again from the days, so an older saved note that still counted meals never shows
    const tripNotes = withBudget(plan, t.budget).evaluation.issues
        .filter((i) => !i.day && (i.level === "error" || i.code === "over_budget"))
        .map((i, n) => ({ mark: SIGNS[n % SIGNS.length], text: i.message, error: i.level === "error", budget: i.code === "over_budget" }));
    const budgetMarks = tripNotes.filter((n) => n.budget).map((n) => n.mark);
    const quiet = saved.status.kind === "saved" || saved.status.kind === "idle";
    // while something runs, the planner's latest line is the head's status; the full log is in the change panel
    const activity = busy && log.length ? log[log.length - 1] : "";
    // the plan's own actions sit on the right of the shared head (TripPageHead), beside the trip's name: what is
    // saving, the budget, and the change button. without the head (it is still loading) they stay above the days
    const bar = (
        <div className="trip-bar">
            {/* saving is quiet when it works: only an unsaved plan, a save in progress or a problem is shown */}
            <span role="status" className={`trip-status${bad ? " is-bad" : ""}`}>
                {!id ? "not saved: saving is off on this server" : !quiet ? statusText(saved.status) : activity}{" "}
                {saved.status.kind === "conflict" && id && (
                    <button type="button" onClick={() => load(id)}>
                        reload latest
                    </button>
                )}
            </span>
            {plan.draft.days.length > 0 && (
                <span className={`trip-budget${over ? " is-bad" : ""}`}>
                    <b>{Math.round(total)}</b> of{" "}
                    {viewer ? (
                        `${t.budget} ${plan.intake.currency}`
                    ) : (
                        <BudgetEditor value={t.budget} currency={plan.intake.currency} disabled={busy} onSave={(b) => setPlan(withBudget(plan, b))} />
                    )}
                    {budgetMarks.length > 0 && <sup className="mark">{budgetMarks.join(" ")}</sup>}
                </span>
            )}
            {viewer && <span className="people-tag">shared with you</span>}
            {plan.draft.days.length > 0 && !viewer && (
                <ChangePlan open={asking} onOpen={setAsking} instruction={instruction} onInstruction={setInstruction} onSubmit={() => replan(plan)} running={running} busy={busy} log={log} />
            )}
        </div>
    );
    return (
        <section className="trip trip--plan">
            {actions ? createPortal(bar, actions) : bar}
            {tripNotes.length > 0 && (
                <ol className="notes trip-notes" aria-label="notes for the whole trip">
                    {tripNotes.map((n) => (
                        <li key={n.mark} className={n.error ? "is-error" : undefined}>
                            <b>{n.mark}</b>
                            <span>{n.text}</span>
                        </li>
                    ))}
                </ol>
            )}
            {liveNote && <p role="status">{liveNote}</p>}
            {plan.draft.days.length === 0 ? (
                <p>No plan yet. If your agent is planning this trip, it appears here as soon as the agent finalizes it.</p>
            ) : (
                <div className="trip-body" ref={body}>
                    <div className="trip-main">
                        {!viewer && citiesWithoutHotel(plan.intake).length > 0 && (
                            <ChooseBase
                                plan={plan}
                                busy={busy}
                                cities={citiesWithoutHotel(plan.intake).map((k) => ({ k, name: stayLabel(plan.intake, k) }))}
                                onOptions={setHotels}
                                onPick={chooseHotel}
                            />
                        )}
                        {!viewer && <FlightsCard key={`${plan.intake.arrivalTime}|${plan.intake.departureTime}`} intake={plan.intake} busy={busy} onSave={changeFlights} />}
                        <Itinerary
                            reasons={Object.fromEntries(plan.draft.days.map((d) => [d.date, d.reason ?? ""]))}
                            evaluation={plan.evaluation}
                            registry={plan.registry}
                            currency={plan.intake.currency}
                            busy={busy}
                            onRemove={viewer ? undefined : removeStop}
                            pay={id && expenses ? { tripId: id, expenses } : undefined}
                            focus={focus}
                            day={day}
                            onDay={(d) => (setDay(d), setFocus(null))}
                            onFocus={(f) => {
                                // a step picked in the list shows on the map; switch to its day when one other day is shown
                                if (f && day !== null && day !== f.day) setDay(f.day);
                                setFocus(f);
                            }}
                        />
                    </div>
                    <aside className="trip-map" aria-label="map">
                        <TripMap evaluation={plan.evaluation} registry={plan.registry} hotelId={plan.draft.hotel_place_id} candidates={hotels?.options} day={day} onDay={(d) => (setDay(d), setFocus(null))} focus={focus} onFocus={setFocus} />
                    </aside>
                </div>
            )}
        </section>
    );
}

// sets --fit-height on the element to the screen height left below its top, kept current as the page above it
// changes (notes appear, the window resizes), so the element fills the rest of the screen and nothing scrolls
// the page itself
function useFitToScreen(ref: React.RefObject<HTMLElement | null>) {
    useLayoutEffect(() => {
        const fit = () => {
            const el = ref.current;
            if (!el) return;
            const top = el.getBoundingClientRect().top + window.scrollY;
            el.style.setProperty("--fit-height", `${Math.max(0, window.innerHeight - top - 16)}px`);
        };
        fit();
        // the page growing, or the shared head above changing height once the trip's name arrives
        const watch = new ResizeObserver(fit);
        watch.observe(document.body);
        const head = document.querySelector(".trip-header");
        if (head) watch.observe(head);
        window.addEventListener("resize", fit);
        return () => {
            watch.disconnect();
            window.removeEventListener("resize", fit);
        };
    }, [ref]);
}
