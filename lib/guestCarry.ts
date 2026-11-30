import { authedFetch } from "./supabase/browser";

// the browser side of carrying guest trips into an account (lib/carry.ts): the pass is fetched while still a
// guest, kept in this browser, and used or dropped after signing in

const KEY = "voyagent.guestTrips";

export interface PendingCarry {
    pass: string;
    trips: number;
}

export function pendingCarry(): PendingCarry | null {
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as PendingCarry | null;
        return saved && typeof saved.pass === "string" && typeof saved.trips === "number" ? saved : null;
    } catch {
        return null;
    }
}

export function dropCarry() {
    try {
        localStorage.removeItem(KEY);
    } catch {
        // storage blocked: nothing was kept either
    }
}

// called by a guest before a sign-in email is sent. a failure only means the offer will not appear, so it never
// stops the sign-in
export async function prepareCarry(): Promise<void> {
    try {
        const res = await authedFetch("/api/account/carry", { method: "POST" });
        const body = (await res.json()) as { trips?: number; pass?: string };
        if (res.ok && body.pass && body.trips) localStorage.setItem(KEY, JSON.stringify({ pass: body.pass, trips: body.trips }));
        else dropCarry();
    } catch {
        // keep whatever offer was there
    }
}

// moves the guest's trips into the signed-in account; resolves to how many moved
export async function claimCarry(pass: string): Promise<number> {
    const res = await authedFetch("/api/account/carry/claim", { method: "POST", body: JSON.stringify({ pass }) });
    const body = (await res.json().catch(() => null)) as { moved?: number; error?: string } | null;
    if (!res.ok || !body) throw new Error(body?.error ?? `the server answered ${res.status}`);
    dropCarry();
    return body.moved ?? 0;
}
