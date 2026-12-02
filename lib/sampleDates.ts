import type { Sample } from "./samplePlan";
import { addDays } from "./time";
import type { TripState } from "./types";

// a sample trip whose dates have passed is moved forward by whole weeks, to the first week that starts after
// `today` (YYYY-MM-DD). weekdays stay the same, so opening hours still fit the plan, and transit timetables are
// published for the dates checked. a sample that is still ahead is returned unchanged
export function upcoming(sample: Sample, today: string): Sample {
    const behind = (Date.parse(today) - Date.parse(sample.intake.startDate)) / 86400000;
    if (behind < 0) return sample;
    return shiftWeeks(sample, Math.floor(behind / 7) + 1);
}

// a sample moved by whole weeks (weekdays, and so opening hours, still fit), e.g. half a year on to see it in the
// other season (/dev)
export function shiftWeeks(sample: Sample, weeks: number): Sample {
    return shiftDays(sample, weeks * 7);
}

// a sample moved by any number of days; weekdays change, so a plan's opening hours may no longer fit (the demo seed)
export function shiftDays(sample: Sample, days: number): Sample {
    if (!days) return sample;
    const move = (date: string) => addDays(date, days);
    return {
        ...sample,
        intake: { ...sample.intake, startDate: move(sample.intake.startDate) },
        draft: { ...sample.draft, days: sample.draft.days.map((d) => ({ ...d, date: move(d.date) })), state: sample.draft.state && moveState(sample.draft.state, move) },
    };
}

// the dates inside what a plan was built from: day pins, days to avoid, day settings, the chosen restaurants and
// when the traveler said what they said
function moveState(state: TripState, move: (date: string) => string): TripState {
    return {
        ...state,
        list: {
            ...state.list,
            items: state.list.items.map((i) => ({ ...i, day: i.day && move(i.day), not_days: i.not_days?.map(move) })),
            days: state.list.days?.map((d) => ({ ...d, date: move(d.date) })),
        },
        meals: state.meals.map((m) => ({ ...m, date: move(m.date) })),
        asks: state.asks?.map((a) => ({ ...a, date: move(a.date) })),
    };
}
