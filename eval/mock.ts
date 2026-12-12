import Anthropic from "@anthropic-ai/sdk";
import fixtures from "./fixtures.json";
import type { TripRequest } from "./types";

// the dry run's stand-in for Claude. it replaces the sdk's streaming call, so everything else is the real code:
// the planner loop, its tools, the map and transit apis, the checker and the report. for the planner it plays a
// fixed script (look up sights, schedule, choose meals, finalize), reading ids out of the real tool results

type Params = Anthropic.Beta.MessageCreateParams;

// characters sent and received per arm, a measured starting point for the cost estimate
export const traffic: Record<string, { calls: number; sent: number; received: number }> = {};

function textOf(content: Anthropic.Beta.BetaMessageParam["content"] = "") {
    return typeof content === "string" ? content : content.map((b) => ("text" in b ? b.text : "")).join("");
}

function lastResults(params: Params) {
    const content = params.messages[params.messages.length - 1].content;
    if (!content || typeof content === "string") return [];
    return content.flatMap((b) => (b.type === "tool_result" ? [typeof b.content === "string" ? b.content : ""] : []));
}

const call = (name: string, input: unknown, i = 0) => ({ type: "tool_use", id: `toolu_mock_${name}_${i}`, name, input });

function plannerTurn(params: Params, request: TripRequest, state: Map<string, { hotel: string }>) {
    const fixture = fixtures[request.id as keyof typeof fixtures];
    const previous = params.messages.at(-2);
    const lastTool =
        previous?.role === "assistant" && typeof previous.content !== "string"
            ? previous.content.flatMap((b) => (b.type === "tool_use" ? [b.name] : []))[0]
            : undefined;

    if (!lastTool) return [request.intake.hotel || request.intake.destination, ...fixture.sights].map((query, i) => call("geocode", { query }, i));
    if (lastTool === "geocode") {
        // each result starts with "id | name | ..."; "no results" has no id
        const [hotel, ...sights] = lastResults(params).map((r) => (r.includes(" | ") ? r.split(" | ")[0] : ""));
        state.set(request.id, { hotel });
        return [
            call("schedule_trip", {
                hotel_place_id: hotel,
                local_costs: fixture.baseline.local_costs,
                items: [...new Set(sights.filter(Boolean))].map((place_id, i) => ({ place_id, priority: i < 3 ? "must" : "nice", duration_min: 90, cost_per_person: 15 })),
                summary: "dry run",
            }),
        ];
    }
    if (lastTool === "schedule_trip") {
        const used = new Set<string>();
        const choices: { slot: string; place_id: string; cost_per_person: number }[] = [];
        // a slot heading ending in "nearby and open:" is followed by indented candidate lines
        for (const block of (lastResults(params)[0] ?? "").split(/^(?=\[)/m)) {
            const slot = /^\[(.+?)\].*nearby and open:/.exec(block)?.[1];
            const id = slot && [...block.matchAll(/^ {4}([nwr]\d+) \|/gm)].map((m) => m[1]).find((c) => !used.has(c));
            if (!slot || !id) continue;
            used.add(id);
            choices.push({ slot, place_id: id, cost_per_person: 25 });
        }
        if (choices.length) return [call("choose_meals", { choices })];
    }
    if (lastTool === "schedule_trip" || lastTool === "choose_meals") return [call("finalize_trip", {})];
    return [{ type: "text", text: "This is the dry run's fixed reply." }];
}

export function mockClaude(requests: TripRequest[]) {
    // no real key may be in reach, and any request the mock missed would go nowhere
    process.env.ANTHROPIC_API_KEY = "dry-run-not-a-key";
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";

    const state = new Map<string, { hotel: string }>();
    const messages = Object.getPrototypeOf(new Anthropic().beta.messages) as { stream: unknown };
    messages.stream = (params: Params) => ({
        finalMessage: async () => {
            const first = textOf(params.messages[0].content);
            const request = requests.find((r) => first.includes(`"destination": "${r.intake.destination}"`) && first.includes(`"startDate": "${r.intake.startDate}"`));
            if (!request || !(request.id in fixtures)) throw new Error("dry run: no fixture for this request");
            const planner = !!params.tools?.length;
            const content = planner
                ? plannerTurn(params, request, state)
                : [{ type: "text", text: JSON.stringify(fixtures[request.id as keyof typeof fixtures].baseline) }];
            const sent = JSON.stringify([params.system, params.tools ?? [], params.messages]).length;
            const received = JSON.stringify(content).length;
            const t = (traffic[planner ? "voyagent" : "baseline"] ??= { calls: 0, sent: 0, received: 0 });
            t.calls++;
            t.sent += sent;
            t.received += received;
            return {
                content,
                stop_reason: content[0].type === "tool_use" ? "tool_use" : "end_turn",
                // roughly four characters a token, only to exercise the cost arithmetic
                usage: { input_tokens: Math.round(sent / 4), output_tokens: Math.round(received / 4), cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
            };
        },
    });
}
