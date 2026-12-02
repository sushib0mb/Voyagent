import fs from "fs";
import path from "path";
import type { StreamEvent } from "../lib/types";

// plans the demo trip (lib/demo.ts) once with claude and saves every event with its time, for the demo build's
// replay: npm run demo:record. it calls claude, so it costs money (about $0.30)

async function main() {
    for (const f of [".env.local", ".env"]) if (fs.existsSync(f)) process.loadEnvFile(f);
    const { runPlanner } = await import("../lib/planner");
    const { DEMO_INTAKE } = await import("../lib/demo");
    const started = Date.now();
    const events: { at: number; e: StreamEvent }[] = [];
    await runPlanner(DEMO_INTAKE, (e) => {
        events.push({ at: Date.now() - started, e });
        if (e.type !== "result") console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${e.msg}`);
    });
    if (!events.some((x) => x.e.type === "result")) throw new Error("the run ended without a plan; nothing saved");
    const file = path.join(process.cwd(), "lib", "demoTokyo.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ intake: DEMO_INTAKE, events }) + "\n");
    console.log(`saved ${events.length} events over ${Math.round((Date.now() - started) / 1000)}s to ${file}`);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
