import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError } from "./auth";
import { supabaseAdmin } from "./supabase/server";

// carrying a guest's trips into an account they sign in to. signing in replaces the browser's guest session, so
// before the sign-in email is sent the guest gets a pass: the guest's user id, signed by this server, valid for a
// week. after signing in, the browser shows the pass and, if the user agrees, the trips move to their account.
// the pass is kept only in that browser, so only someone who was that guest there can use it

const TTL_MS = 7 * 24 * 3600 * 1000;

// the signing key, derived from the server's supabase secret so there is no extra setting to manage
function key(): Buffer {
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret) throw new ApiError(503, "accounts are not set up on this server (Supabase is not configured)");
    return createHmac("sha256", secret).update("voyagent guest carry pass v1").digest();
}

const sign = (body: string) => createHmac("sha256", key()).update(body).digest("base64url");

export function makePass(guestId: string, now = Date.now()): string {
    const body = Buffer.from(JSON.stringify({ g: guestId, e: now + TTL_MS })).toString("base64url");
    return `${body}.${sign(body)}`;
}

// the guest id in a pass this server made and that has not expired; anything else is a 400
export function readPass(pass: string, now = Date.now()): string {
    const invalid = new ApiError(400, "this offer to bring your guest trips is not valid any more");
    const [body, sig] = pass.split(".");
    if (!body || !sig) throw invalid;
    const expected = Buffer.from(sign(body));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw invalid;
    let payload: { g?: unknown; e?: unknown };
    try {
        payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch {
        throw invalid;
    }
    if (typeof payload.g !== "string" || typeof payload.e !== "number" || payload.e < now) throw invalid;
    return payload.g;
}

// whether a user is still an anonymous guest. a guest who has since linked an email owns their trips as an
// account of their own, and they must not be taken from it
export async function isGuest(userId: string): Promise<boolean> {
    const { data, error } = await supabaseAdmin().auth.admin.getUserById(userId);
    if (error || !data.user) return false;
    return !!data.user.is_anonymous;
}
