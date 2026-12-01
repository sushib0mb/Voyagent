"use client";

import { useEffect, useState } from "react";
import { startOver } from "@/components/useAccount";
import { clearLink, linkSession, linkSettled, savingAvailable, signedInUser, applyLinkSession, type LinkSession } from "@/lib/supabase/browser";

// a sign-in that arrives in the address (google, a confirmation email, a reset or email-change link) for someone
// other than the account already signed in here is never used without asking: opening a confirmation link in
// another browser profile must not quietly sign this one out. a guest, nobody, or the same person: used at once
export default function SessionSwitch() {
    const [ask, setAsk] = useState<{ link: LinkSession; current: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!savingAvailable) return;
        const link = linkSession();
        if (!link) return;
        clearLink();
        signedInUser()
            .then((current) => {
                if (!current || current.anonymous || current.id === link.userId) return adopt(link, !current || current.id !== link.userId);
                setAsk({ link, current: current.email ?? "another account" });
            })
            .catch(() => linkSettled());
    }, []);

    // uses the link; a new person means a fresh page, so nothing from before stays in memory
    async function adopt(link: LinkSession, reload: boolean) {
        setBusy(true);
        try {
            await applyLinkSession(link);
            if (reload) return startOver(window.location.pathname);
            linkSettled();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setBusy(false);
        }
    }

    function stay() {
        setAsk(null);
        linkSettled();
    }

    if (!ask) return null;
    const who = ask.link.email ?? "another account";
    const confirmed = ask.link.type === "signup" || ask.link.type === "email_change";
    return (
        <div className="switch-backdrop">
            <div className="switch-dialog" role="alertdialog" aria-modal="true" aria-labelledby="switch-title">
                <h2 id="switch-title">Switch accounts?</h2>
                <p>
                    This browser is signed in as <strong>{ask.current}</strong>. The link you opened signs in as <strong>{who}</strong>.
                </p>
                {confirmed && <p className="muted">{who} is confirmed either way; you can sign in to it later.</p>}
                {error && <p className="alert">{error}</p>}
                <div className="switch-actions">
                    <button type="button" className="btn-primary" disabled={busy} onClick={stay} autoFocus>
                        Stay as {ask.current}
                    </button>
                    <button type="button" className="link" disabled={busy} onClick={() => adopt(ask.link, true)}>
                        switch to {who}
                    </button>
                </div>
            </div>
        </div>
    );
}
