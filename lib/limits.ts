// in-memory request limits, per server process. enough to stop one user from running up the Claude bill
// or hammering the public map apis; a deployment with several instances should move this to a shared store

const HOUR_MS = 3600000;

function envInt(name: string, fallback: number) {
    const n = Number(process.env[name]);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export interface Limiter {
    // a release function when the request may run, or the reason it may not
    acquire(key: string): { ok: true; release: () => void } | { ok: false; reason: string; retryAfterS: number };
}

// at most `perHour` starts per key in any rolling hour, and at most `concurrent` running at once overall
export function createLimiter(perHour: number, concurrent: number, now = () => Date.now()): Limiter {
    const starts = new Map<string, number[]>();
    let running = 0;
    return {
        acquire(key) {
            const t = now();
            const recent = (starts.get(key) ?? []).filter((s) => t - s < HOUR_MS);
            if (recent.length >= perHour) {
                starts.set(key, recent);
                return { ok: false, reason: `limit of ${perHour} per hour reached`, retryAfterS: Math.ceil((recent[0] + HOUR_MS - t) / 1000) };
            }
            if (running >= concurrent) return { ok: false, reason: "too many plans running right now", retryAfterS: 30 };
            recent.push(t);
            starts.set(key, recent);
            running++;
            let released = false;
            return {
                ok: true,
                release: () => {
                    if (released) return;
                    released = true;
                    running--;
                },
            };
        },
    };
}

// plans call Claude, checks only call the free map apis
export const planLimiter = createLimiter(envInt("PLAN_RUNS_PER_HOUR", 10), envInt("PLAN_MAX_CONCURRENT", 3));
export const checkLimiter = createLimiter(envInt("CHECK_RUNS_PER_HOUR", 120), envInt("CHECK_MAX_CONCURRENT", 6));
// saving and loading trips is cheap, but every edit autosaves
export const tripLimiter = createLimiter(envInt("TRIP_REQUESTS_PER_HOUR", 1000), envInt("TRIP_MAX_CONCURRENT", 20));
// an outside agent's calls to /api/mcp, per user. each tool call is one request; the slow ones (the final
// check, check_trip) also take a slot of checkLimiter
export const agentLimiter = createLimiter(envInt("AGENT_REQUESTS_PER_HOUR", 600), envInt("AGENT_MAX_CONCURRENT", 10));
// "Report a problem" (/api/reports): a few per visitor, and a cap per address on top, since anyone can become a new
// guest. a report is one quick insert, so these only stop floods
export const reportLimiter = createLimiter(envInt("REPORTS_PER_HOUR", 5), envInt("REPORTS_MAX_CONCURRENT", 20));
export const reportAddressLimiter = createLimiter(envInt("REPORTS_PER_ADDRESS_PER_HOUR", 20), envInt("REPORTS_MAX_CONCURRENT", 20));
// connecting an agent by signing in (lib/oauth.ts): registering an app and trading a code need no sign-in, so they
// are counted per address. connecting takes a handful of requests; this only stops floods
export const oauthLimiter = createLimiter(envInt("OAUTH_PER_ADDRESS_PER_HOUR", 60), envInt("OAUTH_MAX_CONCURRENT", 20));

// the visitor's address as the host reports it (vercel puts the client first); only used as a limiter key
export function addressOf(req: Request): string {
    return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip")?.trim() || "unknown";
}
