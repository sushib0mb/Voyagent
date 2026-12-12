import { describe, expect, it } from "vitest";
import { DEV_TODAY_HEADER, requestToday } from "../lib/devClock";

describe("the dev clock on the server", () => {
    it("reads a pretend date from the request outside production", () => {
        expect(requestToday(new Request("http://x", { headers: { [DEV_TODAY_HEADER]: "2027-01-16" } }))).toBe("2027-01-16");
    });

    it("ignores a missing or malformed date", () => {
        expect(requestToday(new Request("http://x"))).toBeUndefined();
        expect(requestToday(new Request("http://x", { headers: { [DEV_TODAY_HEADER]: "tomorrow" } }))).toBeUndefined();
    });
});
