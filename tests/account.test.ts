import { describe, expect, it } from "vitest";
import { accountOf, authMessage } from "@/lib/account";

describe("accountOf", () => {
    it("tells apart no session, a guest, a guest awaiting confirmation and a member", () => {
        expect(accountOf(null)).toEqual({ kind: "none" });
        expect(accountOf({ id: "u", email: "", is_anonymous: true })).toEqual({ kind: "guest", id: "u" });
        expect(accountOf({ id: "u", new_email: "a@b.co", is_anonymous: true })).toEqual({ kind: "pending", id: "u", email: "a@b.co" });
        expect(accountOf({ id: "u", email: "a@b.co", is_anonymous: false })).toEqual({ kind: "member", id: "u", email: "a@b.co" });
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
        expect(authMessage({ code: "manual_linking_disabled", message: "raw" })).toMatch(/Allow manual linking/);
        expect(authMessage({ code: "something_new", message: "raw" })).toBe("raw");
        expect(authMessage({ message: "raw" })).toBe("raw");
    });
});
