import fs from "fs";
import path from "path";
import { evaluatePlan } from "../lib/checker";
import { SAMPLES } from "../lib/samplePlan";
import type { Draft, Evaluation, Intake, Registry } from "../lib/types";

// the demo's trips with their real transit check done once, so starting the demo (/demo) only writes rows:
// npx tsx demo/fixtures.ts writes lib/demoTrips.json. Bangkok, Boston and Las Vegas/SF are the dev samples; Paris is
// demo/paris.json (npx tsx demo/paris.ts)

interface Fixture {
    name: string;
    intake: Intake;
    draft: Draft;
    registry: Registry;
    evaluation: Evaluation;
}

async function main() {
    const out: Fixture[] = [];
    for (const name of ["bangkok", "boston", "vegas-sf"]) {
        const s = SAMPLES.find((x) => x.name === name)!;
        const evaluation = await evaluatePlan(s.intake, s.draft, s.registry);
        out.push({ name, intake: s.intake, draft: s.draft, registry: s.registry, evaluation });
        console.log(`${name}: checked`);
    }
    const paris = JSON.parse(fs.readFileSync(path.join(process.cwd(), "demo", "paris.json"), "utf8")) as Fixture;
    out.push({ name: "paris", intake: paris.intake, draft: paris.draft, registry: paris.registry, evaluation: paris.evaluation });
    const file = path.join(process.cwd(), "lib", "demoTrips.json");
    fs.writeFileSync(file, JSON.stringify(out) + "\n");
    console.log(`wrote ${file}, ${Math.round(fs.statSync(file).size / 1024)} kB`);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
