// a pretend "today" for development, so features that depend on the date (a trip's phase: the next step, the
// recap, the settle-up, which trips are over) can be seen without waiting for a trip's dates. set on /dev, kept in
// this browser, sent to the server as a header on every signed-in request. ignored entirely in production

export const DEV_TODAY_HEADER = "x-voyagent-today";

const KEY = "voyagent.devToday";
const EVENT = "voyagent-dev-today";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const devClockAvailable = process.env.NODE_ENV !== "production";

// the pretend date, YYYY-MM-DD, or null for the real one
export function pretendToday(): string | null {
    if (!devClockAvailable || typeof window === "undefined") return null;
    try {
        const v = window.localStorage.getItem(KEY);
        return v && DATE.test(v) ? v : null;
    } catch {
        return null;
    }
}

export function setPretendToday(date: string | null) {
    if (!devClockAvailable) return;
    try {
        if (date && DATE.test(date)) window.localStorage.setItem(KEY, date);
        else window.localStorage.removeItem(KEY);
    } catch {
        // storage blocked: the real date stays
    }
    window.dispatchEvent(new Event(EVENT));
}

export function onPretendToday(f: () => void): () => void {
    window.addEventListener(EVENT, f);
    window.addEventListener("storage", f);
    return () => {
        window.removeEventListener(EVENT, f);
        window.removeEventListener("storage", f);
    };
}

// now, or noon (UTC) on the pretend date, which is the same date in nearly every time zone
export function clockNow(): Date {
    const d = pretendToday();
    return d ? new Date(`${d}T12:00:00Z`) : new Date();
}

// the server's side: the pretend date a request carries, outside production only
export function requestToday(req: Request): string | undefined {
    if (!devClockAvailable) return undefined;
    const v = req.headers.get(DEV_TODAY_HEADER);
    return v && DATE.test(v) ? v : undefined;
}
