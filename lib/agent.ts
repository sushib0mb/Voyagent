import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { haversineKm } from "./distance";
import { findAirport, geocode, searchPlaces } from "./geo";
import { moreCities } from "./cities";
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

const GeocodeInput = z.object({ query: z.string().min(1), near_place_id: z.string().optional() });
const SearchInput = z.object({
    near_place_id: z.string(),
    keyword: z.string().min(2),
    radius_m: z.number().min(200).max(25000),
});
export const SEARCH_TOOLS: Anthropic.Beta.BetaTool[] = [
    {
        name: "geocode",
        description: "Find places by name or address (a landmark, a neighborhood, a hotel, a specific restaurant). Returns up to 5 places with ids, coordinates and opening hours when known. Results are biased toward the destination, or toward near_place_id when given (on a trip of several cities, CITY1, CITY2... for the later cities).",
        input_schema: { type: "object", properties: { query: { type: "string" }, near_place_id: { type: "string" } }, required: ["query"] },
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
    const keep = new Set(["ARR", "DEP", plan.hotel_place_id, ...(plan.hotels ?? []), ...plan.days.flatMap((d) => d.stops.map((s) => s.place_id))]);
    // a trip of several cities: each city's centre, hotel and move stops (lib/cities.ts)
    for (const id of Object.keys(registry)) if (/^(CITY|HOTEL|LEAVE|REACH)\d+$/.test(id)) keep.add(id);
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
    await prepareCities(intake, registry, center, log);
    return registry;
}

// a trip of several cities (lib/cities.ts): each later city's centre and hotel, and the airport or station each
// move leaves from and reaches, under the fixed ids CITY<k>, HOTEL<k>, LEAVE<k> and REACH<k>
async function prepareCities(intake: Intake, registry: Registry, first: Place, log: (m: string) => void) {
    if (!moreCities(intake).length) return;
    const centres: Place[] = [first];
    registry.CITY0 = { ...first, id: "CITY0" };
    for (const [i, c] of moreCities(intake).entries()) {
        const k = i + 1;
        log(`finding ${c.destination}`);
        const centre = (await geocode(c.destination))[0];
        if (!centre) throw new Error(`could not find "${c.destination}"`);
        centres.push(centre);
        registry[`CITY${k}`] = { ...centre, id: `CITY${k}` };
        const hotel = c.hotel.trim() ? (await geocode(c.hotel, centre))[0] : undefined;
        if (c.hotel.trim() && !hotel) log(`could not find hotel ${c.hotel}; using the centre of ${c.destination}`);
        registry[`HOTEL${k}`] = { ...(hotel ?? centre), id: `HOTEL${k}` };
        // a flight between airports, a train or bus between stations; "" is the hotel itself
        const stop = async (name: string, near: Place, alias: string) => {
            if (!name.trim()) return;
            // the trip's own airports are often the same ones (fly into LAS, later leave LAS for SFO)
            const same = [registry.ARR && intake.arrivalAirport, registry.DEP && intake.departureAirport].indexOf(name.trim());
            const known = c.travel === "flight" && same >= 0 ? [registry.ARR, registry.DEP][same] : undefined;
            if (known && haversineKm(known, near) < 80) {
                registry[alias] = { ...known, id: alias };
                return;
            }
            log(`finding ${name}`);
            // a failed lookup never stops the trip: the move then leaves from or reaches the hotel
            const hit = await (c.travel === "flight" ? findAirport(name.trim(), near) : geocode(name.trim(), near).then((h) => h[0])).catch(() => undefined);
            if (hit) registry[alias] = { ...hit, id: alias };
            else log(`could not find ${name}; the move uses the hotel instead`);
        };
        await stop(c.leaveFrom, centres[k - 1], `LEAVE${k}`);
        await stop(c.arriveAt, centre, `REACH${k}`);
    }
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
    // a connection dropped mid-turn (flaky wifi) is tried again, twice at most; the cached prefix keeps a retry cheap
    for (let attempt = 0; ; attempt++) {
        try {
            return await modelTurn(client, system, tools, messages, signal, model);
        } catch (e) {
            if (attempt >= 2 || signal?.aborted || !droppedConnection(e)) throw explained(e);
        }
    }
}

function droppedConnection(e: unknown): boolean {
    if (e instanceof Anthropic.APIUserAbortError) return false;
    if (e instanceof Anthropic.APIConnectionError) return true;
    const text = e instanceof Error ? `${e.message} ${String((e as { cause?: unknown }).cause ?? "")}` : "";
    return !(e instanceof Anthropic.APIError) && /terminated|ECONNRESET|socket hang up|fetch failed/i.test(text);
}

// the api's own message instead of the raw json body
function explained(e: unknown): unknown {
    if (!(e instanceof Anthropic.APIError)) return e;
    const body = e.error as { error?: { message?: string } } | undefined;
    const hint = e.status === 401 ? " (the API key was rejected; if it is yours, check it on the Account page)" : "";
    return new Error(`Claude API ${e.status ?? ""}: ${body?.error?.message ?? e.message}${hint}`);
}

function modelTurn(client: Anthropic, system: string, tools: Anthropic.Beta.BetaToolUnion[], messages: Anthropic.Beta.BetaMessageParam[], signal: AbortSignal | undefined, model: string) {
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
    return stream.finalMessage();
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
        const center = (input.near_place_id && registry[input.near_place_id]) || Object.values(registry)[0];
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
