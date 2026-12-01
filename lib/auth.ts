import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Limiter } from "./limits";
import { supabaseAdmin, supabaseConfigured } from "./supabase/server";

// helpers for api routes that act for a signed-in user: who is asking, reading a size-capped json body, and
// turning failures into json responses with the right status

export class ApiError extends Error {
    constructor(
        public status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 503,
        message: string,
        // extra fields for the response body, e.g. the current version on a conflict
        public extra: Record<string, unknown> = {},
    ) {
        super(message);
    }
}

export interface User {
    id: string;
    // known for a sign-in through the website, not for an agent token
    email?: string | null;
    // a guest: an anonymous sign-in with no email or password yet
    anonymous?: boolean;
    // the name they gave when creating their account or on their profile
    name?: string | null;
}

// tokens supabase accepted recently, so a page's burst of requests asks supabase once instead of every time.
// an entry lasts at most CHECKED_MS and never past the token's own expiry, so a signed-out session keeps working
// for at most a minute. the browser gets a new token after changing its name or password, so those never go stale.
// kept per server process, like the rate limits
export const CHECKED_MS = 60_000;

export function createUserCache(ttlMs = CHECKED_MS, max = 5000, now = () => Date.now()) {
    const entries = new Map<string, { user: User; until: number }>();
    const key = (token: string) => createHash("sha256").update(token).digest("hex");
    return {
        get(token: string): User | null {
            const k = key(token);
            const hit = entries.get(k);
            if (!hit) return null;
            if (hit.until > now()) return hit.user;
            entries.delete(k);
            return null;
        },
        set(token: string, user: User) {
            const until = Math.min(now() + ttlMs, expiryOf(token) ?? Infinity);
            if (until <= now()) return;
            // oldest first: a map keeps insertion order
            if (entries.size >= max) entries.delete(entries.keys().next().value as string);
            entries.set(key(token), { user, until });
        },
    };
}

// when a jwt says it expires, read without checking its signature: only used for a token supabase already accepted
function expiryOf(token: string): number | null {
    try {
        const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        const { exp } = JSON.parse(Buffer.from(part, "base64").toString("utf8")) as { exp?: unknown };
        return typeof exp === "number" ? exp * 1000 : null;
    } catch {
        return null;
    }
}

const checked = createUserCache();

// the signed-in user behind a request's bearer token, checked with supabase; anything else is a 401
export async function requireUser(req: Request, db: () => SupabaseClient = supabaseAdmin): Promise<User> {
    const match = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i);
    if (!match) throw new ApiError(401, "sign in first");
    // without supabase there is no way to tell who is asking, so nothing is allowed through
    if (db === supabaseAdmin && !supabaseConfigured()) throw new ApiError(503, "accounts are not set up on this server (Supabase is not configured)");
    // only the real supabase client is cached: tests pass their own
    const cache = db === supabaseAdmin ? checked : null;
    const known = cache?.get(match[1]);
    if (known) return known;
    const { data, error } = await db().auth.getUser(match[1]);
    if (error || !data.user) throw new ApiError(401, "your session expired or is not valid; reload the page");
    const name = data.user.user_metadata?.name ?? data.user.user_metadata?.full_name;
    const user = { id: data.user.id, email: data.user.email ?? null, anonymous: !!data.user.is_anonymous, name: typeof name === "string" && name.trim() ? name.trim() : null };
    cache?.set(match[1], user);
    return user;
}

// a signed-in user holding one of the limiter's slots, counted per user, so people behind one address do not
// share a limit and changing address does not reset it. no valid sign-in is a 401, a full limit a 429.
// the caller must call release() when the work is over, including after a streamed response ends
export async function admit(limiter: Limiter, req: Request, db: () => SupabaseClient = supabaseAdmin): Promise<{ user: User; release: () => void }> {
    const user = await requireUser(req, db);
    const slot = limiter.acquire(user.id);
    if (!slot.ok) throw new ApiError(429, slot.reason, { retryAfterS: slot.retryAfterS });
    return { user, release: slot.release };
}

// runs fn for the signed-in user inside one of the limiter's slots
export async function withUser<T>(limiter: Limiter, req: Request, fn: (user: User) => Promise<T>): Promise<T> {
    const { user, release } = await admit(limiter, req);
    try {
        return await fn(user);
    } finally {
        release();
    }
}

// a json body no larger than maxBytes, so one request cannot fill the database or the server's memory
export async function readJson(req: Request, maxBytes: number): Promise<unknown> {
    const declared = Number(req.headers.get("content-length"));
    if (declared > maxBytes) throw new ApiError(413, `the request is larger than ${Math.round(maxBytes / 1e6)} MB`);
    const text = await req.text();
    if (new TextEncoder().encode(text).length > maxBytes) throw new ApiError(413, `the request is larger than ${Math.round(maxBytes / 1e6)} MB`);
    try {
        return JSON.parse(text);
    } catch {
        throw new ApiError(400, "the request body is not json");
    }
}

// a failure as a json response; unexpected errors are logged here and shown only as a generic message
export function errorResponse(e: unknown): Response {
    if (e instanceof ApiError) {
        const retry = e.extra.retryAfterS;
        return Response.json({ error: e.message, ...e.extra }, { status: e.status, headers: retry ? { "Retry-After": String(retry) } : undefined });
    }
    if (e instanceof z.ZodError) {
        const where = e.issues[0] ? `${e.issues[0].path.join(".") || "body"}: ${e.issues[0].message}` : "invalid input";
        return Response.json({ error: `invalid request, ${where}` }, { status: 400 });
    }
    console.error(e);
    return Response.json({ error: "something went wrong on the server" }, { status: 500 });
}
