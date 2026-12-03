"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { FLIGHTS_ANCHOR } from "@/lib/prepare";
import type { Intake } from "@/lib/types";

// the traveler's flights, changed after planning: the airports are looked up again and the first and last days
// rebuilt around landing and leaving (real transit, no model). opened by a link (#flights, from the Prepare tab),
// so a trip without flights is not cluttered by it

export type Flights = Pick<Intake, "arrivalAirport" | "arrivalTime" | "departureAirport" | "departureTime">;

interface Props {
    intake: Intake;
    busy: boolean;
    onSave: (flights: Flights) => void;
}

export default function FlightsCard({ intake, busy, onSave }: Props) {
    const none = !intake.arrivalAirport.trim() && !intake.departureAirport.trim();
    const [open, setOpen] = useState(false);
    const [f, setF] = useState<Flights>({
        arrivalAirport: intake.arrivalAirport,
        arrivalTime: intake.arrivalTime,
        departureAirport: intake.departureAirport,
        departureTime: intake.departureTime,
    });
    const box = useRef<HTMLElement>(null);

    useEffect(() => {
        const fromLink = () => {
            if (window.location.hash !== `#${FLIGHTS_ANCHOR}`) return;
            setOpen(true);
            requestAnimationFrame(() => box.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
        };
        fromLink();
        window.addEventListener("hashchange", fromLink);
        return () => window.removeEventListener("hashchange", fromLink);
    }, []);

    if (!open) return null;

    const set = (k: keyof Flights) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
    // an airport cannot be planned around without its time; a time alone is when the traveler arrives or leaves
    const half = (!!f.arrivalAirport.trim() && !f.arrivalTime) || (!!f.departureAirport.trim() && !f.departureTime);
    const same = f.arrivalAirport === intake.arrivalAirport && f.arrivalTime === intake.arrivalTime && f.departureAirport === intake.departureAirport && f.departureTime === intake.departureTime;

    function submit(e: FormEvent) {
        e.preventDefault();
        if (half || same) return;
        onSave({ ...f, arrivalAirport: f.arrivalAirport.trim(), departureAirport: f.departureAirport.trim() });
        setOpen(false);
    }

    return (
        <section className="base-card flights-card" id={FLIGHTS_ANCHOR} ref={box} aria-labelledby="flights-title">
            <div className="base-card-head">
                <h3 id="flights-title">{none ? "Add your flights" : "Your flights"}</h3>
                <p className="muted">The first and last days are rearranged around landing and leaving, with real transit. Free: no new plan.</p>
            </div>
            <form className="flights-form" onSubmit={submit}>
                <label>
                    Land at <input className="input" value={f.arrivalAirport} onChange={set("arrivalAirport")} placeholder="airport or code, e.g. BOS" maxLength={200} />
                </label>
                <label>
                    at <input className="input" type="time" value={f.arrivalTime} onChange={set("arrivalTime")} />
                </label>
                <label>
                    Leave from <input className="input" value={f.departureAirport} onChange={set("departureAirport")} placeholder="airport or code" maxLength={200} />
                </label>
                <label>
                    at <input className="input" type="time" value={f.departureTime} onChange={set("departureTime")} />
                </label>
                <div className="flights-actions">
                    <button type="submit" className="btn-primary btn-small" disabled={busy || half || same}>
                        Rearrange the days
                    </button>
                    <button type="button" className="btn-secondary btn-small" onClick={() => setOpen(false)}>
                        Cancel
                    </button>
                    {half ? (
                        <span className="muted">An airport needs its time too.</span>
                    ) : (
                        same && <span className="muted">Change a time or an airport to rearrange the days.</span>
                    )}
                </div>
            </form>
        </section>
    );
}
