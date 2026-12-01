"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAccount } from "@/components/useAccount";
import { forgetInvite, pendingInvite } from "@/lib/pendingInvite";

// a guest who opened an invite link and then signed in is offered the link again, on whatever page sign-in lands
export default function PendingInvite() {
    const [account] = useAccount();
    const path = usePathname();
    const [token, setToken] = useState<string | null>(null);

    useEffect(() => {
        // local storage is only readable in the browser
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setToken(account?.kind === "member" ? pendingInvite() : null);
    }, [account]);

    // the invite page handles it itself
    if (!token || path.startsWith("/join")) return null;
    return (
        <aside className="notice" role="status">
            <p className="notice-text">Someone shared a trip with you.</p>
            <div className="notice-actions">
                <Link href={`/join#${token}`} className="btn-primary btn-small" onClick={() => setToken(null)}>
                    Open the invite
                </Link>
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
            </div>
        </aside>
    );
}
