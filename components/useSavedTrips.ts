"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authedFetch, ensureSession, savingAvailable } from "@/lib/supabase/browser";
import type { SavedVersion, Trip, TripSummary } from "@/lib/store";
import type { Draft, Evaluation, Intake, Registry } from "@/lib/types";

// saved trips for the page: the list, the trip being worked on, and autosave. saves run one at a time, so two
// quick edits never race each other into a version conflict

export interface SavablePlan {
    intake: Intake;
    draft: Draft;
    evaluation: Evaluation;
    registry: Registry;
}

export type SaveStatus =
    | { kind: "off" }
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "saved"; at: string }
    | { kind: "conflict"; message: string }
    | { kind: "error"; message: string };

// one trip being edited. a save is tied to the slot it was made for, so a save still queued from the previous
// trip lands on that trip, never on the one started after it
interface Slot {
    id: string | null;
    version: number;
}

async function readJson<T>(res: Response): Promise<T> {
    const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok || !body) throw Object.assign(new Error(body?.error ?? `the server answered ${res.status}`), { status: res.status });
    return body;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// list: whether this page shows the list of saved trips. only then is it loaded, and reloaded after each save
export function useSavedTrips({ list = true }: { list?: boolean } = {}) {
    const [trips, setTrips] = useState<TripSummary[]>([]);
    // trips other people shared with this user (view only)
    const [shared, setShared] = useState<TripSummary[]>([]);
    const [currentId, setCurrentId] = useState<string | null>(null);
    const [status, setStatus] = useState<SaveStatus>(savingAvailable ? { kind: "idle" } : { kind: "off" });
    // false until the first list has come back (or failed), so pages can show that it is loading
    const [loaded, setLoaded] = useState(false);
    const slot = useRef<Slot>({ id: null, version: 0 });
    const queue = useRef<Promise<void>>(Promise.resolve());

    const refresh = useCallback(async () => {
        if (!list) return;
        const { trips, shared } = await readJson<{ trips: TripSummary[]; shared?: TripSummary[] }>(await authedFetch("/api/trips"));
        setTrips(trips);
        setShared(shared ?? []);
    }, [list]);

    // sign in (anonymously the first time) and load the list once
    useEffect(() => {
        if (!savingAvailable) return;
        let live = true;
        if (!list) {
            ensureSession()
                .catch((e: unknown) => live && setStatus({ kind: "error", message: message(e) }))
                .finally(() => live && setLoaded(true));
            return () => {
                live = false;
            };
        }
        authedFetch("/api/trips")
            .then((res) => readJson<{ trips: TripSummary[]; shared?: TripSummary[] }>(res))
            .then(({ trips, shared }) => {
                if (!live) return;
                setTrips(trips);
                setShared(shared ?? []);
            })
            .catch((e: unknown) => live && setStatus({ kind: "error", message: message(e) }))
            .finally(() => live && setLoaded(true));
        return () => {
            live = false;
        };
    }, [list]);

    // saves the plan as the current trip: the first save creates it, later ones update it. resolves to the saved
    // version, or null when saving is off or failed (the status says why)
    const save = useCallback(
        (plan: SavablePlan): Promise<SavedVersion | null> => {
            if (!savingAvailable) return Promise.resolve(null);
            const target = slot.current;
            const done = queue.current.then(async (): Promise<SavedVersion | null> => {
                setStatus({ kind: "saving" });
                try {
                    let result: SavedVersion;
                    if (target.id === null) {
                        result = await readJson<SavedVersion>(await authedFetch("/api/trips", { method: "POST", body: JSON.stringify(plan) }));
                    } else {
                        result = await readJson<SavedVersion>(await authedFetch(`/api/trips/${target.id}`, { method: "PUT", body: JSON.stringify({ ...plan, version: target.version }) }));
                    }
                    target.id = result.id;
                    target.version = result.version;
                    if (slot.current === target) setCurrentId(result.id);
                    setStatus({ kind: "saved", at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
                    await refresh().catch(() => {});
                    return result;
                } catch (e) {
                    const conflict = (e as { status?: number }).status === 409;
                    setStatus(conflict ? { kind: "conflict", message: message(e) } : { kind: "error", message: `not saved: ${message(e)}` });
                    return null;
                }
            });
            queue.current = done.then(() => {});
            return done;
        },
        [refresh],
    );

    // the next save makes a new trip
    const startNew = useCallback(() => {
        slot.current = { id: null, version: 0 };
        setCurrentId(null);
        if (savingAvailable) setStatus({ kind: "idle" });
    }, []);

    // loads a saved trip and makes it the one later saves update
    const open = useCallback(async (id: string): Promise<Trip> => {
        // let pending saves finish first, so the list and versions are current
        await queue.current;
        const trip = await readJson<Trip>(await authedFetch(`/api/trips/${id}`));
        slot.current = { id: trip.id, version: trip.version };
        setCurrentId(trip.id);
        setStatus({ kind: "saved", at: new Date(trip.updatedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) });
        return trip;
    }, []);

    // whether a version heard from elsewhere is newer than what this page last loaded or saved; waits for this
    // page's own saves first, so hearing about them never counts as someone else's change
    const isNewer = useCallback(async (id: string, version: number) => {
        await queue.current;
        return slot.current.id === id && version > slot.current.version;
    }, []);

    const remove = useCallback(
        async (id: string) => {
            await queue.current;
            const res = await authedFetch(`/api/trips/${id}`, { method: "DELETE" });
            if (!res.ok && res.status !== 404) await readJson(res);
            if (slot.current.id === id) startNew();
            await refresh();
        },
        [refresh, startNew],
    );

    return { available: savingAvailable, loaded, trips, shared, currentId, status, save, startNew, open, remove, isNewer };
}
