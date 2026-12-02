"use client";

import type { ReactNode } from "react";
import { PACE_DAY } from "@/lib/rules";
import { addDays, minToHhmm } from "@/lib/time";
import type { GetAround, Intake, Pace } from "@/lib/types";

interface Props {
    intake: Intake;
    busy: boolean;
    onChange: (intake: Intake) => void;
    onSubmit: () => void;
}

const PACES: { value: Pace; label: string }[] = [
    { value: "relaxed", label: "relaxed" },
    { value: "normal", label: "normal" },
    { value: "packed", label: "packed" },
];

const MODES: { value: GetAround; label: string; hint: string }[] = [
    { value: "mix", label: "transit + taxi", hint: "public transit, a taxi when it saves a lot of time" },
    { value: "transit", label: "transit only", hint: "never a taxi; long gaps are walked" },
    { value: "car", label: "rental car", hint: "drives between stops, parking included" },
];

const day = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
    return (
        <label className={`field ${className ?? ""}`}>
            <span className="field-label">{label}</span>
            {children}
            {hint && <span className="field-hint">{hint}</span>}
        </label>
    );
}

// a number with minus and plus buttons, for small counts like nights and travelers
function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
    const set = (n: number) => onChange(Math.min(max, Math.max(min, n)));
    return (
        <div className="stepper" role="group" aria-label={label}>
            <button type="button" onClick={() => set(value - 1)} disabled={value <= min} aria-label={`fewer ${label}`}>
                <svg viewBox="0 0 12 12" aria-hidden>
                    <path d="M2.5 6h7" />
                </svg>
            </button>
            <input type="number" inputMode="numeric" min={min} max={max} value={value} onChange={(e) => set(Number(e.target.value) || min)} aria-label={label} />
            <button type="button" onClick={() => set(value + 1)} disabled={value >= max} aria-label={`more ${label}`}>
                <svg viewBox="0 0 12 12" aria-hidden>
                    <path d="M2.5 6h7M6 2.5v7" />
                </svg>
            </button>
        </div>
    );
}

// one choice out of a few, as real radio buttons so the keyboard and screen readers handle it
function Segmented<T extends string>({ name, value, options, onChange }: { name: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
    return (
        <div className="segmented" role="radiogroup">
            {options.map((o) => (
                <label key={o.value} className={value === o.value ? "is-on" : undefined}>
                    <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
                    {o.label}
                </label>
            ))}
        </div>
    );
}

export default function TripForm({ intake, busy, onChange, onSubmit }: Props) {
    const set = <K extends keyof Intake>(key: K, value: Intake[K]) => onChange({ ...intake, [key]: value });
    const end = intake.startDate ? addDays(intake.startDate, intake.nights) : "";
    const pace = PACE_DAY[intake.pace];
    const mode = MODES.find((m) => m.value === intake.getAround)!;
    // what the folded flights section says while closed
    const flights =
        intake.arrivalAirport || intake.departureAirport
            ? [intake.arrivalAirport && `land ${intake.arrivalAirport} ${intake.arrivalTime}`, intake.departureAirport && `leave ${intake.departureAirport} ${intake.departureTime}`].filter(Boolean).join("  ·  ")
            : null;
    const hasFlights = !!(intake.arrivalAirport || intake.arrivalTime || intake.departureAirport || intake.departureTime);

    return (
        <form
            className="trip-form"
            onSubmit={(e) => {
                e.preventDefault();
                onSubmit();
            }}
        >
            <fieldset className="form-group">
                <legend>The trip</legend>
                <div className="form-group-body">
                    <div className="form-row form-row--lead">
                        <Field label="where to" className="field--wide">
                            <input className="input input--large" value={intake.destination} onChange={(e) => set("destination", e.target.value)} placeholder="a city, e.g. Lisbon" required />
                        </Field>
                        <Field label="first day" hint={intake.startDate ? `${day(intake.startDate)} → ${day(end)}` : undefined}>
                            <input className="input" type="date" value={intake.startDate} onChange={(e) => set("startDate", e.target.value)} required />
                        </Field>
                        <Field label="nights">
                            <Stepper label="nights" value={intake.nights} min={0} max={14} onChange={(n) => set("nights", n)} />
                        </Field>
                    </div>
                    <div className="form-row">
                        <Field label="adults">
                            <Stepper label="adults" value={intake.adults} min={1} max={12} onChange={(n) => set("adults", n)} />
                        </Field>
                        <Field label="kids">
                            <Stepper label="kids" value={intake.kids} min={0} max={12} onChange={(n) => set("kids", n)} />
                        </Field>
                        <Field label="staying near" hint="a hotel, station or area; leave empty to let the planner choose" className="field--wide">
                            <input className="input" value={intake.hotel} onChange={(e) => set("hotel", e.target.value)} placeholder="e.g. Shinjuku Station" />
                        </Field>
                    </div>
                    {!intake.hotel.trim() && (
                        <div className="form-row">
                            <Field label="want help choosing where to stay?" hint="yes: the plan suggests three hotels near your sights, timed by transit" className="field--wide">
                                <Segmented
                                    name="hotelHelp"
                                    value={intake.hotelHelp === false ? "no" : "yes"}
                                    options={[
                                        { value: "yes", label: "yes, show me options" },
                                        { value: "no", label: "no thanks" },
                                    ]}
                                    onChange={(v) => set("hotelHelp", v === "yes")}
                                />
                            </Field>
                        </div>
                    )}
                </div>
            </fieldset>

            {/* optional, so folded away; the summary says what is set without opening it */}
            <details className="form-group form-fold">
                <summary>
                    <span className="form-fold-title">Flights</span>
                    <span className="form-fold-note">{flights ?? "None. Optional: add them and the first and last day are planned around them."}</span>
                    <svg className="form-fold-chevron" viewBox="0 0 12 12" aria-hidden="true">
                        <path d="M2.5 4.5L6 8l3.5-3.5" />
                    </svg>
                </summary>
                <div className="form-group-body">
                    <div className="form-row">
                        <Field label="arrive at">
                            <input className="input" value={intake.arrivalAirport} onChange={(e) => set("arrivalAirport", e.target.value)} placeholder="airport" />
                        </Field>
                        <Field label="landing">
                            <input className="input" type="time" value={intake.arrivalTime} onChange={(e) => set("arrivalTime", e.target.value)} />
                        </Field>
                        <Field label="leave from">
                            <input className="input" value={intake.departureAirport} onChange={(e) => set("departureAirport", e.target.value)} placeholder="airport" />
                        </Field>
                        <Field label="takeoff">
                            <input className="input" type="time" value={intake.departureTime} onChange={(e) => set("departureTime", e.target.value)} />
                        </Field>
                    </div>
                    <div className="form-fold-foot">
                        <span className="field-hint">Leave these empty if you are not flying, or fill in just one way. An airport needs its time to be planned around.</span>
                        {hasFlights && (
                            <button type="button" onClick={() => onChange({ ...intake, arrivalAirport: "", arrivalTime: "", departureAirport: "", departureTime: "" })}>
                                Remove flights
                            </button>
                        )}
                    </div>
                </div>
            </details>

            <fieldset className="form-group">
                <legend>How the days feel</legend>
                <div className="form-group-body">
                    <div className="form-row">
                        <Field label="pace" className="field--wide" hint={`out ${minToHhmm(pace.start)}, back ${minToHhmm(pace.backFrom)}–${minToHhmm(pace.backBy)}`}>
                            <Segmented name="pace" value={intake.pace} options={PACES} onChange={(v) => set("pace", v)} />
                        </Field>
                        <Field label="getting around" hint={mode.hint} className="field--wide">
                            <Segmented name="getAround" value={intake.getAround} options={MODES} onChange={(v) => set("getAround", v)} />
                        </Field>
                    </div>
                    <div className="form-row">
                        <Field label="longest walk" hint="minutes between stops">
                            <input className="input input--short" type="number" min={5} max={60} value={intake.maxWalkMin} onChange={(e) => set("maxWalkMin", Number(e.target.value))} />
                        </Field>
                        {intake.getAround === "car" && (
                            <Field label="car per day">
                                <input className="input input--short" type="number" min={0} value={intake.carDailyRate} onChange={(e) => set("carDailyRate", Number(e.target.value))} />
                            </Field>
                        )}
                    </div>
                    <Field label="interests and must-sees" hint="the planner mixes these with the city's best-known sights">
                        <textarea className="input" rows={3} value={intake.interests} onChange={(e) => set("interests", e.target.value)} placeholder="e.g. temples, ramen, a sunset view, the Ghibli Museum" />
                    </Field>
                </div>
            </fieldset>

            <fieldset className="form-group">
                <legend>Budget</legend>
                <div className="form-group-body">
                    <Field label="for the whole trip" hint="sights, tickets and local transport. Meals, the hotel and flights are not included">
                        <div className="money">
                            <input className="input input--short" type="number" min={0} step={10} value={intake.budget} onChange={(e) => set("budget", Number(e.target.value))} aria-label="budget" />
                            <input className="input input--code" value={intake.currency} maxLength={3} onChange={(e) => set("currency", e.target.value.toUpperCase())} aria-label="currency" />
                        </div>
                    </Field>
                </div>
            </fieldset>

            {/* stays at the bottom of the screen while the form scrolls, so the button is always in reach */}
            <div className="form-foot">
                <span className="form-foot-note">{busy ? "Planning takes a few minutes." : "Takes a few minutes. Every leg is checked before you see it."}</span>
                <button type="submit" className="btn-primary" disabled={busy || !intake.destination.trim()}>
                    {busy ? "Planning…" : "Plan trip"}
                </button>
            </div>
        </form>
    );
}
