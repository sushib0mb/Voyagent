import { describe, expect, it } from "vitest";
import { upcoming } from "@/lib/sampleDates";
import { SAMPLES } from "@/lib/samplePlan";

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

describe("upcoming", () => {
    const boston = SAMPLES.find((s) => s.name === "boston")!;

    it("leaves a sample that is still ahead alone", () => {
        expect(upcoming(boston, "2026-01-01")).toBe(boston);
    });

    it("moves a past sample to a later date on the same weekdays, days and trip together", () => {
        for (const today of [boston.intake.startDate, "2027-01-16", "2028-03-05"]) {
            const moved = upcoming(boston, today);
            expect(moved.intake.startDate > today).toBe(true);
            expect(Date.parse(moved.intake.startDate) - Date.parse(today)).toBeLessThanOrEqual(7 * 86400000);
            expect(moved.draft.days[0].date).toBe(moved.intake.startDate);
            expect(moved.draft.days.map((d) => weekday(d.date))).toEqual(boston.draft.days.map((d) => weekday(d.date)));
        }
        // the original is not changed
        expect(boston.intake.startDate).toBe("2027-01-15");
    });

    it("every public sample reads as a trip, not a development fixture", () => {
        for (const s of SAMPLES) expect(s.draft.summary).not.toMatch(/dev|claude/i);
    });
});
