import { EFFORT, MODEL } from "../lib/agent";
import { runPlanner } from "../lib/planner";
import { askChatbot } from "./baseline";
import type { Arm, Generation, TripRequest } from "./types";
import { addTurnLog, noUsage } from "./usage";

// the paid step: one model run for one request in one arm. errors are recorded, never thrown, with whatever
// the attempt already cost
export async function generate(request: TripRequest, arm: Arm): Promise<Generation> {
    const started = Date.now();
    const gen: Generation = { requestId: request.id, arm, model: MODEL, effort: EFFORT, at: new Date().toISOString(), seconds: 0, usage: noUsage(), priorCostUsd: 0 };
    try {
        if (arm === "baseline") gen.itinerary = await askChatbot(request.intake, gen.usage);
        else {
            const log = (gen.log = [] as string[]);
            await runPlanner(request.intake, (e) => {
                if (e.type === "log") {
                    log.push(e.msg);
                    addTurnLog(gen.usage, e.msg);
                } else if (e.type === "result") gen.plan = { draft: e.draft, registry: e.registry };
                else log.push(`error: ${e.msg}`);
            });
            if (!gen.plan) throw new Error("the planner returned no plan");
        }
    } catch (e) {
        gen.error = e instanceof Error ? e.message : String(e);
    }
    gen.seconds = Math.round((Date.now() - started) / 1000);
    return gen;
}
