import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parseArgs } from "util";
import requestsJson from "./requests.json";
import { ARMS, type Arm, type Generation, type TripRequest } from "./types";
import type { Row } from "./report";

// npm run eval -- --dry-run | --check | --real --max-usd N | --report, see eval/README.md.
// everything that reads lib/ is imported after the environment is set, since lib/agent.ts reads
// PLANNER_MODEL and PLANNER_EFFORT once, when it is first loaded

const USAGE = `usage: npm run eval -- <mode> [options]
modes:
  --dry-run          mocked model, 2 requests, free
  --check            look up every request's destination, airports and hotel on the map apis, free
  --real             call Claude. needs --max-usd
  --report           rebuild the tables from saved model outputs, free
options:
  --max-usd N        stop before a model run that could take the run's total past N dollars
  --run NAME         results folder under eval/results (default: model and effort); reusing it resumes
  --only a,b         request ids
  --arms a,b         baseline, voyagent (default both)
  --retry-failed     run failed model runs again (they cost money again)`;

// a deliberately high guess per model run, used until the run has real figures of its own
const FIRST_GUESS_USD: Record<Arm, number> = { baseline: 0.25, voyagent: 2 };
const DRY_IDS = ["bos-museums", "par-classic"];
const ROOT = path.dirname(fileURLToPath(import.meta.url));

const readJson = <T>(file: string): T | undefined => (fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : undefined);
function writeJson(file: string, data: unknown) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}

async function main() {
    const { values: args } = parseArgs({
        args: process.argv.slice(2).filter((a) => a !== "--"),
        options: {
            "dry-run": { type: "boolean" },
            check: { type: "boolean" },
            real: { type: "boolean" },
            report: { type: "boolean" },
            "retry-failed": { type: "boolean" },
            "max-usd": { type: "string" },
            run: { type: "string" },
            only: { type: "string" },
            arms: { type: "string" },
        },
    });
    const modes = [args["dry-run"], args.check, args.real, args.report].filter(Boolean).length;
    if (modes !== 1) return console.log(USAGE);
    const dryRun = !!args["dry-run"];

    // .env.local wins over .env, and neither overrides what the shell already set. the dry run reads neither,
    // so its model name and key never depend on the machine
    if (!dryRun) for (const f of [".env.local", ".env"]) if (fs.existsSync(f)) process.loadEnvFile(f);

    let requests = requestsJson as TripRequest[];
    const only = args.only?.split(",") ?? (dryRun ? DRY_IDS : undefined);
    if (only) {
        const unknown = only.filter((id) => !requests.some((r) => r.id === id));
        if (unknown.length) throw new Error(`unknown request id: ${unknown.join(", ")}`);
        requests = requests.filter((r) => only.includes(r.id));
    }
    const arms = (args.arms?.split(",") ?? ARMS) as Arm[];
    if (arms.some((a) => !ARMS.includes(a))) throw new Error(`arms are ${ARMS.join(", ")}`);

    if (dryRun) (await import("./mock")).mockClaude(requests);

    const { MODEL, EFFORT, prepareRegistry } = await import("../lib/agent");
    const { generate } = await import("./generate");
    const { scoreGeneration } = await import("./score");
    const { markdown } = await import("./report");
    const { costUsd, knownPrice } = await import("./usage");

    // timetables for past dates are gone, which would look like broken plans
    const today = new Date().toISOString().slice(0, 10);
    const past = requests.filter((r) => r.intake.startDate <= today);
    if (past.length && !args.report) throw new Error(`these requests start today or earlier, move their dates forward: ${past.map((r) => r.id).join(", ")}`);

    if (args.check) {
        let bad = 0;
        for (const r of requests) {
            const log: string[] = [];
            try {
                const registry = await prepareRegistry(r.intake, (m) => log.push(m));
                const missing = log.filter((m) => m.startsWith("could not find"));
                if (r.intake.hotel && !log.some((m) => m.startsWith("finding hotel"))) missing.push("hotel not looked up");
                const places = Object.values(registry);
                console.log(`${r.id}: ${missing.length ? missing.join("; ") : "ok"} | ${places[0].name} | ${registry.ARR?.name ?? "no ARR"} | ${places.length} places`);
                bad += missing.length;
            } catch (e) {
                bad++;
                console.log(`${r.id}: ${e instanceof Error ? e.message : e}`);
            }
        }
        console.log(`${requests.length} requests checked, ${bad} problem(s)`);
        process.exitCode = bad ? 1 : 0;
        return;
    }

    const run = args.run ?? (dryRun ? "dry-run" : `${MODEL}-${EFFORT}`);
    if (!/^[\w.-]+$/.test(run)) throw new Error("--run may use letters, digits, dot, dash and underscore");
    if (args.real && run === "dry-run") throw new Error("results/dry-run is for --dry-run only");
    const dir = path.join(ROOT, "results", run);
    // a dry run always starts clean, so it never reports an earlier run's files
    if (dryRun) {
        if (run !== "dry-run") throw new Error("--dry-run always writes to results/dry-run");
        fs.rmSync(dir, { recursive: true, force: true });
    }
    const file = (id: string, arm: Arm) => path.join(dir, "raw", `${id}.${arm}.json`);
    const saved = () => (requestsJson as TripRequest[]).flatMap((r) => ARMS.flatMap((a) => readJson<Generation>(file(r.id, a)) ?? []));
    const costOf = (g: Generation) => (costUsd(g.usage, g.model) ?? 0) + g.priorCostUsd;

    let limit = Infinity;
    if (args.real) {
        limit = Number(args["max-usd"]);
        if (!(limit > 0)) throw new Error("--real needs --max-usd, the most this run may spend in dollars");
        if (!knownPrice(MODEL)) throw new Error(`no price for ${MODEL}, add it to eval/usage.ts so the spend limit works`);
        if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) throw new Error("no Claude credentials: put ANTHROPIC_API_KEY=... in .env.local");
    }

    // 1. the paid step, skipped by --report
    if (!args.report) {
        let failedForFree = 0;
        generating: for (const r of requests) {
            for (const arm of arms) {
                const old = readJson<Generation>(file(r.id, arm));
                // a failure that never reached the model costs nothing to try again
                if (old && (!old.error || (old.usage.turns > 0 && !args["retry-failed"]))) continue;
                const spent = saved().reduce((a, g) => a + costOf(g), 0);
                const seen = saved().filter((g) => g.arm === arm && !g.error).map((g) => costUsd(g.usage, g.model) ?? 0);
                const next = seen.length ? Math.max(...seen) : FIRST_GUESS_USD[arm];
                if (!dryRun && spent + next > limit) {
                    console.log(`stopping: spent $${spent.toFixed(2)}, the next ${arm} run could cost $${next.toFixed(2)}, limit is $${limit}. run again with a higher --max-usd to continue`);
                    break generating;
                }
                console.log(`${r.id} / ${arm}: running`);
                const gen = await generate(r, arm);
                if (old) gen.priorCostUsd = costOf(old);
                writeJson(file(r.id, arm), gen);
                console.log(`${r.id} / ${arm}: ${gen.error ? `failed: ${gen.error}` : "done"} in ${gen.seconds}s, $${(costUsd(gen.usage, gen.model) ?? 0).toFixed(3)}${dryRun ? " (mock)" : ""}`);
                failedForFree = gen.error && gen.usage.turns === 0 ? failedForFree + 1 : 0;
                if (failedForFree >= 3) throw new Error("three runs in a row failed before reaching the model, stopping; check the key and the network");
            }
        }
    }

    // 2. the free step: score every saved plan again
    const rows: Row[] = [];
    for (const r of requests) {
        for (const arm of arms) {
            const generation = readJson<Generation>(file(r.id, arm));
            if (!generation) continue;
            const row: Row = { requestId: r.id, arm, generation: { ...generation, plan: undefined, itinerary: undefined, log: undefined } };
            if (!generation.error) {
                console.log(`${r.id} / ${arm}: scoring`);
                try {
                    row.score = await scoreGeneration(r.intake, generation, () => {});
                } catch (e) {
                    row.scoreError = `scoring failed: ${e instanceof Error ? e.message : e}`;
                    console.log(`${r.id} / ${arm}: ${row.scoreError}`);
                }
            }
            rows.push(row);
        }
    }
    if (!rows.length) return console.log(`no saved runs in ${dir}`);

    const report = markdown(rows, { run, dryRun: run === "dry-run" });
    // a partial run (--only, --arms) gets its own files, so it never overwrites the full summary
    const name = !dryRun && (args.only || args.arms) ? "summary-partial" : "summary";
    writeJson(path.join(dir, `${name}.json`), { run, scoredAt: new Date().toISOString(), summaries: report.summaries, rows });
    fs.writeFileSync(path.join(dir, `${name}.md`), report.markdown);
    console.log(`\n${report.markdown}\nwritten to ${path.relative(process.cwd(), path.join(dir, `${name}.md`))}`);

    if (dryRun) {
        const { traffic } = await import("./mock");
        for (const [arm, t] of Object.entries(traffic)) console.log(`${arm}: ${t.calls} mocked calls, ${t.sent} characters sent, ${t.received} received`);
        // the dry run is the harness's own test: every step must have worked
        const broken = rows.filter((r) => r.generation.error || r.scoreError || r.generation.usage.turns === 0);
        if (broken.length || rows.length !== requests.length * arms.length) throw new Error("dry run failed, see the table above");
        console.log("dry run passed");
    }
}

main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
});
