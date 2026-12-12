import { ApiError, errorResponse, readJson, requireUser, type User } from "@/lib/auth";
import { reportAddressLimiter, reportLimiter } from "@/lib/limits";
import { BugReportSchema, tripStore } from "@/lib/store";

// "Report a problem": POST saves what a visitor sends from the form in the top bar (components/ReportProblem.tsx).
// a guest or signed-in visitor has their user id recorded and is limited per user; someone whose sign-in is missing
// or broken (it may be the very problem) can still report, limited by address. every report also counts against its
// address, since anyone can become a new guest. reports are read in the supabase dashboard

// the visitor's address as the host reports it (vercel puts the client first); only used as a limiter key
function addressOf(req: Request): string {
    return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip")?.trim() || "unknown";
}

// the signed-in user if the request carries a valid sign-in; no sign-in or an expired one is no user
async function optionalUser(req: Request): Promise<User | null> {
    if (!req.headers.get("authorization")) return null;
    try {
        return await requireUser(req);
    } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
    }
}

export async function POST(req: Request) {
    const held: (() => void)[] = [];
    try {
        const user = await optionalUser(req);
        const address = addressOf(req);
        for (const [limiter, key] of [
            [reportAddressLimiter, `address:${address}`],
            [reportLimiter, user ? `user:${user.id}` : `address:${address}`],
        ] as const) {
            const slot = limiter.acquire(key);
            if (!slot.ok) throw new ApiError(429, `too many reports: ${slot.reason}; thank you, try again later`, { retryAfterS: slot.retryAfterS });
            held.push(slot.release);
        }
        const report = BugReportSchema.parse(await readJson(req, 20_000));
        const { id } = await tripStore().saveReport(user?.id ?? null, report);
        return Response.json({ id }, { status: 201, headers: { "Cache-Control": "no-store" } });
    } catch (e) {
        return errorResponse(e);
    } finally {
        held.forEach((release) => release());
    }
}
