import fs from "fs";
import path from "path";
import type { HotelOptions } from "../lib/hotels";
import type { Draft, Evaluation, Registry, StreamEvent, TripState } from "../lib/types";

// the demo trip's "Choose your base" done once ahead: the hotel search and, for each hotel offered, the days rebuilt
// around it, so in class the card fills at once and "Stay here" takes a second instead of a long wait on transit.
// free: map search and real transit, no claude. npx tsx demo/hotels.ts writes lib/demoHotels.json. run it again
// after npm run demo:record, since it reads the recorded plan

async function main() {
    for (const f of [".env.local", ".env"]) if (fs.existsSync(f)) process.loadEnvFile(f);
    const { DEMO_INTAKE, demoKey } = await import("../lib/demo");
    const { hotelOptions } = await import("../lib/hotelSearch");
    const { withHotel } = await import("../lib/hotels");
    const { buildTrip } = await import("../lib/trip");
    const recording = JSON.parse(fs.readFileSync(path.join(process.cwd(), "lib", "demoTokyo.json"), "utf8")) as { events: { e: StreamEvent }[] };
    const result = recording.events.find((x) => x.e.type === "result")?.e as { draft: Draft; evaluation: Evaluation; registry: Registry; state?: TripState } | undefined;
    if (!result?.draft.state) throw new Error("lib/demoTokyo.json has no plan with a state; run npm run demo:record first");
    const intake = DEMO_INTAKE;
    const plan = { intake, draft: result.draft, registry: result.registry };

    const started = Date.now();
    const options: HotelOptions = await hotelOptions(intake, plan.draft, plan.registry);
    console.log(`${options.options.length} hotels found in ${Math.round((Date.now() - started) / 1000)}s`);
    const picks: Record<string, { draft: Draft; evaluation: Evaluation; registry: Registry; adjustments: string[] }> = {};
    for (const o of options.options) {
        const t = Date.now();
        const next = withHotel(plan, o.place);
        // as /api/revise does it for the Plan tab's pick; the restaurants it finds are added to the registry
        const built = await buildTrip(next.intake, next.state!, next.registry, { previous: plan.draft, fillMeals: true });
        picks[o.place.id] = { draft: built.draft, evaluation: built.evaluation, registry: next.registry, adjustments: built.adjustments };
        console.log(`${o.place.name}: rebuilt in ${Math.round((Date.now() - t) / 1000)}s`);
    }
    const file = path.join(process.cwd(), "lib", "demoHotels.json");
    fs.writeFileSync(file, JSON.stringify({ key: demoKey(intake, plan.draft.state), options, picks }) + "\n");
    console.log(`wrote ${file}, ${Math.round(fs.statSync(file).size / 1024)} kB`);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
