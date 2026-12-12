// a pretend "today" for development, so features that depend on the date (a trip's phase: the next step, the
// recap, the settle-up, which trips are over) can be seen without waiting for a trip's dates. set on /dev or from the
// dev drawer's pull tab on every page (components/DevBar.tsx), kept in this browser,
// sent to the server as a header on every signed-in request. on in development and on Vercel preview deployments,
// never in production

import { momentAt } from "./live";

export const DEV_TODAY_HEADER = "x-voyagent-today";

const KEY = "voyagent.devToday";
// a pretend time of day, HH:MM in the trip's own time zone, for the Today tab's live timeline
const TIME_KEY = "voyagent.devTime";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const EVENT = "voyagent-dev-today";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// a build with the dev tools: development, a Vercel preview deployment (every branch but main), or a local
// production build with DEV_TOOLS=1 (next.config.ts). Vercel's production has none of them: /dev, /demo and /api/demo
// answer 404, the pretend date and the replays are ignored
export const devBuild =
    process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_DEPLOY_ENV === "preview" || process.env.NEXT_PUBLIC_DEV_TOOLS === "1";

// demo mode, for the class presentation: a cookie this browser sets on /demo, signed in as the demo traveler.
// only where the dev tools are (devBuild)
export const DEMO_COOKIE = "voyagent-demo";
const DEMO_EVENT = "voyagent-demo";

export function demoOn(): boolean {
    if (typeof document === "undefined") return false;
    return document.cookie.split(/;\s*/).includes(`${DEMO_COOKIE}=1`);
}

export function setDemo(on: boolean) {
    document.cookie = on ? `${DEMO_COOKIE}=1; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax` : `${DEMO_COOKIE}=; path=/; max-age=0; samesite=lax`;
    window.dispatchEvent(new Event(DEMO_EVENT));
}

export function onDemo(f: () => void): () => void {
    window.addEventListener(DEMO_EVENT, f);
    return () => window.removeEventListener(DEMO_EVENT, f);
}

// the dev tools in this browser: in a build that has them, never in production
export function devToolsOn(): boolean {
    return devBuild;
}

// the server's side: whether a request may use the dev tools (the pretend date, the recorded replays)
export function demoRequest(req: Request): boolean {
    void req;
    return devBuild;
}

// "Play the trip" on the Today tab (components/TodayLive.tsx), turned on and off from the dev drawer (components/DevBar.tsx)
export const PLAY_HASH = "#play";

// Play the trip turned off, from the dev drawer or the player's own ×: the hash goes without a new history entry
export function stopPlaying() {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
}

// the dev drawer (components/DevBar.tsx) folded to its pull tab, as it starts, or open, remembered in this browser.
// the Play the trip player does not fold with it: the drawer folds itself when Play the trip is pressed, so it never
// covers the map while the day plays
const TOOLS_OPEN = "voyagent.devToolsOpen";
const TOOLS_EVENT = "voyagent-dev-bar";

export function devToolsHidden(): boolean {
    try {
        return window.localStorage.getItem(TOOLS_OPEN) !== "1";
    } catch {
        return true;
    }
}

export function setDevToolsHidden(hide: boolean) {
    try {
        if (hide) window.localStorage.removeItem(TOOLS_OPEN);
        else window.localStorage.setItem(TOOLS_OPEN, "1");
    } catch {
        // storage blocked: the drawer stays as it is
    }
    window.dispatchEvent(new Event(TOOLS_EVENT));
}

export function onDevTools(f: () => void): () => void {
    window.addEventListener(TOOLS_EVENT, f);
    return () => window.removeEventListener(TOOLS_EVENT, f);
}

// the pretend date, YYYY-MM-DD, or null for the real one
export function pretendToday(): string | null {
    if (typeof window === "undefined" || !devToolsOn()) return null;
    try {
        const v = window.localStorage.getItem(KEY);
        return v && DATE.test(v) ? v : null;
    } catch {
        return null;
    }
}

export function setPretendToday(date: string | null) {
    if (!devToolsOn()) return;
    try {
        if (date && DATE.test(date)) window.localStorage.setItem(KEY, date);
        else window.localStorage.removeItem(KEY);
    } catch {
        // storage blocked: the real date stays
    }
    window.dispatchEvent(new Event(EVENT));
}

// the pretend time of day, HH:MM, or null for the real one. it applies in the trip's own time zone (lib/live.ts,
// momentAt), so 14:00 means 14:00 in Boston whatever the computer's zone
export function pretendTime(): string | null {
    if (typeof window === "undefined" || !devToolsOn()) return null;
    try {
        const v = window.localStorage.getItem(TIME_KEY);
        return v && TIME.test(v) ? v : null;
    } catch {
        return null;
    }
}

export function setPretendTime(time: string | null) {
    if (!devToolsOn()) return;
    try {
        if (time && TIME.test(time)) window.localStorage.setItem(TIME_KEY, time);
        else window.localStorage.removeItem(TIME_KEY);
    } catch {
        // storage blocked: the real time stays
    }
    window.dispatchEvent(new Event(EVENT));
}

// the date and minute of the day in a trip's time zone: the pretend ones where set, else the real ones
export function tripNow(timezone: string): { date: string; minute: number } {
    const real = momentAt(new Date(), timezone);
    const time = pretendTime();
    const [h, m] = (time ?? "").split(":").map(Number);
    return { date: pretendToday() ?? real.date, minute: time ? h * 60 + m : real.minute };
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

// the server's side: the pretend date a request carries, in development and on previews only
export function requestToday(req: Request): string | undefined {
    if (!demoRequest(req)) return undefined;
    const v = req.headers.get(DEV_TODAY_HEADER);
    return v && DATE.test(v) ? v : undefined;
}
