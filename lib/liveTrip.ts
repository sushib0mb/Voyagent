// keeps an open trip page up to date when the trip is saved somewhere else, such as by the user's agent over MCP.
// two sources, so one failing never leaves the page stale:
// - a push (supabase realtime) that reports a new version within a second or so
// - a light check of the trip's version: when the page comes back into view, once the push connects (to catch a
//   save made while it was joining), and on a timer: often while the push is down, rarely while it is up
// no browser or supabase code here, so it can be tested with fake timers

export const POLL_MS = 15_000; // while the push is not connected
export const SAFETY_MS = 120_000; // while it is, in case it silently misses an event

export interface FollowOptions {
    // the trip's current saved version, or null when it could not be read this time
    fetchVersion: () => Promise<number | null>;
    // starts the push. it reports versions and whether it is connected; returns its stop function
    listen: (onVersion: (version: number) => void, onConnected: (connected: boolean) => void) => () => void;
    // called once for each version higher than any seen so far
    onVersion: (version: number) => void;
    // whether the page is in view; checks are skipped while it is not
    isVisible: () => boolean;
    // registers a callback for the page coming back into view; returns its stop function
    onWake: (wake: () => void) => () => void;
    pollMs?: number;
    safetyMs?: number;
}

export function followVersion(o: FollowOptions): () => void {
    let stopped = false;
    let connected = false;
    let highest = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const report = (version: number) => {
        if (stopped || version <= highest) return;
        highest = version;
        o.onVersion(version);
    };

    const check = () => {
        if (stopped || !o.isVisible()) return;
        o.fetchVersion()
            .then((v) => v !== null && report(v))
            .catch(() => {});
    };

    const schedule = () => {
        clearTimeout(timer);
        if (stopped) return;
        timer = setTimeout(
            () => {
                check();
                schedule();
            },
            connected ? (o.safetyMs ?? SAFETY_MS) : (o.pollMs ?? POLL_MS),
        );
    };

    const stopListening = o.listen(report, (now) => {
        if (stopped || now === connected) return;
        connected = now;
        if (now) check();
        schedule();
    });
    const stopWake = o.onWake(check);
    schedule();

    return () => {
        stopped = true;
        clearTimeout(timer);
        stopListening();
        stopWake();
    };
}
