"use client";

import { useEffect, useState } from "react";
import { startOver, useAccount } from "@/components/useAccount";
import { claimCarry, dropCarry, pendingCarry, type PendingCarry } from "@/lib/guestCarry";

// after signing in, offers to bring along the trips this browser had as a guest. shown on every page, so it is
// seen wherever the sign-in lands (google comes back to /account)
export default function GuestTripsOffer() {
    const [account] = useAccount();
    const [offer, setOffer] = useState<PendingCarry | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        // local storage is only readable in the browser
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setOffer(account?.kind === "member" ? pendingCarry() : null);
    }, [account]);

    if (!offer) return null;

    function bring(pass: string) {
        setBusy(true);
        setError(null);
        claimCarry(pass)
            .then(() => startOver("/trips"))
            .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
            .finally(() => setBusy(false));
    }

    return (
        <aside className="guest-offer" role="dialog" aria-label="bring your guest trips">
            <p>
                You had {offer.trips} trip{offer.trips === 1 ? "" : "s"} as a guest in this browser. Bring {offer.trips === 1 ? "it" : "them"} into
                this account?
            </p>
            {error && <p role="alert">{error}</p>}
            <button type="button" disabled={busy} onClick={() => bring(offer.pass)}>
                bring {offer.trips === 1 ? "it" : "them"}
            </button>{" "}
            <button
                type="button"
                disabled={busy}
                onClick={() => {
                    dropCarry();
                    setOffer(null);
                }}
            >
                leave {offer.trips === 1 ? "it" : "them"}
            </button>
        </aside>
    );
}
