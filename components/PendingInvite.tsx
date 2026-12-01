"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAccount } from "@/components/useAccount";
import { forgetInvite, pendingInvite } from "@/lib/pendingInvite";

// a guest who opened an invite link and then signed in is offered the link again, on whatever page sign-in lands
export default function PendingInvite() {
    const [account] = useAccount();
    const [token, setToken] = useState<string | null>(null);

    useEffect(() => {
        // local storage is only readable in the browser
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setToken(account?.kind === "member" ? pendingInvite() : null);
    }, [account]);

    if (!token) return null;
    return (
        <div className="guest-offer" role="status">
            <p>Someone shared a trip with you.</p>
            <p>
                <Link href={`/join#${token}`} className="btn-primary" onClick={() => setToken(null)}>
                    Open the invite
                </Link>{" "}
                <button
                    type="button"
                    className="link"
                    onClick={() => {
                        forgetInvite();
                        setToken(null);
                    }}
                >
                    not now
                </button>
            </p>
        </div>
    );
}
