import { groupOf } from "./profile";
import type { Sample } from "./samplePlan";
import { addDays } from "./time";
import type { DaySetting, Evaluation } from "./types";

// /dev only: a sample plan as a traveler would have left it after the trip, for the Profile page's "What Voyagent
// knows about you". churches, temples and shrines removed (the remove button puts them in `rejected`), museums kept
// by the traveler (`by: "traveler"`), day 2 started late, day 3 slowed down, and one thing they said in their own
// words. pure, so the edits are tested (tests/profile.test.ts)
export function withTravelerEdits(sample: Sample, said?: { text: string; via: "web" | "agent" }): Sample {
    const state = sample.draft.state;
    if (!state) return sample;
    const group = (id: string) => groupOf(sample.registry[id]?.kind ?? "");
    const worship = (id: string) => group(id) === "churches, temples and shrines";
    const removed = [...new Set(sample.draft.days.flatMap((d) => d.stops.filter((s) => !s.meal && worship(s.place_id)).map((s) => s.place_id)))];
    const dates = sample.draft.days.map((d) => d.date);
    const days: DaySetting[] = [...(state.list.days ?? []).filter((d) => d.date !== dates[1] && d.date !== dates[2])];
    if (dates[1]) days.push({ date: dates[1], start: "10:30" });
    if (dates[2]) days.push({ date: dates[2], pace: "relaxed" });
    return {
        ...sample,
        draft: {
            ...sample.draft,
            days: sample.draft.days.map((d) => ({ ...d, stops: d.stops.filter((s) => !removed.includes(s.place_id)) })),
            state: {
                ...state,
                rejected: [...new Set([...(state.rejected ?? []), ...removed])],
                asks: said ? [...(state.asks ?? []), { date: dates[0], ...said }] : state.asks,
                list: {
                    ...state.list,
                    items: state.list.items
                        .filter((i) => !removed.includes(i.place_id))
                        .map((i) => (!i.meal && group(i.place_id) === "museums and galleries" ? { ...i, priority: "must" as const, by: "traveler" as const } : i)),
                    days,
                },
            },
        },
    };
}

// a checked plan's evaluation moved by whole days, to go with a sample moved into the past
export const moveEvaluation = (evaluation: Evaluation, days: number): Evaluation => ({
    ...evaluation,
    days: evaluation.days.map((d) => ({ ...d, date: addDays(d.date, days) })),
});
