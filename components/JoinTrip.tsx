"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import AccountPanel from "@/components/AccountPanel";
import { acceptInvite, previewInvite, type InvitePreview } from "@/components/shareClient";
import { failureText } from "@/components/planClient";
import { forgetInvite, pendingInvite, rememberInvite } from "@/lib/pendingInvite";

const day = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "");

// what the invite link leads to, and a button to start viewing it. a guest sees only the sign-in and sign-up form
// here, and once signed in (coming back from google or the confirmation email too) joins without another click; the
// link is kept in this browser for that
export default function JoinTrip() {
    const router = useRouter();
    const [token, setToken] = useState<string | null>(null);
    const [preview, setPreview] = useState<InvitePreview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        // the link's own code, or, coming back from signing in (google and the email replace the address), the one
        // kept from before
        const fromLink = window.location.hash.slice(1);
        const t = fromLink.startsWith("inv_") ? fromLink : (pendingInvite() ?? "");
        // the address and local storage are only readable in the browser
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setToken(t);
        if (!t) return;
        rememberInvite(t);
        previewInvite(t)
            .then((p) => {
                // signed in since opening the link: join straight away
                if (!p.guest && !p.own && !fromLink.startsWith("inv_")) return join(t);
                setPreview(p);
                if (!p.guest) forgetInvite();
            })
            .catch((e: unknown) => {
                forgetInvite();
                setError(failureText(e).replace(/^error: /, ""));
            });
        // join is stable enough here: it only reads the router
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function join(token: string | null) {
        if (!token) return;
        setBusy(true);
        acceptInvite(token)
            .then(({ tripId }) => {
                forgetInvite();
                router.push(`/trips/${tripId}`);
            })
            .catch((e: unknown) => {
                setError(failureText(e).replace(/^error: /, ""));
                setBusy(false);
            });
    }

    if (token === "")
        return (
            <p className="alert">
                This page needs the invite link you were sent. If you just confirmed your email here, open the invite link again in this browser.
            </p>
        );
    if (error)
        return (
            <p className="alert">
                {error} <Link href="/trips">Go to my trips</Link>
            </p>
        );
    if (!preview) return <p className="muted">{busy ? "Opening the shared trip..." : "Opening the invite..."}</p>;
    return (
        <div className="join-card">
            <h2>{preview.title}</h2>
            <p className="muted">
                {preview.destination}
                {preview.startDate && ` · from ${day(preview.startDate)}`}
            </p>
            {preview.own ? (
                <p>
                    This is your own trip. <Link href="/trips">Open it from My trips</Link>.
                </p>
            ) : preview.guest ? (
                <>
                    <p className="muted">To view a shared trip you need an account, so it stays with you on every device. It takes a minute.</p>
                    <div className="join-auth">
                        <AccountPanel back="/join" />
                    </div>
                </>
            ) : (
                <>
                    <p>You&apos;ll see the plan and who owes whom, and can add and delete expenses. Only the trip&apos;s owner changes the plan.</p>
                    <p>
                        <button type="button" className="btn-primary" disabled={busy} onClick={() => join(token)}>
                            {busy ? "Joining..." : "View this trip"}
                        </button>
                    </p>
                </>
            )}
        </div>
    );
}
