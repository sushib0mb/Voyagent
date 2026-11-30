import type { Sample } from "./samplePlan";
import { addDays } from "./time";

// a sample trip whose dates have passed is moved forward by whole weeks, to the first week that starts after
// `today` (YYYY-MM-DD). weekdays stay the same, so opening hours still fit the plan, and transit timetables are
// published for the dates checked. a sample that is still ahead is returned unchanged
export function upcoming(sample: Sample, today: string): Sample {
    const behind = (Date.parse(today) - Date.parse(sample.intake.startDate)) / 86400000;
    if (behind < 0) return sample;
    const shift = (Math.floor(behind / 7) + 1) * 7;
    return {
        ...sample,
        intake: { ...sample.intake, startDate: addDays(sample.intake.startDate, shift) },
        draft: { ...sample.draft, days: sample.draft.days.map((d) => ({ ...d, date: addDays(d.date, shift) })) },
    };
}
