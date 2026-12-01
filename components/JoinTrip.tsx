"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { acceptInvite, previewInvite, type InvitePreview } from "@/components/shareClient";
import { failureText } from "@/components/planClient";
import { forgetInvite, rememberInvite } from "@/lib/pendingInvite";

const day = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "");

// what the invite link leads to, and a button to start viewing it. a guest is asked to sign in first; the link is
// kept in this browser so it can be picked up again afterwards
export default function JoinTrip() {
    const router = useRouter();
    const [token, setToken] = useState<string | null>(null);
    const [preview, setPreview] = useState<InvitePreview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const t = window.location.hash.slice(1);
        // the fragment is only readable in the browser
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setToken(t);
        if (!t) return;
        previewInvite(t)
            .then((p) => {
                setPreview(p);
                if (p.guest) rememberInvite(t);
            })
            .catch((e: unknown) => setError(failureText(e).replace(/^error: /, "")));
    }, []);

    function join() {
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

    if (token === "") return <p className="alert">This link is missing its invite code. Ask for the link again and open it whole.</p>;
    if (error)
        return (
            <p className="alert">
                {error} <Link href="/trips">Go to my trips</Link>
            </p>
        );
    if (!preview) return <p className="muted">Opening the invite...</p>;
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
                    <p>To view a shared trip you need an account, so it stays with you on every device. It takes a minute.</p>
                    <p>
                        <Link href="/account" className="btn-primary">
                            Create an account or sign in
                        </Link>
                    </p>
                    <p className="muted">This invite is remembered in this browser; you&apos;ll be offered it again after signing in.</p>
                </>
            ) : (
                <>
                    <p>You&apos;ll see the plan, the expenses and who owes whom. Only the trip&apos;s owner can change them.</p>
                    <p>
                        <button type="button" className="btn-primary" disabled={busy} onClick={join}>
                            {busy ? "Joining..." : "View this trip"}
                        </button>
                    </p>
                </>
            )}
        </div>
    );
}
