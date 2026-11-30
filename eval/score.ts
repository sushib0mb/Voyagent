import { evaluatePlan } from "../lib/checker";
import type { Intake, Issue } from "../lib/types";
import { toDraft } from "./baseline";
import type { Generation, Score } from "./types";

// whether a traveler could follow this plan as written, the headline number of the report.
// TODO(human): decide what "usable" means, see "The usable-plan rule" in eval/README.md
export function isUsable(score: Score): boolean {
    return score.errors === 0 && score.notFound === 0;
}

const byCode = (issues: Issue[]) => {
    const out: Score["errorsByCode"] = {};
    for (const i of issues) out[i.code] = (out[i.code] ?? 0) + 1;
    return out;
};

// the free step: both arms go through the same checker call with the same options
export async function scoreGeneration(intake: Intake, gen: Generation, log: (m: string) => void): Promise<Score> {
    let resolved;
    if (gen.itinerary) resolved = await toDraft(intake, gen.itinerary, log);
    else if (gen.plan) {
        const { draft, registry } = gen.plan;
        const stops = draft.days.flatMap((d) => d.stops);
        const missing = stops.filter((s) => !registry[s.place_id]).map((s) => s.name_en ?? s.place_id);
        resolved = { draft, registry, places: stops.length, notFound: missing };
    } else throw new Error("nothing to score");

    const { draft, registry, places, notFound } = resolved;
    const ev = await evaluatePlan(intake, draft, registry, { log });
    const errors = ev.issues.filter((i) => i.level === "error");
    const total = Math.round(ev.totals.total);
    return {
        places,
        notFound: notFound.length,
        notFoundNames: notFound,
        errors: errors.length,
        errorsIgnoringTimes: errors.filter((i) => i.code !== "missed_start").length,
        errorsByCode: byCode(errors),
        warningsByCode: byCode(ev.issues.filter((i) => i.level === "warning")),
        total,
        budget: intake.budget,
        overrunPct: intake.budget > 0 ? Math.max(0, ((total - intake.budget) / intake.budget) * 100) : 0,
        stopsPerDay: draft.days.reduce((a, d) => a + d.stops.length, 0) / (intake.nights + 1),
    };
}
