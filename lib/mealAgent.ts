import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { callModel, runSearch, SEARCH_TOOLS, UsageTotals } from "./agent";
import type { PlanSession, ToolOut } from "./planSession";

// restaurant picks on a second, cheaper model (PLANNER_MEALS_MODEL), as a helper the planner calls with
// choose_restaurants. it gets a short brief (the traveler's food wishes and the latest report's meal slots)
// instead of the planner's whole conversation, and its web search results never enter the planner's context.
// it uses the planner's session, so its picks are checked exactly like the planner's own

export const MEAL_SEARCHES = 4;
const MAX_TURNS = 8;

export const MEALS_SYSTEM = `You choose restaurants for the meal slots of a trip that is already planned. Quality matters: use web_search to find well-reviewed places near the slots, one search per area rather than per meal (at most ${MEAL_SEARCHES} searches), for example "best lunch near Museum of Fine Arts Boston". The pick must be near its slot: take one of the listed candidates, or geocode a well-reviewed place you found by name and use its id. Every place must come from the tools' results or the brief; never invent ids.
Call choose_meals with all slots in one call where you can. It rejects places too far from the slot or closed at that time; pick again for those. Vary cuisines across the trip, keep prices reasonable for the traveler, and say in the note why the place is worth it. Write everything in English; set name_en when a name is in another script. When every slot has a restaurant, reply with one short line and stop.`;

const MEALS_TOOLS: Anthropic.Beta.BetaToolUnion[] = [
    ...SEARCH_TOOLS,
    { type: "web_search_20260209", name: "web_search", max_uses: MEAL_SEARCHES },
    {
        name: "choose_meals",
        description: "Pick a restaurant for meal slots by slot name such as '2027-01-15 lunch'. Each pick must be near its slot and open then; rejected picks come back with the reason.",
        input_schema: {
            type: "object",
            properties: {
                choices: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: {
                            slot: { type: "string" },
                            place_id: { type: "string" },
                            cost_per_person: { type: "number" },
                            name_en: { type: "string" },
                            note: { type: "string", description: "why it is worth it, e.g. what reviews praise" },
                        },
                        required: ["slot", "place_id", "cost_per_person"],
                    },
                },
            },
            required: ["choices"],
        },
        eager_input_streaming: true,
    },
];

export const ChooseRestaurantsInput = z.object({ wishes: z.string().optional() });

// the meal-slot part of a schedule report
export function mealSection(report: string) {
    const at = report.indexOf("meal slots, choose with choose_meals:");
    return at < 0 ? report : report.slice(at);
}

// runs the helper on the session's latest schedule and returns the report the planner reads next
export async function chooseRestaurants(
    client: Anthropic,
    session: PlanSession,
    input: unknown,
    model: string,
    usage: UsageTotals,
    log: (m: string) => void,
    signal?: AbortSignal,
): Promise<ToolOut> {
    const blocked = session.mealsBlocked();
    if (blocked) return { text: blocked.replace(/choose_meals/g, "choose_restaurants"), error: true };
    const { wishes } = ChooseRestaurantsInput.parse(input);
    const i = session.intake;
    const brief = [
        `Trip: ${i.destination}, ${i.adults} adults${i.kids ? `, ${i.kids} kids` : ""}, prices in ${i.currency}. Interests: ${i.interests || "none given"}.`,
        wishes ? `Food wishes: ${wishes}` : "",
        mealSection(session.report),
    ]
        .filter(Boolean)
        .join("\n\n");
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: brief }];
    log(`restaurants: handing the meal slots to ${model}`);
    let last: ToolOut | undefined;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
        const message = await callModel(client, MEALS_SYSTEM, MEALS_TOOLS, messages, signal, model);
        usage.add(message.usage);
        if (message.stop_reason === "refusal") break;
        messages.push({ role: "assistant", content: message.content });
        for (const b of message.content) if (b.type === "server_tool_use" && b.name === "web_search") log(`web search "${(b.input as { query?: string }).query ?? ""}"`);
        if (message.stop_reason === "pause_turn") continue;
        const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
        if (calls.length === 0 || message.stop_reason !== "tool_use") break;
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const call of calls) {
            let out: ToolOut;
            try {
                const searched = await runSearch(call, session.registry, log);
                if (searched) out = searched;
                else if (call.name === "choose_meals") out = last = await session.chooseMeals(call.input);
                else out = { text: `unknown tool ${call.name}`, error: true };
            } catch (e) {
                if (signal?.aborted) throw e;
                out = { text: e instanceof z.ZodError ? `invalid input: ${e.message}` : e instanceof Error ? e.message : String(e), error: true };
            }
            results.push({ type: "tool_result", tool_use_id: call.id, content: out.text, is_error: out.error });
        }
        messages.push({ role: "user", content: results });
    }
    // slots the helper left open are filled by the app with a nearby restaurant when the trip is finalized
    const open = session.scheduled?.slots.filter((s) => !s.chosen).length ?? 0;
    const head = last ? `restaurants chosen${open ? `; ${open} slots still open, the app fills them with a nearby restaurant at finalize_trip` : ""}.` : "the helper chose no restaurants; the app fills the meal slots with nearby restaurants at finalize_trip.";
    return { text: `${head}\n\n${last && !last.error ? last.text : session.report}`, error: false };
}
