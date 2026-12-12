import { describe, expect, it } from "vitest";
import { accountOf, authMessage, passwordProblem } from "@/lib/account";

describe("accountOf", () => {
    it("tells apart no session, a guest, a guest awaiting confirmation and a member", () => {
        expect(accountOf(null)).toEqual({ kind: "none" });
        expect(accountOf({ id: "u", email: "", is_anonymous: true })).toEqual({ kind: "guest", id: "u" });
        expect(accountOf({ id: "u", new_email: "a@b.co", is_anonymous: true })).toEqual({ kind: "pending", id: "u", email: "a@b.co" });
        expect(accountOf({ id: "u", email: "a@b.co", is_anonymous: false })).toEqual({ kind: "member", id: "u", email: "a@b.co", name: null });
        // the name given at sign-up, or the one google passes along
        expect(accountOf({ id: "u", email: "a@b.co", user_metadata: { name: " Ana " } })).toMatchObject({ name: "Ana" });
        expect(accountOf({ id: "u", email: "a@b.co", user_metadata: { full_name: "Ana Lee" } })).toMatchObject({ name: "Ana Lee" });
    });

    it("keeps the same user id from guest to member, which is what carries the trips over", () => {
        const guest = accountOf({ id: "same", is_anonymous: true });
        const member = accountOf({ id: "same", email: "a@b.co", is_anonymous: false });
        expect(guest.kind !== "none" && member.kind !== "none" && guest.id === member.id).toBe(true);
    });
});

describe("authMessage", () => {
    it("explains known codes and keeps the message of unknown ones", () => {
        expect(authMessage({ code: "email_exists", message: "raw" })).toMatch(/sign in/);
        expect(authMessage({ code: "invalid_credentials", message: "raw" })).toMatch(/wrong email or password/);
        expect(authMessage({ code: "validation_failed", message: "Unsupported provider: provider is not enabled" })).toMatch(/Google/);
        expect(authMessage({ code: "something_new", message: "raw" })).toBe("raw");
        expect(authMessage({ message: "raw" })).toBe("raw");
    });
});

describe("passwordProblem", () => {
    it("asks for 8 characters and two matching entries", () => {
        expect(passwordProblem("short")).toMatch(/8 characters/);
        expect(passwordProblem("long enough", "long enougj")).toMatch(/different/);
        expect(passwordProblem("long enough", "long enough")).toBeNull();
        expect(passwordProblem("long enough")).toBeNull();
    });
});
