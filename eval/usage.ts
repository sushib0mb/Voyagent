import type { Usage } from "./types";

// $ per million tokens, kept in step with PRICES in lib/agent.ts, which is not exported
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
    "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
    "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
};
// web search is billed per request on top of tokens, $10 per 1,000
const SEARCH_USD = 0.01;

export const noUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0, turns: 0 });

export const knownPrice = (model: string) => model in PRICES;

export function costUsd(u: Usage, model: string) {
    const p = PRICES[model];
    if (!p) return null;
    // cache writes are the 5 minute kind, 1.25x input
    return (u.input * p.input + u.cacheWrite * p.input * 1.25 + u.cacheRead * p.cacheRead + u.output * p.output) / 1e6 + u.searches * SEARCH_USD;
}

// the planner reports each turn's usage only as this log line, see runPlanner in lib/planner.ts
const TURN = /^tokens: (\d+) in, (\d+) cached, (\d+) cache write, (\d+) out(?:, (\d+) web searches)?$/;

export function addTurnLog(u: Usage, line: string) {
    const m = TURN.exec(line);
    if (!m) return;
    u.turns++;
    u.input += Number(m[1]);
    u.cacheRead += Number(m[2]);
    u.cacheWrite += Number(m[3]);
    u.output += Number(m[4]);
    u.searches += Number(m[5] ?? 0);
}
