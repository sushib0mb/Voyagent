// the clock the pages and API routes read: the real date and time
import { momentAt } from "./live";

// a request's own "today", sent by a browser that set one; this build never does
export const DEV_TODAY_HEADER = "x-voyagent-today";
export const devBuild = false;
export const PLAY_HASH = "#play";

export const devToolsOn = (): boolean => false;
export const pretendToday = (): string | null => null;
export const pretendTime = (): string | null => null;
// nothing here changes, so a page subscribed to these hears nothing
export function onDemo(f: () => void): () => void {
    void f;
    return () => {};
}
export function onPretendToday(f: () => void): () => void {
    void f;
    return () => {};
}
export function stopPlaying() {}

// the date and minute of the day in a trip's time zone
export function tripNow(timezone: string): { date: string; minute: number } {
    return momentAt(new Date(), timezone);
}

export const clockNow = (): Date => new Date();

export function requestToday(req: Request): string | undefined {
    void req;
    return undefined;
}
