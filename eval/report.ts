import { isUsable } from "./score";
import { ARMS, type Arm, type Generation, type Score } from "./types";
import { costUsd } from "./usage";

export interface Row {
    requestId: string;
    arm: Arm;
    generation: Generation;
    score?: Score;
    scoreError?: string;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);
const merge = (maps: Partial<Record<string, number>>[]) => {
    const out: Record<string, number> = {};
    for (const m of maps) for (const [k, v] of Object.entries(m)) out[k] = (out[k] ?? 0) + (v ?? 0);
    return out;
};

export function summarize(rows: Row[]) {
    // a trip the checker could not score (a map api outage) says nothing about the arm, so it is left out. a
    // failed generation stays in the count: the traveler got no plan
    const counted = rows.filter((r) => !r.scoreError);
    const scores = counted.flatMap((r) => (r.score ? [r.score] : []));
    const costs = rows.map((r) => (costUsd(r.generation.usage, r.generation.model) ?? 0) + r.generation.priorCostUsd);
    const places = sum(scores.map((s) => s.places));
    return {
        trips: counted.length,
        noPlan: counted.filter((r) => r.generation.error).length,
        notScored: rows.length - counted.length,
        places,
        notFound: sum(scores.map((s) => s.notFound)),
        notFoundPct: places ? (sum(scores.map((s) => s.notFound)) / places) * 100 : 0,
        errorsPerPlan: mean(scores.map((s) => s.errors)),
        errorsByCode: merge(scores.map((s) => s.errorsByCode)),
        warningsByCode: merge(scores.map((s) => s.warningsByCode)),
        zeroErrorPlans: scores.filter((s) => s.errors === 0).length,
        zeroErrorPlansIgnoringTimes: scores.filter((s) => s.errorsIgnoringTimes === 0).length,
        usablePlans: scores.filter(isUsable).length,
        overBudgetPlans: scores.filter((s) => s.overrunPct > 0).length,
        meanOverrunPct: mean(scores.filter((s) => s.overrunPct > 0).map((s) => s.overrunPct)),
        stopsPerDay: mean(scores.map((s) => s.stopsPerDay)),
        inputTokens: mean(rows.map((r) => r.generation.usage.input + r.generation.usage.cacheRead + r.generation.usage.cacheWrite)),
        outputTokens: mean(rows.map((r) => r.generation.usage.output)),
        webSearches: sum(rows.map((r) => r.generation.usage.searches)),
        costPerTripUsd: mean(costs),
        totalCostUsd: sum(costs),
        secondsPerTrip: mean(rows.map((r) => r.generation.seconds)),
    };
}

type Summary = ReturnType<typeof summarize>;

export function markdown(rows: Row[], meta: { run: string; dryRun: boolean }) {
    const arms = ARMS.filter((a) => rows.some((r) => r.arm === a));
    // compare like with like: when both arms ran, only requests both of them have a result for
    const usableIds = (arm: Arm) => new Set(rows.filter((r) => r.arm === arm && !r.scoreError).map((r) => r.requestId));
    const sets = arms.map(usableIds);
    const shared = rows.filter((r) => sets.every((s) => s.has(r.requestId)));
    const summaries = Object.fromEntries(arms.map((a) => [a, summarize(shared.filter((r) => r.arm === a))])) as Record<Arm, Summary>;

    const f = (n: number, d = 1) => n.toFixed(d);
    const table = (head: string[], body: string[][]) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...body.map((r) => `| ${r.join(" | ")} |`)].join("\n");
    const metric = (name: string, pick: (s: Summary) => string) => [name, ...arms.map((a) => pick(summaries[a]))];

    const metrics = table(
        ["Metric", ...arms],
        [
            metric("Trips compared", (s) => String(s.trips)),
            metric("No plan produced", (s) => String(s.noPlan)),
            metric("**Usable plans**", (s) => `**${s.usablePlans}/${s.trips}**`),
            metric("Plans with zero errors", (s) => `${s.zeroErrorPlans}/${s.trips}`),
            metric("Zero errors, ignoring missed_start", (s) => `${s.zeroErrorPlansIgnoringTimes}/${s.trips}`),
            metric("Errors per plan", (s) => f(s.errorsPerPlan, 2)),
            metric("Places not found", (s) => `${s.notFound}/${s.places} (${f(s.notFoundPct)}%)`),
            metric("Plans over budget", (s) => `${s.overBudgetPlans}/${s.trips}`),
            metric("Mean overrun when over", (s) => `${f(s.meanOverrunPct)}%`),
            metric("Stops per day", (s) => f(s.stopsPerDay)),
            metric("Input tokens per trip", (s) => String(Math.round(s.inputTokens))),
            metric("Output tokens per trip", (s) => String(Math.round(s.outputTokens))),
            metric("Web searches", (s) => String(s.webSearches)),
            metric("Cost per trip", (s) => `$${f(s.costPerTripUsd, 3)}`),
            metric("Total cost", (s) => `$${f(s.totalCostUsd, 2)}`),
            metric("Seconds per trip", (s) => String(Math.round(s.secondsPerTrip))),
        ],
    );

    const codes = (key: "errorsByCode" | "warningsByCode") => {
        const all = [...new Set(arms.flatMap((a) => Object.keys(summaries[a][key])))].sort();
        return all.length ? table(["Code", ...arms], all.map((c) => [`\`${c}\``, ...arms.map((a) => String(summaries[a][key][c] ?? 0))])) : "None.";
    };

    const trips = table(
        ["Request", "Arm", "Errors", "Not found", "Total / budget", "Result"],
        [...rows]
            .sort((a, b) => a.requestId.localeCompare(b.requestId) || a.arm.localeCompare(b.arm))
            .map(({ requestId, arm, score: s, generation, scoreError }) => [
                requestId,
                arm,
                s ? Object.entries(s.errorsByCode).map(([c, n]) => `${c}×${n}`).join(", ") || "0" : "–",
                s ? s.notFoundNames.join("; ").replace(/\|/g, "/") || "0" : "–",
                s ? `${s.total} / ${s.budget}` : "–",
                s ? (isUsable(s) ? "usable" : "not usable") : (scoreError ?? generation.error ?? "no plan").replace(/\s+/g, " ").replace(/\|/g, "/").slice(0, 120),
            ]),
    );

    const models = [...new Set(rows.map((r) => `${r.generation.model} (effort ${r.generation.effort})`))].join(", ");
    const skipped = rows.length - shared.length;
    const text = [
        `# Evaluation: ${meta.run}`,
        meta.dryRun ? "> **Dry run.** The model is mocked with fixtures. These numbers test the pipeline and are not evidence." : "",
        `Models: ${models}.${skipped ? ` ${skipped} result(s) left out of the comparison because the other arm has none or scoring failed.` : ""}`,
        metrics,
        "## Errors by code",
        codes("errorsByCode"),
        "## Warnings by code",
        codes("warningsByCode"),
        "## By trip",
        trips,
    ]
        .filter(Boolean)
        .join("\n\n");
    return { markdown: `${text}\n`, summaries };
}
