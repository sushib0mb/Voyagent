import fs from "fs";
import path from "path";
import { haversineKm } from "../lib/geo";
import { PACE_DAY } from "../lib/rules";
import type { Intake, Registry, Shortlist } from "../lib/types";
import type { Built } from "../lib/trip";
import { standIn, type Taste } from "./standIn";

// scores the planner on saved trips without calling claude: npm run bench, or npm run bench -- --save to keep the
// result as the baseline later runs are compared with, --only tokyo for one city. real transit and map lookups are
// cached in .cache, so only the first run of a trip is slow

const DIR = path.join(process.cwd(), "bench");
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;

const TASTES: Record<string, Taste> = {
    tokyo: { mealCost: { lunch: 15, dinner: 30 }, local: /japanese|ramen|sushi|udon|soba|tonkatsu|yakitori|izakaya|tempura/ },
    boston: { mealCost: { lunch: 20, dinner: 40 }, local: /seafood|american|italian|regional/ },
    bangkok: { mealCost: { lunch: 6, dinner: 12 }, local: /thai|noodle|isan/ },
};

interface Trip {
    name: string;
    intake: Intake;
    list: Shortlist;
    registry: Registry;
}

export interface Score {
    errors: number;
    warnings: number;
    // nearby sights put on different days, the checker's grouping warning
    splitArea: number;
    // hours spent waiting at a place before its visit or back at the hotel before the pace's evening window
    idleH: number;
    travelH: number;
    km: number;
    // average extra distance a meal adds between the stops around it
    mealDetourKm: number;
    // meals with no restaurant, held as "lunch near X"
    lostMeals: number;
    droppedMust: number;
    rearranged: number;
    secs: number;
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export function score(intake: Intake, run: Built, registry: Registry, secs: number): Score {
    const ev = run.evaluation;
    const pace = PACE_DAY[intake.pace];
    let idle = 0;
    let travel = 0;
    let km = 0;
    const detours: number[] = [];
    ev.days.forEach((d, di) => {
        for (const s of d.stops) if (s.startMin - s.arriveMin >= 20) idle += s.startMin - s.arriveMin;
        for (const l of d.legs) {
            travel += l.minutes;
            km += l.km;
        }
        const last = d.legs.at(-1);
        if (last && di < ev.days.length - 1 && last.arriveMin < pace.backFrom) idle += pace.backFrom - last.arriveMin;
        d.stops.forEach((s, si) => {
            if (!s.meal) return;
            const prev = registry[d.stops[si - 1]?.placeId ?? ""];
            const next = registry[d.stops[si + 1]?.placeId ?? ""];
            const here = registry[s.placeId];
            if (prev && next && here) detours.push(haversineKm(prev, here) + haversineKm(here, next) - haversineKm(prev, next));
        });
    });
    const placed = new Set(run.draft.days.flatMap((d) => d.stops.map((s) => s.place_id)));
    return {
        errors: ev.issues.filter((i) => i.level === "error").length,
        warnings: ev.issues.filter((i) => i.level === "warning").length,
        splitArea: ev.issues.filter((i) => i.code === "split_area").length,
        idleH: round(idle / 60),
        travelH: round(travel / 60),
        km: Math.round(km),
        mealDetourKm: round(detours.length ? detours.reduce((a, b) => a + b, 0) / detours.length : 0, 2),
        lostMeals: ev.days.flatMap((d) => d.stops).filter((s) => /^(Lunch|Dinner) near /.test(s.name)).length,
        droppedMust: run.state.list.items.filter((i) => i.priority === "must" && !i.meal && !placed.has(i.place_id)).length,
        rearranged: run.adjustments.filter((a) => a.startsWith("re-arranged")).length,
        secs: Math.round(secs),
    };
}

const VARIANTS: { name: string; change: Partial<Intake> }[] = [
    { name: "base", change: {} },
    { name: "relaxed", change: { pace: "relaxed" } },
    { name: "packed", change: { pace: "packed" } },
];

async function main() {
    const trips: Trip[] = fs
        .readdirSync(path.join(DIR, "trips"))
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(fs.readFileSync(path.join(DIR, "trips", f), "utf8")) as Trip)
        .filter((t) => !only || t.name === only);
    const results: Record<string, Score> = {};
    for (const trip of trips) {
        for (const v of VARIANTS) {
            const key = `${trip.name}/${v.name}`;
            const intake = { ...trip.intake, ...v.change };
            const registry = structuredClone(trip.registry);
            const t0 = Date.now();
            const run = await standIn(intake, trip.list, registry, TASTES[trip.name] ?? { mealCost: { lunch: 15, dinner: 30 } });
            results[key] = score(intake, run, registry, (Date.now() - t0) / 1000);
            const issues = run.evaluation.issues.filter((i) => i.level === "error").map((i) => `${i.code} ${i.day ?? ""}`);
            console.log(`${key}: ${JSON.stringify(results[key])}${issues.length ? `  errors: ${issues.join(", ")}` : ""}`);
        }
    }
    fs.writeFileSync(path.join(DIR, "last.json"), JSON.stringify(results, null, 4) + "\n");

    const basePath = path.join(DIR, "baseline.json");
    const base: Record<string, Score> = fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, "utf8")) : {};
    const keys = Object.keys(results);
    const metrics = Object.keys(results[keys[0]]) as (keyof Score)[];
    const total = (rs: Record<string, Score>, m: keyof Score) => round(keys.reduce((a, k) => a + (rs[k]?.[m] ?? 0), 0), 2);
    console.log("\ntotals over", keys.length, "trips" + (Object.keys(base).length ? " (baseline → now)" : ""));
    for (const m of metrics) {
        const now = total(results, m);
        console.log(`  ${m.padEnd(13)} ${keys.every((k) => base[k]) ? `${total(base, m)} → ${now}` : now}`);
    }
    if (args.includes("--save")) {
        fs.writeFileSync(basePath, JSON.stringify(results, null, 4) + "\n");
        console.log("saved as the baseline");
    }
}

main();
