"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { addDays, daysBetween } from "@/lib/time";

// the trip's dates as a booking site picks them: one box for arriving and one for leaving, opening a two-month
// calendar where the first click is the first day and the second the last, with an optional time for each end

export interface Dates {
    startDate: string;
    nights: number;
    arrivalTime: string;
    departureTime: string;
}

interface Props {
    value: Dates;
    maxNights: number;
    onChange: (dates: Dates) => void;
}

const WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
// every half hour, for the arrive and leave boxes
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

const pad = (n: number) => String(n).padStart(2, "0");
const localToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const utc = (date: string) => new Date(`${date}T12:00:00Z`);
const shown = (date: string, opts: Intl.DateTimeFormatOptions) => utc(date).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
// "YYYY-MM" moved by some months
const shiftMonth = (ym: string, by: number) => {
    const [y, m] = ym.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + by, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};

function Month({ ym, cell }: { ym: string; cell: (date: string) => ReactNode }) {
    const [y, m] = ym.split("-").map(Number);
    const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return (
        <div className="cal-month">
            <p className="cal-month-name">{shown(`${ym}-01`, { month: "long", year: "numeric" })}</p>
            <div className="cal-grid">
                {WEEK.map((w) => (
                    <span key={w} className="cal-week" aria-hidden>
                        {w}
                    </span>
                ))}
                {Array.from({ length: lead }, (_, i) => (
                    <span key={`x${i}`} />
                ))}
                {Array.from({ length: count }, (_, i) => cell(`${ym}-${pad(i + 1)}`))}
            </div>
        </div>
    );
}

export default function DateRange({ value, maxNights, onChange }: Props) {
    const { startDate, nights } = value;
    const end = startDate ? addDays(startDate, nights) : "";
    const [open, setOpen] = useState(false);
    // the first day clicked, while the last is still to pick
    const [anchor, setAnchor] = useState<string | null>(null);
    const [hover, setHover] = useState<string | null>(null);
    const [month, setMonth] = useState("");
    // read when the calendar opens, not while rendering: the page is prerendered once for everyone
    const [today, setToday] = useState("");
    const box = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);

    // a click anywhere else, or Escape, closes it
    useEffect(() => {
        if (!open) return;
        const away = (e: PointerEvent) => {
            if (!box.current?.contains(e.target as Node)) close(false);
        };
        const key = (e: KeyboardEvent) => {
            if (e.key === "Escape") close(true);
        };
        document.addEventListener("pointerdown", away);
        document.addEventListener("keydown", key);
        return () => {
            document.removeEventListener("pointerdown", away);
            document.removeEventListener("keydown", key);
        };
    });

    function openIt() {
        const now = localToday();
        setToday(now);
        setMonth((startDate || now).slice(0, 7));
        setAnchor(null);
        setOpen(true);
    }

    function close(refocus: boolean) {
        setOpen(false);
        setAnchor(null);
        setHover(null);
        if (refocus) trigger.current?.focus();
    }

    function pick(date: string) {
        if (!anchor || date < anchor) {
            setAnchor(date);
            return;
        }
        onChange({ ...value, startDate: anchor, nights: daysBetween(anchor, date) });
        setAnchor(null);
    }

    // the range drawn: the one being picked (to the day under the pointer), else the trip's
    const from = anchor ?? startDate;
    const to = anchor ? (hover && hover >= anchor ? hover : anchor) : end;
    const tooFar = (date: string) => !!anchor && date > anchor && daysBetween(anchor, date) > maxNights;

    const cell = (date: string) => {
        const off = date < today || tooFar(date);
        const edge = date === from || date === to;
        const inside = !!from && !!to && date > from && date < to;
        const cls = ["cal-day", edge && "is-edge", inside && "is-inside", date === today && "is-today"].filter(Boolean).join(" ");
        return (
            <button
                key={date}
                type="button"
                className={cls}
                disabled={off}
                aria-pressed={edge}
                aria-label={shown(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
                onClick={() => pick(date)}
                onPointerEnter={() => setHover(date)}
            >
                {Number(date.slice(8))}
            </button>
        );
    };

    const setTime = (k: "arrivalTime" | "departureTime") => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
    const status = anchor
        ? `${shown(anchor, { weekday: "short", month: "short", day: "numeric" })}: now pick the last day`
        : startDate
          ? `${nights} ${nights === 1 ? "night" : "nights"}`
          : "Pick the first day";
    const half = (date: string, time: string, empty: string) =>
        date ? (
            <>
                <span className="date-range-day">{shown(date, { weekday: "short", month: "short", day: "numeric" })}</span>
                <span className="date-range-time">{time || "any time"}</span>
            </>
        ) : (
            <span className="date-range-empty">{empty}</span>
        );

    return (
        <div className="date-range" ref={box}>
            <button type="button" ref={trigger} className="date-range-trigger" aria-expanded={open} aria-haspopup="dialog" onClick={() => (open ? close(false) : openIt())}>
                <span className="date-range-half">
                    <span className="field-label">arrive</span>
                    {half(startDate, value.arrivalTime, "add dates")}
                </span>
                <span className="date-range-half">
                    <span className="field-label">leave</span>
                    {half(end, value.departureTime, "add dates")}
                </span>
            </button>
            {/* a hidden twin of the dates keeps the form from submitting without them */}
            <input className="date-range-required" tabIndex={-1} aria-hidden value={startDate} onChange={() => undefined} required />
            {open && (
                <div className="date-range-pop" role="dialog" aria-label="trip dates" onPointerLeave={() => setHover(null)}>
                    <div className="cal-nav">
                        <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} disabled={month <= today.slice(0, 7)} aria-label="previous month">
                            <svg viewBox="0 0 12 12" aria-hidden>
                                <path d="M7.5 2.5L4 6l3.5 3.5" />
                            </svg>
                        </button>
                        <span className="cal-status" aria-live="polite">
                            {status}
                        </span>
                        <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="next month">
                            <svg viewBox="0 0 12 12" aria-hidden>
                                <path d="M4.5 2.5L8 6l-3.5 3.5" />
                            </svg>
                        </button>
                    </div>
                    <div className="cal-months">
                        <Month ym={month} cell={cell} />
                        <Month ym={shiftMonth(month, 1)} cell={cell} />
                    </div>
                    <div className="cal-times">
                        <label>
                            <span className="field-label">arrive at</span>
                            <select className="input" value={value.arrivalTime} onChange={setTime("arrivalTime")}>
                                <option value="">any time</option>
                                {TIMES.map((t) => (
                                    <option key={t}>{t}</option>
                                ))}
                            </select>
                        </label>
                        <label>
                            <span className="field-label">leave at</span>
                            <select className="input" value={value.departureTime} onChange={setTime("departureTime")}>
                                <option value="">any time</option>
                                {TIMES.map((t) => (
                                    <option key={t}>{t}</option>
                                ))}
                            </select>
                        </label>
                        <span className="field-hint">Optional. Your landing and takeoff if you add flights below, otherwise when you get to the hotel and leave it.</span>
                    </div>
                    <div className="cal-foot">
                        <span className="field-hint">Up to {maxNights} nights.</span>
                        <button type="button" className="btn-primary btn-small" onClick={() => close(true)} disabled={!startDate || !!anchor}>
                            Done
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
