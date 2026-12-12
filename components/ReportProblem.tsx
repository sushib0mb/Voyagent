"use client";

import { useRef, useState } from "react";
import { currentToken } from "@/lib/supabase/browser";

// "Report a problem" in the top bar: a short form in a dialog, sent to /api/reports. it carries the page's path (no
// query or hash: those can hold an invite or a sign-in), the trip open there, the browser and the time; never a
// key, a token or the trip itself. the sign-in goes along only if there already is one, so reporting never makes
// a guest, and a broken sign-in cannot stop a report. the invite page leaves it out (components/SiteNav.tsx)

const TRIP_PATH = /^\/trips\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

type Status = { kind: "editing" } | { kind: "sending" } | { kind: "sent" } | { kind: "failed"; message: string };

export default function ReportProblem() {
    const dialog = useRef<HTMLDialogElement>(null);
    const [status, setStatus] = useState<Status>({ kind: "editing" });

    function open() {
        if (status.kind === "sent") setStatus({ kind: "editing" });
        dialog.current?.showModal();
    }

    async function send(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        const form = e.currentTarget;
        const fields = new FormData(form);
        setStatus({ kind: "sending" });
        try {
            const token = await currentToken().catch(() => null);
            const res = await fetch("/api/reports", {
                method: "POST",
                headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                body: JSON.stringify({
                    whatHappened: String(fields.get("whatHappened") ?? ""),
                    expected: String(fields.get("expected") ?? ""),
                    contactEmail: String(fields.get("contactEmail") ?? ""),
                    page: window.location.pathname,
                    tripId: TRIP_PATH.exec(window.location.pathname)?.[1] ?? null,
                    userAgent: navigator.userAgent,
                    reportedAt: new Date().toISOString(),
                }),
            });
            if (!res.ok) {
                const body = (await res.json().catch(() => null)) as { error?: string } | null;
                throw new Error(body?.error ?? `the server answered ${res.status}`);
            }
            form.reset();
            setStatus({ kind: "sent" });
        } catch (err) {
            setStatus({ kind: "failed", message: err instanceof Error ? err.message : String(err) });
        }
    }

    return (
        <>
            <button type="button" className="report-nav" onClick={open}>
                Report a problem
            </button>
            <dialog ref={dialog} className="report-dialog" aria-labelledby="report-title" onClose={() => status.kind === "failed" && setStatus({ kind: "editing" })}>
                <h2 id="report-title">Report a problem</h2>
                {status.kind === "sent" ? (
                    <>
                        <p>Thank you, the report was sent.</p>
                        <div className="report-actions">
                            <button type="button" className="btn-primary btn-small" onClick={() => dialog.current?.close()}>
                                Close
                            </button>
                        </div>
                    </>
                ) : (
                    <form onSubmit={send} className="report-form">
                        <label className="field">
                            <span className="field-label">What went wrong</span>
                            <textarea name="whatHappened" className="input" rows={4} required maxLength={4000} autoFocus />
                        </label>
                        <label className="field">
                            <span className="field-label">What you expected (optional)</span>
                            <textarea name="expected" className="input" rows={2} maxLength={2000} />
                        </label>
                        <label className="field">
                            <span className="field-label">Your email (optional)</span>
                            <input name="contactEmail" type="email" className="input" maxLength={320} autoComplete="email" />
                            <span className="field-hint">Only if you would like a reply.</span>
                        </label>
                        <p className="field-hint">
                            The report also includes this page&apos;s address, the trip open on it, your browser and the time. Nothing from your trip itself is sent.
                        </p>
                        {status.kind === "failed" && (
                            <p className="report-error" role="alert">
                                Could not send: {status.message}
                            </p>
                        )}
                        <div className="report-actions">
                            <button type="button" className="btn-secondary btn-small" onClick={() => dialog.current?.close()}>
                                Cancel
                            </button>
                            <button type="submit" className="btn-primary btn-small" disabled={status.kind === "sending"}>
                                {status.kind === "sending" ? "Sending…" : "Send report"}
                            </button>
                        </div>
                    </form>
                )}
            </dialog>
        </>
    );
}
