import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { findAirport, geocode, searchPlaces } from "./geo";
import type { Draft, Intake, Place, Registry } from "./types";

// what the planner shares with any claude flow: the model call, token accounting, and the place search tools

// the model and its effort can be changed without a code change, e.g. to compare cost and quality
// PLANNER_MODEL=claude-sonnet-5-5 or PLANNER_EFFORT=medium in .env.local
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];
export const MODEL = process.env.PLANNER_MODEL?.trim() || "claude-opus-5-5";
export const EFFORT: Effort = EFFORTS.find((e) => e === process.env.PLANNER_EFFORT?.trim()) ?? "low";
// a second, cheaper model for restaurant picks (web search and choose_meals), e.g. claude-haiku-5-5. unset: the
// planner's own model picks them in the same conversation, as before
export const MEALS_MODEL = process.env.PLANNER_MEALS_MODEL?.trim() || undefined;

// models that accept the server-side refusal fallback (Haiku has none)
const FALLBACK_MODELS = /^claude-(opus-5|fable-5|mythos-5|sonnet-5-5)/;

// the server's own client, created on first use so the app still loads without a key
let serverClient: Anthropic | undefined;

// the client for one run: the user's own key when they sent one, otherwise the server's
export function modelClient(userKey?: string): Anthropic {
    // never cached, so a user's key lives only as long as their run. the server's auth token and any base url
    // override are left out: a user's key goes to anthropic and nowhere else, with nothing of the owner's
    if (userKey) return new Anthropic({ apiKey: userKey, authToken: null, baseURL: "https://api.anthropic.com" });
    checkCredentials();
    return (serverClient ??= new Anthropic());
}

// $ per million tokens, for the cost line in the log; models not listed only get token counts.
// cache writes are the 5 minute kind, 1.25x input
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
    "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
    "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
    "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};
// web search is billed per search on top of tokens
const PER_SEARCH = 0.01;

// token use over a whole run, so runs can be compared when the model, effort or prompts change
export class UsageTotals {
    input = 0;
    output = 0;
    cacheRead = 0;
    cacheWrite = 0;
    searches = 0;
    turns = 0;
    add(u: Anthropic.Beta.BetaUsage) {
        this.turns++;
        this.input += u.input_tokens;
        this.output += u.output_tokens;
        this.cacheRead += u.cache_read_input_tokens ?? 0;
        this.cacheWrite += u.cache_creation_input_tokens ?? 0;
        this.searches += u.server_tool_use?.web_search_requests ?? 0;
    }
    // approximate $ for the run, tokens and web searches; undefined for a model without a listed price
    cost(model = MODEL) {
        const p = PRICES[model];
        return p && (this.input * p.input + this.cacheWrite * p.input * 1.25 + this.cacheRead * p.cacheRead + this.output * p.output) / 1e6 + this.searches * PER_SEARCH;
    }
    summary(model = MODEL, label = "run total") {
        const cost = this.cost(model);
        const k = (n: number) => `${(n / 1000).toFixed(1)}k`;
        return (
            `${label} (${model}, effort ${EFFORT}): ${this.turns} turns, ${k(this.input)} in, ${k(this.cacheRead)} cached, ${k(this.cacheWrite)} cache write, ` +
            `${k(this.output)} out${this.searches ? `, ${this.searches} web searches` : ""}${cost !== undefined ? `, about $${cost.toFixed(2)}` : ""}`
        );
    }
}

const GeocodeInput = z.object({ query: z.string().min(1) });
const SearchInput = z.object({
    near_place_id: z.string(),
    keyword: z.string().min(2),
    radius_m: z.number().min(200).max(25000),
});
export const SEARCH_TOOLS: Anthropic.Beta.BetaTool[] = [
    {
        name: "geocode",
        description: "Find places by name or address (a landmark, a neighborhood, a hotel, a specific restaurant). Returns up to 5 places with ids, coordinates and opening hours when known. Results are biased toward the destination.",
        input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
        eager_input_streaming: true,
    },
    {
        name: "search_places",
        description: "List real places matching one keyword around a known place, nearest first, with opening hours when known. Use plain type words like museum, temple, shrine, park, restaurant, cafe, ramen, market, zoo, viewpoint. A keyword with no results returns nothing; try another word, or geocode a specific place by name.",
        input_schema: {
            type: "object",
            properties: {
                near_place_id: { type: "string", description: "id of a place from an earlier result" },
                keyword: { type: "string", description: "one place type, e.g. museum" },
                radius_m: { type: "number", description: "search radius in meters, 200 to 25000" },
            },
            required: ["near_place_id", "keyword", "radius_m"],
        },
        eager_input_streaming: true,
    },
];

// search_places results shown to the planner, nearest first. every line stays in the conversation for the rest of
// the run, and a dozen is plenty to choose a few sights from; another keyword finds more
export const SEARCH_LIMIT = 12;

// one place for the model. `coords: false` for lists that give the distance instead (meal candidates, sights near
// free time), where the coordinates add tokens and nothing the model uses
export function placeLine(p: Place, coords = true) {
    const hints = [p.cuisine && `cuisine: ${p.cuisine}`, p.website && "website", p.notable && "notable"].filter(Boolean).join(", ");
    return `${p.id} | ${p.name} | ${p.kind}${hints ? ` (${hints})` : ""}${p.area ? ` | area: ${p.area}` : ""}${coords ? ` | ${p.lat.toFixed(4)},${p.lon.toFixed(4)}` : ""}${p.openingHours ? ` | hours: ${p.openingHours}` : ""}`;
}

// the places listed in the first message. a replan lists only the destination, the airports and the plan's own
// places: after a run the registry holds every search result, often a hundred or more, and they would be
// re-sent on every turn. the rest stay usable by id
export function knownPlaces(registry: Registry, plan?: Draft) {
    const all = Object.values(registry);
    if (!plan) return all.map((p) => placeLine(p)).join("\n");
    const keep = new Set(["ARR", "DEP", plan.hotel_place_id, ...plan.days.flatMap((d) => d.stops.map((s) => s.place_id))]);
    // the destination itself was found first, search_places and geocode bias toward it
    if (all[0]) keep.add(all[0].id);
    return all.filter((p) => keep.has(p.id)).map((p) => placeLine(p)).join("\n");
}

export async function prepareRegistry(intake: Intake, log: (m: string) => void): Promise<Registry> {
    const registry: Registry = {};
    log(`finding ${intake.destination}`);
    const center = (await geocode(intake.destination))[0];
    if (!center) throw new Error(`could not find "${intake.destination}"`);
    registry[center.id] = center;
    const airport = async (code: string, alias: "ARR" | "DEP") => {
        if (!code) return;
        log(`finding airport ${code}`);
        const hit = await findAirport(code, center);
        if (hit) registry[alias] = { ...hit, id: alias };
        else log(`could not find airport ${code}, skipping airport legs`);
    };
    await airport(intake.arrivalAirport, "ARR");
    await airport(intake.departureAirport, "DEP");
    if (intake.hotel) {
        log(`finding hotel ${intake.hotel}`);
        for (const h of await geocode(intake.hotel, center)) registry[h.id] = h;
    }
    return registry;
}

// the airports again after the traveler changed their flights: looked up near the trip's base, dropped when the
// airport is now blank. returns notes for the airports that could not be found (their legs are then left out)
export async function refreshAirports(intake: Intake, registry: Registry, near: Place): Promise<{ registry: Registry; notes: string[] }> {
    const next: Registry = { ...registry };
    const notes: string[] = [];
    for (const [code, alias] of [
        [intake.arrivalAirport, "ARR"],
        [intake.departureAirport, "DEP"],
    ] as const) {
        delete next[alias];
        if (!code.trim()) continue;
        const hit = await findAirport(code.trim(), near);
        if (hit) next[alias] = { ...hit, id: alias };
        else notes.push(`could not find the airport "${code.trim()}"; the plan leaves out that airport ride`);
    }
    return { registry: next, notes };
}

// one model turn. the system prompt carries its own cache breakpoint: tools and system are the same bytes for every
// trip, so a run that starts within a few minutes of another reads them from the cache instead of writing them
// again. the top-level breakpoint then caches the growing conversation turn by turn
export async function callModel(
    client: Anthropic,
    system: string,
    tools: Anthropic.Beta.BetaToolUnion[],
    messages: Anthropic.Beta.BetaMessageParam[],
    signal?: AbortSignal,
    model = MODEL,
) {
    signal?.throwIfAborted();
    const stream = client.beta.messages.stream(
        {
            model,
            max_tokens: 64000,
            ...(FALLBACK_MODELS.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
            output_config: { effort: EFFORT },
            cache_control: { type: "ephemeral" },
            system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
            tools,
            messages,
        },
        // a traveler who closes the page stops the run instead of paying for it
        { signal },
    );
    return stream.finalMessage().catch((e: unknown) => {
        // surface the api's own message instead of the raw json body
        if (e instanceof Anthropic.APIError) {
            const body = e.error as { error?: { message?: string } } | undefined;
            const hint = e.status === 401 ? " (the API key was rejected; if it is yours, check it on the Account page)" : "";
            throw new Error(`Claude API ${e.status ?? ""}: ${body?.error?.message ?? e.message}${hint}`);
        }
        throw e;
    });
}

function checkCredentials() {
    if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
        throw new Error("no Claude credentials: put ANTHROPIC_API_KEY=... in .env.local and restart the server");
    }
}

// geocode and search_places, null for any other tool
export async function runSearch(
    call: Anthropic.Beta.BetaToolUseBlock,
    registry: Registry,
    log: (m: string) => void,
): Promise<{ text: string; error: boolean } | null> {
    if (call.name === "geocode") {
        const input = GeocodeInput.parse(call.input);
        log(`geocode "${input.query}"`);
        const center = Object.values(registry)[0];
        const hits = await geocode(input.query, center);
        for (const h of hits) registry[h.id] = h;
        return { text: hits.length ? hits.map((p) => placeLine(p)).join("\n") : "no results", error: false };
    }
    if (call.name === "search_places") {
        const input = SearchInput.parse(call.input);
        const near = registry[input.near_place_id];
        if (!near) return { text: `unknown place id ${input.near_place_id}`, error: true };
        log(`search "${input.keyword}" near ${near.name}`);
        const hits = (await searchPlaces(near, input.keyword, input.radius_m)).slice(0, SEARCH_LIMIT);
        for (const h of hits) registry[h.id] = h;
        return { text: hits.length ? hits.map((p) => placeLine(p)).join("\n") : "no results", error: false };
    }
    return null;
}
