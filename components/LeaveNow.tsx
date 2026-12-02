"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { notifyNow, type LeaveAlert, type LeaveText } from "@/lib/leaveNow";

// leave-now reminders on the Today tab (lib/leaveNow.ts has the timing): a banner that is hard to miss as a ride's
// leave-by time nears and passes, and, once the traveler asks for it, a browser notification at leave-by. there is
// no push server, so the notification only comes while the Today page is open in this browser; the opt-in is kept
// in this browser too. permission is only ever asked for from the button, never on page load

const KEY = "voyagent.leaveReminders";
const EVENT = "voyagent-leave-reminders";

const supported = () => typeof window !== "undefined" && "Notification" in window;

function optedIn(): boolean {
    try {
        return window.localStorage.getItem(KEY) === "1";
    } catch {
        return false;
    }
}

function setOptedIn(on: boolean) {
    try {
        if (on) window.localStorage.setItem(KEY, "1");
        else window.localStorage.removeItem(KEY);
    } catch {
        // storage blocked: on for this page only
    }
    window.dispatchEvent(new Event(EVENT));
}

function onOptIn(f: () => void) {
    window.addEventListener(EVENT, f);
    window.addEventListener("storage", f);
    return () => {
        window.removeEventListener(EVENT, f);
        window.removeEventListener("storage", f);
    };
}

type Permission = NotificationPermission | "unsupported";
const permissionNow = (): Permission => (supported() ? Notification.permission : "unsupported");
function onPermission(f: () => void) {
    const stop = onOptIn(f);
    document.addEventListener("visibilitychange", f);
    return () => {
        stop();
        document.removeEventListener("visibilitychange", f);
    };
}

// the opt-in and the notification itself: one per ride, at its leave-by time (or just after, on a fast clock)
export function useLeaveReminders(alert: LeaveAlert | null, text: LeaveText | null) {
    const on = useSyncExternalStore(onOptIn, optedIn, () => false);
    // the browser's answer; read again after asking, and when the page comes back into view (it can be changed in
    // the browser's site settings meanwhile)
    const permission = useSyncExternalStore(onPermission, permissionNow, () => "default" as Permission);
    const sent = useRef(new Set<string>());

    const due = notifyNow(alert) && on && permission === "granted";
    const key = alert?.key;
    const title = text ? `${text.head} ${text.to}` : "";
    const body = text?.detail ?? "";
    useEffect(() => {
        if (!due || !key || sent.current.has(key)) return;
        sent.current.add(key);
        try {
            new Notification(title, { body, tag: key });
        } catch {
            // a browser that only notifies from a service worker (Chrome on Android): the banner still shows
        }
    }, [due, key, title, body]);

    async function turnOn() {
        if (!supported()) return;
        const answer = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
        // the event also reads the browser's answer again
        setOptedIn(answer === "granted");
    }

    return { on: on && permission === "granted", permission, turnOn, turnOff: () => setOptedIn(false) };
}

// the banner: "Leave in 8 min", "Leave now", "You are 6 min late" with the way to re-plan the rest of today
export function LeaveBanner({ alert, text, canReplan, busy, onLeft, onReplan }: { alert: LeaveAlert; text: LeaveText; canReplan: boolean; busy: boolean; onLeft: () => void; onReplan: () => void }) {
    return (
        <section className={`leave-now is-${alert.kind}`} role={alert.kind === "soon" ? "status" : "alert"} aria-label="time to leave">
            <p className="leave-now-head">{text.head}</p>
            <p className="leave-now-to">{text.to}</p>
            <p className="leave-now-detail">{text.detail}</p>
            <div className="leave-now-actions">
                {alert.kind === "late" && canReplan && alert.replan && (
                    <button type="button" className="leave-now-replan" disabled={busy} onClick={onReplan}>
                        Re-plan the rest of today
                    </button>
                )}
                <button type="button" className="leave-now-left" onClick={onLeft}>
                    On my way
                </button>
            </div>
        </section>
    );
}

// the opt-in line under the next stop
export function LeaveReminders({ on, permission, turnOn, turnOff }: ReturnType<typeof useLeaveReminders>) {
    if (permission === "unsupported") return <p className="leave-opt muted">This browser cannot show reminders; the banner above the plan still warns you when to leave.</p>;
    if (permission === "denied")
        return <p className="leave-opt muted">Reminders are blocked for this site in the browser&apos;s settings; the banner above the plan still warns you when to leave.</p>;
    if (on)
        return (
            <p className="leave-opt">
                <span>Reminders on: a notification at each leave-by time while this page stays open in this browser.</span>{" "}
                <button type="button" className="link" onClick={turnOff}>
                    Turn off
                </button>
            </p>
        );
    return (
        <p className="leave-opt">
            <button type="button" className="btn-secondary btn-small" onClick={turnOn}>
                Remind me when to leave
            </button>{" "}
            <span className="muted">A notification at each leave-by time, only while this page is open (no app to install).</span>
        </p>
    );
}
