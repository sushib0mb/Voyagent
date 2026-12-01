import { createHash, randomBytes } from "node:crypto";

// invite links to view a trip. the link carries 24 random bytes; the database keeps only their sha-256 hash, so a
// leaked database row cannot be turned back into a working link

export const INVITE_DAYS = 14;
const INVITE = /^inv_[A-Za-z0-9_-]{32}$/;

export const hashInvite = (token: string) => createHash("sha256").update(token).digest("hex");
export const isInviteToken = (token: unknown): token is string => typeof token === "string" && INVITE.test(token);

export function newInvite(now = new Date()): { token: string; hash: string; expiresAt: Date } {
    const token = "inv_" + randomBytes(24).toString("base64url");
    return { token, hash: hashInvite(token), expiresAt: new Date(now.getTime() + INVITE_DAYS * 24 * 3600 * 1000) };
}
