"use client";

import { useEffect, useState } from "react";
import type { Account } from "@/lib/account";
import { savingAvailable, watchAccount } from "@/lib/supabase/browser";

// the visitor's account, kept current. null while it is being read, or when accounts are not set up
export function useAccount() {
    const [account, setAccount] = useState<Account | null>(null);
    useEffect(() => {
        if (!savingAvailable) return;
        return watchAccount(setAccount);
    }, []);
    return [account, setAccount] as const;
}

// a full page load instead of a client-side navigation, after the signed-in user changes: nothing the previous
// user had loaded stays in memory
export function startOver(path: string) {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(path);
}
