import { createHash, randomBytes } from "node:crypto";
import { ApiError, type User } from "./auth";
import { supabaseConfigured } from "./supabase/server";
import type { Store } from "./store";

// personal tokens that let a user's own agent act for them over MCP. a token is 32 random bytes, shown to the
// user once; the database keeps only its sha-256 hash (a slow hash adds nothing for a random secret this long)

export const TOKEN_PREFIX = "voy_";
const TOKEN = /^voy_[A-Za-z0-9_-]{43}$/;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function newToken(): { token: string; hash: string; prefix: string } {
    const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
    return { token, hash: hashToken(token), prefix: token.slice(0, 10) };
}

// the user behind a request's agent token; anything else is a 401
export async function requireAgent(req: Request, store: () => Store): Promise<User> {
    const token = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) throw new ApiError(401, "send your Voyagent agent token as 'Authorization: Bearer voy_...'; create one on the Connect page");
    if (!TOKEN.test(token)) throw new ApiError(401, "that is not a Voyagent agent token; create one on the Connect page");
    if (!supabaseConfigured()) throw new ApiError(503, "accounts are not set up on this server (Supabase is not configured)");
    const userId = await store().tokenUser(hashToken(token));
    if (!userId) throw new ApiError(401, "this agent token was revoked or does not exist; create a new one on the Connect page");
    return { id: userId };
}
