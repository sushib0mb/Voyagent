import { describe, expect, it } from "vitest";
import { travelTime } from "@/lib/time";

describe("travelTime", () => {
    it("keeps minutes under an hour and switches to hours and minutes from an hour", () => {
        expect(travelTime(45)).toBe("45 min");
        expect(travelTime(59.4)).toBe("59 min");
        expect(travelTime(59.6)).toBe("1h");
        expect(travelTime(75)).toBe("1h 15m");
        expect(travelTime(120)).toBe("2h");
        expect(travelTime(184.7)).toBe("3h 5m");
    });
});
