"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { startOver, useAccount } from "@/components/useAccount";
import { savingAvailable, signOut } from "@/lib/supabase/browser";

// the account area at the end of the top nav
export default function AccountNav() {
    const [account] = useAccount();

    // when the signed-in user changes (signed out, or into another account, also from another tab), the page
    // is reloaded so nothing belonging to the previous user stays on screen
    const lastId = useRef<string | null>(null);
    useEffect(() => {
        if (!account) return;
        const id = account.kind === "none" ? null : account.id;
        if (lastId.current && lastId.current !== id) window.location.reload();
        lastId.current = id;
    }, [account]);

    if (!savingAvailable || !account) return null;

    function leave() {
        signOut()
            .then(() => startOver("/"))
            .catch((e: unknown) => window.alert(e instanceof Error ? e.message : String(e)));
    }

    return (
        <span className="account-nav">
            {account.kind === "member" ? (
                <>
                    <Link href="/account">{account.email}</Link>
                    <button type="button" onClick={leave}>
                        sign out
                    </button>
                </>
            ) : (
                <>
                    {account.kind !== "none" && <span>Guest</span>}
                    <Link href="/account">{account.kind === "pending" ? "Confirm your email" : account.kind === "guest" ? "Save account / sign in" : "Sign in"}</Link>
                </>
            )}
        </span>
    );
}
