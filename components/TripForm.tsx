"use client";

import { useRef, useState, type ReactNode } from "react";
import DateRange from "@/components/DateRange";
import { GET_AROUND_CHOICES, PACE_CHOICES, question } from "@/lib/intakeQuestions";
import { PACE_DAY } from "@/lib/rules";
import { minToHhmm } from "@/lib/time";
import { cityProblems, firstCityNights } from "@/lib/cities";
import type { CityStop, CityTravel, GetAround, Intake, Pace } from "@/lib/types";

interface Props {
    intake: Intake;
    busy: boolean;
    onChange: (intake: Intake) => void;
    onSubmit: () => void;
}

// labels, hints and choices come from the questions an outside agent asks too (lib/intakeQuestions.ts), so the
// form and MCP never drift apart
const PACES = PACE_CHOICES as { value: Pace; label: string }[];
const MODES = GET_AROUND_CHOICES as { value: GetAround; label: string; hint: string }[];
const Q = {
    destination: question("destination"),
    nights: question("nights"),
    adults: question("adults"),
    kids: question("kids"),
    hotel: question("hotel"),
    hotelHelp: question("hotelHelp"),
    arrivalAirport: question("arrivalAirport"),
    arrivalTime: question("arrivalTime"),
    departureAirport: question("departureAirport"),
    departureTime: question("departureTime"),
    pace: question("pace"),
    getAround: question("getAround"),
    maxWalkMin: question("maxWalkMin"),
    carDailyRate: question("carDailyRate"),
    interests: question("interests"),
    budget: question("budget"),
    lodgingNight: question("lodgingNight"),
    flightsCost: question("flightsCost"),
    moreCities: question("moreCities"),
};

const TRAVEL: { value: CityTravel; label: string }[] = [
    { value: "flight", label: "flight" },
    { value: "train", label: "train" },
    { value: "bus", label: "bus" },
    { value: "drive", label: "drive" },
];

// where the trip is based: a place the traveler names, three hotels suggested after planning, or a central spot the
// planner picks (hotel empty, hotelHelp true or false)
type Stay = "known" | "suggest" | "later";
const STAYS: { value: Stay; label: string; hint: string }[] = [
    { value: "known", label: "I know where", hint: "a hotel, station or area" },
    { value: "suggest", label: "suggest hotels", hint: Q.hotelHelp.hint!.replace(/^yes: /, "") },
    { value: "later", label: "decide later", hint: "the plan starts from a central, well-connected spot" },
];

const newCity = (): CityStop => ({ destination: "", nights: 2, hotel: "", lodgingNight: null, travel: "flight", leaveFrom: "", leaveTime: "10:00", arriveAt: "", arriveTime: "12:00", travelCost: null });

// a price that may not be known yet: an empty box is null
const maybe = (s: string) => (s.trim() === "" ? null : Math.max(0, Number(s)));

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

// a later city of the trip and the move there from the city before
function CityFields({ city, index, before, onChange, onRemove }: { city: CityStop; index: number; before: string; onChange: (c: CityStop) => void; onRemove: () => void }) {
    const set = <K extends keyof CityStop>(key: K, value: CityStop[K]) => onChange({ ...city, [key]: value });
    const station = city.travel === "flight" ? "airport" : city.travel === "drive" ? "blank: from the hotel" : "station";
    const from = before.trim() || "the city before";
    return (
        <fieldset className="city-stop">
            <legend>City {index + 2}</legend>
            <div className="form-row">
                <Field label="city" className="field--wide">
                    <input className="input" value={city.destination} onChange={(e) => set("destination", e.target.value)} placeholder="e.g. San Francisco" required />
                </Field>
                <Field label="nights there">
                    <Stepper label={`nights in city ${index + 2}`} value={city.nights} min={0} max={14} onChange={(n) => set("nights", n)} />
                </Field>
                <Field label="staying near" className="field--wide">
                    <input className="input" value={city.hotel} onChange={(e) => set("hotel", e.target.value)} placeholder="a hotel or area; empty: the centre" />
                </Field>
                <Field label="the stay, per night">
                    <input className="input input--short" type="number" min={0} step={10} value={city.lodgingNight ?? ""} placeholder="estimate it" onChange={(e) => set("lodgingNight", maybe(e.target.value))} />
                </Field>
            </div>
            <div className="form-row">
                <Field label={`from ${from} by`} className="field--wide">
                    <Segmented name={`travel-${index}`} value={city.travel} options={TRAVEL} onChange={(v) => set("travel", v)} />
                </Field>
            </div>
            <div className="form-row">
                <Field label="leave from">
                    <input className="input" value={city.leaveFrom} onChange={(e) => set("leaveFrom", e.target.value)} placeholder={station} />
                </Field>
                <Field label="leaves at">
                    <input className="input" type="time" value={city.leaveTime} onChange={(e) => set("leaveTime", e.target.value)} required />
                </Field>
                <Field label="arrive at">
                    <input className="input" value={city.arriveAt} onChange={(e) => set("arriveAt", e.target.value)} placeholder={city.travel === "drive" ? "blank: to the hotel" : station} />
                </Field>
                <Field label="arrives at">
                    <input className="input" type="time" value={city.arriveTime} onChange={(e) => set("arriveTime", e.target.value)} required />
                </Field>
                <Field label="costs, for everyone">
                    <input className="input input--short" type="number" min={0} step={10} value={city.travelCost ?? ""} placeholder="not known" onChange={(e) => set("travelCost", maybe(e.target.value))} />
                </Field>
            </div>
            <div className="form-fold-foot">
                <span className="field-hint">Local times on the day you move: the morning is planned in {from}, the evening here.</span>
                <button type="button" onClick={onRemove}>
                    Remove this city
                </button>
            </div>
        </fieldset>
    );
}

export default function TripForm({ intake, busy, onChange, onSubmit }: Props) {
    const set = <K extends keyof Intake>(key: K, value: Intake[K]) => onChange({ ...intake, [key]: value });
    const [stay, setStay] = useState<Stay>(() => (intake.hotel.trim() ? "known" : intake.hotelHelp === false ? "later" : "known"));
    // the place typed, kept while another choice is tried
    const typed = useRef(intake.hotel);
    const chooseStay = (v: Stay) => {
        if (stay === "known") typed.current = intake.hotel;
        setStay(v);
        onChange({ ...intake, hotel: v === "known" ? typed.current : "", hotelHelp: v !== "later" });
    };
    const stayHint = STAYS.find((x) => x.value === stay)!.hint;
    const pace = PACE_DAY[intake.pace];
    const mode = MODES.find((m) => m.value === intake.getAround)!;
    // what the folded flights section says while closed
    const flights =
        intake.arrivalAirport || intake.departureAirport
            ? [intake.arrivalAirport && `land ${intake.arrivalAirport} ${intake.arrivalTime}`, intake.departureAirport && `leave ${intake.departureAirport} ${intake.departureTime}`].filter(Boolean).join("  ·  ")
            : null;
    const hasFlights = !!(intake.arrivalAirport || intake.departureAirport);
    // an airport is planned around its landing or takeoff, which is the arrive or leave time picked with the dates
    const untimed = [intake.arrivalAirport.trim() && !intake.arrivalTime && "arrive", intake.departureAirport.trim() && !intake.departureTime && "leave"].filter(Boolean);
    const cities = intake.moreCities ?? [];
    const setCities = (next: CityStop[]) => set("moreCities", next);
    const cityIssues = cityProblems(intake);
    const first = intake.destination.trim() || "the first city";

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
                        <Field label={Q.destination.label} className="field--wide">
                            <input className="input input--large" value={intake.destination} onChange={(e) => set("destination", e.target.value)} placeholder="a city, e.g. Lisbon" required />
                        </Field>
                        {/* not a label: the calendar inside has buttons of its own */}
                        <div className="field">
                            <span className="field-label">dates</span>
                            <DateRange
                                value={{ startDate: intake.startDate, nights: intake.nights, arrivalTime: intake.arrivalTime, departureTime: intake.departureTime }}
                                maxNights={Q.nights.max!}
                                onChange={(d) => onChange({ ...intake, ...d })}
                            />
                        </div>
                    </div>
                    <div className="form-row">
                        <Field label={Q.adults.label}>
                            <Stepper label="adults" value={intake.adults} min={Q.adults.min!} max={Q.adults.max!} onChange={(n) => set("adults", n)} />
                        </Field>
                        <Field label={Q.kids.label}>
                            <Stepper label="kids" value={intake.kids} min={Q.kids.min!} max={Q.kids.max!} onChange={(n) => set("kids", n)} />
                        </Field>
                    </div>
                    <div className="field stay">
                        <span className="field-label">where are you staying?</span>
                        <div className="stay-pick">
                            <Segmented name="stay" value={stay} options={STAYS} onChange={chooseStay} />
                            {stay === "known" && (
                                <input className="input" value={intake.hotel} onChange={(e) => set("hotel", e.target.value)} placeholder="e.g. Shinjuku Station" aria-label={Q.hotel.label} required />
                            )}
                        </div>
                        <span className="field-hint">{stayHint}</span>
                    </div>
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
                        <Field label={`${Q.arrivalAirport.label}${intake.arrivalTime ? `, ${Q.arrivalTime.label} ${intake.arrivalTime}` : ""}`}>
                            <input className="input" value={intake.arrivalAirport} onChange={(e) => set("arrivalAirport", e.target.value)} placeholder="airport or code, e.g. HND" />
                        </Field>
                        <Field label={`${Q.departureAirport.label}${intake.departureTime ? `, ${Q.departureTime.label} ${intake.departureTime}` : ""}`}>
                            <input className="input" value={intake.departureAirport} onChange={(e) => set("departureAirport", e.target.value)} placeholder="airport or code" />
                        </Field>
                    </div>
                    {untimed.length > 0 && (
                        <ul className="form-problems" role="alert">
                            <li>Pick the {untimed.join(" and ")} time with your dates: the flight is planned around it.</li>
                        </ul>
                    )}
                    <div className="form-fold-foot">
                        <span className="field-hint">Leave these empty if you are not flying, or fill in just one way. The landing and takeoff times are the arrive and leave times you pick with the dates.</span>
                        {hasFlights && (
                            <button type="button" onClick={() => onChange({ ...intake, arrivalAirport: "", departureAirport: "" })}>
                                Remove flights
                            </button>
                        )}
                    </div>
                </div>
            </details>

            {/* a trip of several cities: each later city, its nights and the move there */}
            <details className="form-group form-fold" open={cities.length > 0 || undefined}>
                <summary>
                    <span className="form-fold-title">More cities</span>
                    <span className="form-fold-note">
                        {cities.length
                            ? `${[first, ...cities.map((c) => c.destination || "?")].join(" → ")}; ${first} gets ${firstCityNights(intake)} of the ${intake.nights} nights`
                            : "One city. Optional: add the next city, its nights and how you get there."}
                    </span>
                    <svg className="form-fold-chevron" viewBox="0 0 12 12" aria-hidden="true">
                        <path d="M2.5 4.5L6 8l3.5-3.5" />
                    </svg>
                </summary>
                <div className="form-group-body">
                    {cities.map((c, i) => (
                        <CityFields
                            key={i}
                            city={c}
                            index={i}
                            before={i === 0 ? intake.destination : cities[i - 1].destination}
                            onChange={(next) => setCities(cities.map((x, j) => (j === i ? next : x)))}
                            onRemove={() => setCities(cities.filter((_, j) => j !== i))}
                        />
                    ))}
                    {cityIssues.length > 0 && (
                        <ul className="form-problems" role="alert">
                            {cityIssues.map((x) => (
                                <li key={x}>{x}</li>
                            ))}
                        </ul>
                    )}
                    <div className="form-fold-foot">
                        <span className="field-hint">The dates above are for the whole trip. Your flights land in the first city and leave from the last.</span>
                        {cities.length < 5 && (
                            <button type="button" onClick={() => setCities([...cities, newCity()])}>
                                Add a city
                            </button>
                        )}
                    </div>
                </div>
            </details>

            <fieldset className="form-group">
                <legend>How the days feel</legend>
                <div className="form-group-body">
                    <div className="form-row">
                        <Field label={Q.pace.label} className="field--wide" hint={`out ${minToHhmm(pace.start)}, back ${minToHhmm(pace.backFrom)}–${minToHhmm(pace.backBy)}`}>
                            <Segmented name="pace" value={intake.pace} options={PACES} onChange={(v) => set("pace", v)} />
                        </Field>
                        <Field label={Q.getAround.label} hint={mode.hint} className="field--wide">
                            <Segmented name="getAround" value={intake.getAround} options={MODES} onChange={(v) => set("getAround", v)} />
                        </Field>
                    </div>
                    <div className="form-row">
                        <Field label={Q.maxWalkMin.label} hint={Q.maxWalkMin.hint}>
                            <input className="input input--short" type="number" min={Q.maxWalkMin.min} max={Q.maxWalkMin.max} value={intake.maxWalkMin} onChange={(e) => set("maxWalkMin", Number(e.target.value))} />
                        </Field>
                        {intake.getAround === "car" && (
                            <Field label={Q.carDailyRate.label}>
                                <input className="input input--short" type="number" min={0} value={intake.carDailyRate} onChange={(e) => set("carDailyRate", Number(e.target.value))} />
                            </Field>
                        )}
                    </div>
                    <Field label={Q.interests.label} hint={Q.interests.hint}>
                        <textarea className="input" rows={3} value={intake.interests} onChange={(e) => set("interests", e.target.value)} placeholder="e.g. temples, ramen, a sunset view, the Ghibli Museum" />
                    </Field>
                </div>
            </fieldset>

            <fieldset className="form-group">
                <legend>Budget</legend>
                <div className="form-group-body">
                    <Field label={Q.budget.label} hint={Q.budget.hint}>
                        <div className="money">
                            <input className="input input--short" type="number" min={10} step={10} value={intake.budget || ""} placeholder="e.g. 1500" onChange={(e) => set("budget", Math.max(0, Number(e.target.value)))} aria-label="budget" required />
                            <input className="input input--code" value={intake.currency} maxLength={3} onChange={(e) => set("currency", e.target.value.toUpperCase())} aria-label="currency" />
                        </div>
                    </Field>
                    {/* the two big prices the plan cannot see; either may be left empty (null) until known */}
                    <div className="form-row">
                        <Field label={Q.lodgingNight.label} hint={Q.lodgingNight.hint}>
                            <input className="input input--short" type="number" min={0} step={10} value={intake.lodgingNight ?? ""} placeholder="estimate it" onChange={(e) => set("lodgingNight", maybe(e.target.value))} aria-label="the stay, per night" />
                        </Field>
                        {(intake.arrivalAirport.trim() || intake.departureAirport.trim()) && (
                            <Field label={Q.flightsCost.label} hint={Q.flightsCost.hint}>
                                <input className="input input--short" type="number" min={0} step={10} value={intake.flightsCost ?? ""} placeholder="not booked" onChange={(e) => set("flightsCost", maybe(e.target.value))} aria-label="flights, there and back" />
                            </Field>
                        )}
                    </div>
                </div>
            </fieldset>

            {/* stays at the bottom of the screen while the form scrolls, so the button is always in reach */}
            <div className="form-foot">
                <span className="form-foot-note">{busy ? "Planning takes a few minutes." : "Takes a few minutes. Every leg is checked before you see it."}</span>
                <button type="submit" className="btn-primary" disabled={busy || !intake.destination.trim() || cityIssues.length > 0 || untimed.length > 0}>
                    {busy ? "Planning…" : "Plan trip"}
                </button>
            </div>
        </form>
    );
}
