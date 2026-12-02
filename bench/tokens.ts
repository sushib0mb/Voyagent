import fs from "fs";
import path from "path";
import { placeLine, SEARCH_LIMIT } from "../lib/agent";
import { gapSuggestions, PlanSession } from "../lib/planSession";
import { MEAL_SEARCHES } from "../lib/mealAgent";
import { firstMessage, SYSTEM, TOOLS, WEB_SEARCHES } from "../lib/planner";
import type { Intake, Registry, Shortlist, ShortlistItem } from "../lib/types";

// what one new plan costs in Claude tokens, estimated without calling Claude: npm run bench:tokens
//
// the planning tools run for real on the bench trips (map and transit lookups, cached in .cache, free), so every
// tool result is the real text the model would read. what Claude itself would write is modelled: the searches it
// makes, the shortlist it sends, its thinking and its web searches (see ASSUME). tokens are estimated from
// characters (CHARS_PER_TOKEN); the comparison between versions matters more than the absolute numbers.
// --meals-model shows the split when PLANNER_MEALS_MODEL hands restaurants to a second model

const CHARS_PER_TOKEN = 3.3;
const tok = (s: string) => Math.ceil(s.length / CHARS_PER_TOKEN);

const args = process.argv.slice(2);
const mealsModel = args.includes("--meals-model");
const resend = args.includes("--resend-shortlist");

// what Claude's side of a run is assumed to look like, from the system prompt and the logs of earlier runs
const ASSUME = {
    // one geocode per shortlisted sight, a third more for misses and the hotel
    geocodesPerSight: 1.3,
    searchPlacesCalls: 3,
    // search turns before the first schedule_trip
    searchTurns: 2,
    // low effort: short thinking before each tool call
    thinkingPerTurn: 300,
    // the tokens one web search adds to the conversation (results after the tool's own filtering)
    webSearchTokens: 3000,
    // the prompt allows this many; assume they are all used
    webSearches: mealsModel ? MEAL_SEARCHES : WEB_SEARCHES,
    replyTokens: 150,
};

const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, perSearch: 0.01 };

interface Trip {
    name: string;
    intake: Intake;
    list: Shortlist;
    registry: Registry;
}

interface Turn {
    label: string;
    // new tokens the turn adds before the model answers (tool results, or the first message)
    added: number;
    output: number;
    searches?: number;
}


async function measure(trip: Trip) {
    const registry = structuredClone(trip.registry);
    const session = new PlanSession(trip.intake, registry, { requireFull: true });
    const places = Object.values(registry);
    const avgLine = places.reduce((n, p) => n + tok(placeLine(p)) + 1, 0) / places.length;
    const sights = trip.list.items.length;

    const turns: Turn[] = [];
    const first = tok(firstMessage(trip.intake, registry));
    const geocodes = Math.round(sights * ASSUME.geocodesPerSight);
    const searchResults = geocodes * 5 * avgLine * 0.8 + ASSUME.searchPlacesCalls * SEARCH_LIMIT * avgLine * 0.9;
    const callTokens = (geocodes + ASSUME.searchPlacesCalls) * 30;
    turns.push({ label: "first message, searches", added: first, output: callTokens / ASSUME.searchTurns + ASSUME.thinkingPerTurn });
    turns.push({ label: "search results, more searches", added: searchResults / ASSUME.searchTurns, output: callTokens / ASSUME.searchTurns + ASSUME.thinkingPerTurn });

    // round 1: the bench shortlist. later rounds add sights near the free time, as the prompt tells Claude to
    let list = trip.list;
    let out = await session.scheduleTrip(list);
    turns.push({ label: "search results, schedule_trip", added: searchResults / ASSUME.searchTurns, output: tok(JSON.stringify(list)) + ASSUME.thinkingPerTurn });
    for (let round = 2; round <= 3 && session.scheduled?.gaps.length && session.scheduled.pool.short; round++) {
        const ideas = await gapSuggestions(session.scheduled, list, registry);
        const add: ShortlistItem[] = ideas.flatMap((i) => i.places.slice(0, 2)).map((p) => ({ place_id: p.id, priority: "nice", duration_min: 60, cost_per_person: 0 }));
        if (!add.length) break;
        list = { ...list, items: [...list.items, ...add] };
        const sent = resend ? JSON.stringify(list) : JSON.stringify({ add });
        const report = out.text;
        out = resend ? await session.scheduleTrip(list) : await session.editTrip({ add });
        turns.push({ label: `report, ${resend ? "schedule_trip" : "edit_trip"} round ${round}`, added: tok(report), output: tok(sent) + ASSUME.thinkingPerTurn });
    }

    // restaurants: the first listed candidate of each open slot
    const picks = [...out.text.matchAll(/^\[(\d{4}-\d{2}-\d{2} (?:lunch|dinner))\][^\n]*nearby and open:\n {4}(\S+) \|/gm)].map((m) => ({ slot: m[1], place_id: m[2], cost_per_person: 20, note: "well reviewed for its local dishes" }));
    const mealsCall = tok(JSON.stringify({ choices: picks }));
    const lastReport = tok(out.text);
    const meals = await session.chooseMeals({ choices: picks.length ? picks : [{ slot: "none", place_id: "none", cost_per_person: 0 }] });
    const final = await session.finalizeTrip();

    const mealTurns: Turn[] = [
        { label: "report, web searches", added: lastReport, output: ASSUME.webSearches * 40 + ASSUME.thinkingPerTurn, searches: ASSUME.webSearches },
        { label: "search results, choose_meals", added: ASSUME.webSearches * ASSUME.webSearchTokens, output: mealsCall + ASSUME.thinkingPerTurn },
    ];
    const endTurns: Turn[] = [
        { label: "meals report, finalize_trip", added: tok(meals.text), output: 20 + ASSUME.thinkingPerTurn },
        { label: "final check, reply", added: tok(final.text), output: ASSUME.replyTokens + ASSUME.thinkingPerTurn },
    ];
    const prefix = tok(SYSTEM) + tok(JSON.stringify(TOOLS)) + 400; // 400: the server's own tool and system wrapping
    if (!mealsModel) return { name: trip.name, prefix, main: [...turns, ...mealTurns, ...endTurns], side: [] as Turn[], sights: list.items.length, slots: picks.length };
    // a second model picks restaurants from a short brief; the main conversation sees only its outcome
    const side: Turn[] = [{ label: "brief, web searches", added: 900 + lastReport, output: ASSUME.webSearches * 40 + ASSUME.thinkingPerTurn, searches: ASSUME.webSearches }, mealTurns[1]];
    const main = [...turns, { label: "report, choose_restaurants", added: lastReport, output: 20 + ASSUME.thinkingPerTurn }, ...endTurns];
    return { name: trip.name, prefix, main, side, sidePrefix: 1500, sights: list.items.length, slots: picks.length };
}

// cost of one conversation: each turn reads the cached prefix, writes what it adds, and pays for its output
function cost(prefix: number, turns: Turn[], price = PRICE) {
    let context = 0;
    let read = 0;
    let write = prefix;
    let output = 0;
    let searches = 0;
    let lastOut = 0;
    for (const [i, t] of turns.entries()) {
        const added = t.added + lastOut;
        if (i > 0) read += prefix + context;
        write += added;
        context += added;
        output += t.output;
        lastOut = t.output;
        searches += t.searches ?? 0;
    }
    const dollars = (write * price.cacheWrite + read * price.cacheRead + output * price.output) / 1e6 + searches * price.perSearch;
    return { turns: turns.length, input: read + write, read, write, output, searches, dollars };
}

const k = (n: number) => `${(n / 1000).toFixed(1)}k`;

async function main() {
    const dir = path.join(process.cwd(), "bench", "trips");
    const rows: string[] = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
        const trip = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Trip;
        const m = await measure(trip);
        const c = cost(m.prefix, m.main);
        console.log(`\n${m.name}: ${m.sights} sights, ${m.slots} meal slots, prompt prefix ${k(m.prefix)}`);
        for (const t of m.main) console.log(`  ${t.label.padEnd(34)} +${k(t.added)} in, ${k(t.output)} out`);
        let line = `${m.name}: ${c.turns} turns, ${k(c.input)} input (${k(c.write)} written, ${k(c.read)} cache reads), ${k(c.output)} output, $${c.dollars.toFixed(2)}`;
        if (m.side.length) {
            const s = cost(m.sidePrefix ?? 0, m.side, { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, perSearch: 0.01 });
            line += ` + meals model (Haiku 5.5 prices) ${k(s.input)} in, ${k(s.output)} out, $${s.dollars.toFixed(2)}`;
        }
        rows.push(line);
    }
    console.log(`\n${rows.join("\n")}`);
}

main();
