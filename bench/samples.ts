import fs from "fs";
import path from "path";
import type { Intake, Registry, Shortlist } from "../lib/types";
import { standIn, type Taste } from "./standIn";

// rebuilds the dev sample buttons from the bench trips with the planner's flow and no claude call, keeping the trip
// state so remove and dev reschedule work on them like on a real plan: npm run samples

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

async function main() {
    const dir = path.join(process.cwd(), "bench", "trips");
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
        const trip = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Trip;
        const registry = structuredClone(trip.registry);
        const built = await standIn(trip.intake, trip.list, registry, TASTES[trip.name] ?? { mealCost: { lunch: 15, dinner: 30 } });
        const summary = `${trip.list.summary} (dev sample: sights picked by hand, restaurants picked nearby, no claude call)`;
        const draft = { ...built.draft, summary };
        // only the places the plan and its state use, plus the airports
        const used = new Set(["ARR", "DEP", draft.hotel_place_id, ...draft.days.flatMap((d) => d.stops.map((s) => s.place_id)), ...built.state.list.items.map((i) => i.place_id), ...built.state.meals.map((m) => m.place_id)]);
        const reg = Object.fromEntries(Object.entries(registry).filter(([id]) => used.has(id)));
        const sample = { name: trip.name, intake: trip.intake, draft, registry: reg, state: built.state };
        fs.writeFileSync(path.join(process.cwd(), "lib", "samples", `${trip.name}.json`), JSON.stringify(sample, null, 4) + "\n");
        const errors = built.evaluation.issues.filter((i) => i.level === "error").length;
        console.log(`${trip.name}: ${errors} errors, ${built.state.meals.length} restaurants, ${built.adjustments.join("; ") || "no fixes"}`);
    }
}

main();
