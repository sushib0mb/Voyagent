import fs from "fs";
import path from "path";
import type { HotelOptions } from "../lib/hotels";
import type { Draft, Evaluation, Registry, StreamEvent } from "../lib/types";

// the demo trip's Change plan done once with claude, on top of the hotel the demo picks (DEMO_CHANGE_HOTEL), and
// saved with every event's time so the Replan button plays it back whatever is typed: npm run demo:change. it calls
// claude, so it costs money (about $0.20-0.30). run it again after npx tsx demo/hotels.ts, since it starts from that pick

async function main() {
    for (const f of [".env.local", ".env"]) if (fs.existsSync(f)) process.loadEnvFile(f);
    const { runPlanner } = await import("../lib/planner");
    const { DEMO_INTAKE, DEMO_CHANGE, DEMO_CHANGE_HOTEL } = await import("../lib/demo");
    const { withHotel } = await import("../lib/hotels");
    const hotels = JSON.parse(fs.readFileSync(path.join(process.cwd(), "lib", "demoHotels.json"), "utf8")) as {
        options: HotelOptions;
        picks: Record<string, { draft: Draft; evaluation: Evaluation; registry: Registry }>;
    };
    const option = hotels.options.options.find((o) => o.place.id === DEMO_CHANGE_HOTEL);
    const pick = hotels.picks[DEMO_CHANGE_HOTEL];
    if (!option || !pick) throw new Error(`lib/demoHotels.json has no pick for ${DEMO_CHANGE_HOTEL}`);
    // the trip as the Plan tab holds it after "Stay here", and the request its Replan button sends
    const { intake } = withHotel({ intake: DEMO_INTAKE, draft: pick.draft, registry: pick.registry }, option.place);
    const prior = { draft: pick.draft, evaluation: pick.evaluation, registry: pick.registry, instruction: DEMO_CHANGE };
    console.log(`changing the plan at ${option.place.name}: "${DEMO_CHANGE}"`);

    const started = Date.now();
    const events: { at: number; e: StreamEvent }[] = [];
    await runPlanner(intake, (e) => {
        events.push({ at: Date.now() - started, e });
        if (e.type !== "result") console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${e.msg}`);
    }, prior);
    const result = events.find((x) => x.e.type === "result")?.e;
    if (!result || result.type !== "result") throw new Error("the run ended without a plan; nothing saved");
    for (const d of result.evaluation.days) console.log(d.date, d.stops.map((s) => s.name).join(" | "));
    const file = path.join(process.cwd(), "lib", "demoChange.json");
    fs.writeFileSync(file, JSON.stringify({ hotel: DEMO_CHANGE_HOTEL, instruction: DEMO_CHANGE, events }) + "\n");
    console.log(`saved ${events.length} events over ${Math.round((Date.now() - started) / 1000)}s to ${file}`);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
