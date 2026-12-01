"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import AccountPanel from "@/components/AccountPanel";
import { photoFor, unsplash } from "@/components/cityPhotos";
import { acceptInvite, previewInvite, type InvitePreview } from "@/components/shareClient";
import { failureText } from "@/components/planClient";
import { startOver } from "@/components/useAccount";
import { forgetInvite, pendingInvite, rememberInvite } from "@/lib/pendingInvite";
import { tripName } from "@/lib/tripName";

const JOIN_TIMEOUT_MS = 20_000;

const day = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "");

// what the invite link leads to, and a button to start viewing it. a guest sees only the sign-in and sign-up form
// here, and once signed in (coming back from google or the confirmation email too) joins without another click; the
// link is kept in this browser for that
export default function JoinTrip() {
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
                // remembered only for a guest who still has to sign in to join someone else's trip
                if (!p.guest || p.own) forgetInvite();
            })
            .catch((e: unknown) => {
                forgetInvite();
                setError(failureText(e).replace(/^error: /, ""));
            });
    }, []);

    // joins, then opens the trip as a fresh page: the trip list, the tabs and live updates all start over as a
    // member. a join that does not answer in time says so instead of spinning
    function join(token: string | null) {
        if (!token) return;
        setBusy(true);
        setError(null);
        acceptInvite(token, AbortSignal.timeout(JOIN_TIMEOUT_MS))
            .then(({ tripId }) => {
                forgetInvite();
                startOver(`/trips/${tripId}`);
            })
            .catch((e: unknown) => {
                const late = e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
                setError(late ? "joining took too long; reload this page to try again" : failureText(e).replace(/^error: /, ""));
                setBusy(false);
            });
    }

    if (token === "")
        return (
            <p className="alert join-message">
                This page needs the invite link you were sent. If you just confirmed your email here, open the invite link again in this browser.
            </p>
        );
    if (error)
        return (
            <p className="alert join-message">
                {error} <Link href="/trips">Go to my trips</Link>
            </p>
        );
    if (!preview) return <p className="muted join-message">{busy ? "Opening the shared trip..." : "Opening the invite..."}</p>;
    const photo = photoFor(preview.destination || preview.title);
    return (
        <div className="join-body">
            <article className="join-trip">
                <div className="join-trip-photo">
                    <Image loader={unsplash} src={photo.photo} alt="" fill sizes="(max-width: 820px) 100vw, 380px" style={{ objectFit: "cover", objectPosition: photo.focus }} priority />
                </div>
                <div className="join-trip-body">
                    <span className="join-kicker">Shared trip</span>
                    <h2>{tripName(preview.title)}</h2>
                    <p className="muted">
                        {preview.destination}
                        {preview.startDate && ` · from ${day(preview.startDate)}`}
                    </p>
                </div>
            </article>
            <div className="join-action">
                {preview.own ? (
                    <>
                        <h2>This is your own trip</h2>
                        <p>
                            <Link href="/trips" className="btn-primary">
                                Open My trips
                            </Link>
                        </p>
                    </>
                ) : preview.guest ? (
                    <>
                        <h2>Sign in to open it</h2>
                        <p className="muted">You need an account to see a shared trip, so it stays with you on every device. It takes a minute.</p>
                        <AccountPanel back="/join" />
                    </>
                ) : (
                    <>
                        <h2>Join this trip</h2>
                        <p>You&apos;ll see the plan and who owes whom, and can add and delete expenses. Only the trip&apos;s owner changes the plan.</p>
                        <p>
                            <button type="button" className="btn-primary" disabled={busy} onClick={() => join(token)}>
                                {busy ? "Joining..." : "View this trip"}
                            </button>
                        </p>
                    </>
                )}
            </div>
        </div>
    );
}
