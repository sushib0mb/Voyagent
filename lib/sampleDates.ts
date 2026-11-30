import type { Sample } from "./samplePlan";
import { addDays } from "./time";
import type { TripState } from "./types";

// a sample trip whose dates have passed is moved forward by whole weeks, to the first week that starts after
// `today` (YYYY-MM-DD). weekdays stay the same, so opening hours still fit the plan, and transit timetables are
// published for the dates checked. a sample that is still ahead is returned unchanged
export function upcoming(sample: Sample, today: string): Sample {
    const behind = (Date.parse(today) - Date.parse(sample.intake.startDate)) / 86400000;
    if (behind < 0) return sample;
    const shift = (Math.floor(behind / 7) + 1) * 7;
    const move = (date: string) => addDays(date, shift);
    return {
        ...sample,
        intake: { ...sample.intake, startDate: move(sample.intake.startDate) },
        draft: { ...sample.draft, days: sample.draft.days.map((d) => ({ ...d, date: move(d.date) })), state: sample.draft.state && moveState(sample.draft.state, move) },
    };
}

// the dates inside what a plan was built from: day pins, days to avoid, day settings and the chosen restaurants
function moveState(state: TripState, move: (date: string) => string): TripState {
    return {
        ...state,
        list: {
            ...state.list,
            items: state.list.items.map((i) => ({ ...i, day: i.day && move(i.day), not_days: i.not_days?.map(move) })),
            days: state.list.days?.map((d) => ({ ...d, date: move(d.date) })),
        },
        meals: state.meals.map((m) => ({ ...m, date: move(m.date) })),
    };
}
