import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { clientKey, type Limiter } from "./limits";
import { supabaseAdmin } from "./supabase/server";

// helpers for api routes that act for a signed-in user: who is asking, reading a size-capped json body, and
// turning failures into json responses with the right status

export class ApiError extends Error {
    constructor(
        public status: 400 | 401 | 404 | 409 | 413 | 429 | 500 | 503,
        message: string,
        // extra fields for the response body, e.g. the current version on a conflict
        public extra: Record<string, unknown> = {},
    ) {
        super(message);
    }
}

export interface User {
    id: string;
}

// the signed-in user behind a request's bearer token, checked with supabase; anything else is a 401
export async function requireUser(req: Request, db: () => SupabaseClient = supabaseAdmin): Promise<User> {
    const match = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i);
    if (!match) throw new ApiError(401, "sign in first");
    const { data, error } = await db().auth.getUser(match[1]);
    if (error || !data.user) throw new ApiError(401, "your session expired or is not valid; reload the page");
    return { id: data.user.id };
}

// runs fn inside one of the limiter's slots for this visitor, or answers 429
export async function withLimit<T>(limiter: Limiter, req: Request, fn: () => Promise<T>): Promise<T> {
    const slot = limiter.acquire(clientKey(req));
    if (!slot.ok) throw new ApiError(429, slot.reason, { retryAfterS: slot.retryAfterS });
    try {
        return await fn();
    } finally {
        slot.release();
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
    if (e instanceof ApiError) return Response.json({ error: e.message, ...e.extra }, { status: e.status });
    if (e instanceof z.ZodError) {
        const where = e.issues[0] ? `${e.issues[0].path.join(".") || "body"}: ${e.issues[0].message}` : "invalid input";
        return Response.json({ error: `invalid request, ${where}` }, { status: 400 });
    }
    console.error(e);
    return Response.json({ error: "something went wrong on the server" }, { status: 500 });
}
