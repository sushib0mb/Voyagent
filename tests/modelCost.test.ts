import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";

// what each plan sends to Claude: smaller tool results, the cache breakpoints, and restaurant picks on a second
// model. no request reaches anthropic: the client is a stand-in that returns scripted turns

// no network: straight-line travel estimates, one restaurant at any spot searched, and a real check that finds nothing
vi.mock("@/lib/routing", () => ({ walkMatrix: vi.fn(async () => null), osrmRoute: vi.fn(async () => null), transitRoute: vi.fn(async () => null), transitDurations: vi.fn(async (_one: unknown, many: unknown[]) => many.map(() => null)), nearbyStop: vi.fn(async () => null) }));
vi.mock("@/lib/geo", async (original) => {
    const real = await original<typeof import("@/lib/geo")>();
    let n = 0;
    return { ...real, searchPlaces: vi.fn(async (c: { lat: number; lon: number }) => [{ id: `rest${++n}`, name: `Restaurant ${n}`, kind: "amenity=restaurant", lat: c.lat, lon: c.lon, openingHours: "24/7", source: "overpass" }]) };
});
vi.mock("@/lib/checker", () => ({
    evaluatePlan: vi.fn(async (intake: import("@/lib/types").Intake, draft: import("@/lib/types").Draft) => ({
        days: draft.days.map((d) => ({ date: d.date, legs: [], stops: [] })),
        issues: [],
        totals: { activities: 0, transport: 0, car: 0, total: 0, budget: intake.budget },
        timezone: "America/New_York",
        transitCalls: 0,
    })),
}));

const geo = await import("@/lib/geo");
const { callModel, placeLine, runSearch, SEARCH_LIMIT, UsageTotals } = await import("@/lib/agent");
const { PlanSession } = await import("@/lib/planSession");
const { promptFor, toolsFor } = await import("@/lib/planner");
const { chooseRestaurants, mealSection } = await import("@/lib/mealAgent");
const { intake, registry, shortlist, MFA, GARDNER, CONSTITUTION, OLD_STATE, LIBRARY } = await import("./fixtures");

const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const turn = (content: unknown[], stop_reason: string) => ({ content, stop_reason, usage }) as unknown as Anthropic.Beta.BetaMessage;

// a stand-in client that answers with the scripted turns in order and keeps every request
function fakeClient(turns: Anthropic.Beta.BetaMessage[]) {
    const requests: Record<string, unknown>[] = [];
    const client = {
        beta: {
            messages: {
                stream: vi.fn((body: Record<string, unknown>) => {
                    requests.push(structuredClone(body));
                    const next = turns.shift() ?? turn([{ type: "text", text: "done" }], "end_turn");
                    return { finalMessage: async () => next };
                }),
            },
        },
    } as unknown as Anthropic;
    return { client, requests };
}

const ADDED = [
    { place_id: CONSTITUTION.id, priority: "nice", duration_min: 120, cost_per_person: 0 },
    { place_id: OLD_STATE.id, priority: "nice", duration_min: 90, cost_per_person: 0 },
    { place_id: LIBRARY.id, priority: "nice", duration_min: 120, cost_per_person: 0 },
];

// a new one-day plan whose first shortlist is too short for the day
async function thinPlan() {
    const session = new PlanSession(intake({ nights: 0 }), registry(), { requireFull: true });
    const first = await session.scheduleTrip(
        shortlist({
            items: [
                { place_id: MFA.id, priority: "must", duration_min: 60, cost_per_person: 0 },
                { place_id: GARDNER.id, priority: "must", duration_min: 60, cost_per_person: 0 },
            ],
        }),
    );
    return { session, first };
}

describe("tool results", () => {
    it("lists restaurants only once meals can be chosen, by distance and without coordinates", async () => {
        const { session, first } = await thinPlan();
        expect(first.text).toContain("meal slots: listed once the sights fill the days");
        expect(first.text).not.toContain("nearby and open");
        expect((await session.chooseMeals({ choices: [{ slot: "x", place_id: "y", cost_per_person: 0 }] })).text).toContain("edit_trip");

        // a new plan grows with edit_trip, sending only the added sights
        const grown = await session.editTrip({ add: ADDED });
        expect(grown.error).toBe(false);
        const line = grown.text.split("\n").find((l) => l.includes("| amenity=restaurant"));
        expect(line).toMatch(/ \| \d+ m$/);
        expect(line).not.toMatch(/\d+\.\d{4},-?\d+\.\d{4}/);
        expect(session.mealsBlocked()).toBeNull();
    });

    it("keeps coordinates in search results, where the model judges what is close", () => {
        expect(placeLine(MFA)).toMatch(/\| 42\.\d{4},-71\.\d{4}/);
        expect(placeLine(MFA, false)).not.toMatch(/42\.\d{4}/);
    });

    it("caps search_places at SEARCH_LIMIT results", async () => {
        const many = Array.from({ length: 20 }, (_, i) => ({ ...MFA, id: `p${i}`, name: `Place ${i}` }));
        vi.mocked(geo.searchPlaces).mockResolvedValueOnce(many);
        const places = registry();
        const call = { type: "tool_use", id: "t", name: "search_places", input: { near_place_id: MFA.id, keyword: "museum", radius_m: 1000 } } as Anthropic.Beta.BetaToolUseBlock;
        const out = await runSearch(call, places, () => {});
        expect(out!.text.split("\n")).toHaveLength(SEARCH_LIMIT);
        expect(places.p19).toBeUndefined();
    });
});

describe("the model call", () => {
    it("caches the system prompt on its own and the conversation as it grows", async () => {
        const { client, requests } = fakeClient([]);
        await callModel(client, "system text", [], [{ role: "user", content: "x" }]);
        const body = requests[0];
        expect(body.system).toEqual([{ type: "text", text: "system text", cache_control: { type: "ephemeral" } }]);
        expect(body.cache_control).toEqual({ type: "ephemeral" });
        expect(body.model).toBe("claude-opus-5-5");
        expect(body.fallbacks).toBe("default");
    });

    it("sends no refusal fallback to a model that has none", async () => {
        const { client, requests } = fakeClient([]);
        await callModel(client, "s", [], [{ role: "user", content: "x" }], undefined, "claude-haiku-5-5");
        expect(requests[0].model).toBe("claude-haiku-5-5");
        expect(requests[0].fallbacks).toBeUndefined();
        expect(requests[0].betas).toBeUndefined();
    });

    it("counts web searches in the run's cost", () => {
        const u = new UsageTotals();
        u.add({ ...usage, input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 3 } } as unknown as Anthropic.Beta.BetaUsage);
        expect(u.cost("claude-opus-5-5")).toBeCloseTo(0.03);
        expect(u.cost("unknown-model")).toBeUndefined();
    });
});

describe("restaurants on a second model", () => {
    it("is off unless PLANNER_MEALS_MODEL is set: the planner keeps web search and choose_meals", () => {
        const names = (delegate: boolean) => toolsFor(delegate).map((t) => ("name" in t ? t.name : ""));
        expect(names(false)).toEqual(expect.arrayContaining(["web_search", "choose_meals"]));
        expect(names(false)).not.toContain("choose_restaurants");
        expect(names(true)).toContain("choose_restaurants");
        expect(names(true)).not.toContain("web_search");
        expect(names(true)).not.toContain("choose_meals");
        expect(promptFor(false)).toContain("choose_meals");
        expect(promptFor(true)).not.toContain("choose_meals");
        expect(promptFor(true)).not.toContain("web_search");
        expect(promptFor(true)).toContain("choose_restaurants");
    });

    it("refuses while the trip is too thin, without calling the model", async () => {
        const { session } = await thinPlan();
        const { client, requests } = fakeClient([]);
        const out = await chooseRestaurants(client, session, {}, "claude-haiku-5-5", new UsageTotals(), () => {});
        expect(out.error).toBe(true);
        expect(requests).toHaveLength(0);
    });

    it("hands the helper only the meal slots and checks its picks like the planner's own", async () => {
        const { session } = await thinPlan();
        await session.editTrip({ add: ADDED });
        const slot = session.scheduled!.slots[0];
        const candidate = session.report.match(new RegExp(`^\\[${slot.key}\\][^\\n]*\\n {4}(\\S+) \\|`, "m"))![1];
        const { client, requests } = fakeClient([
            turn([{ type: "tool_use", id: "c1", name: "choose_meals", input: { choices: [{ slot: slot.key, place_id: candidate, cost_per_person: 20, note: "loved for its chowder" }] } }], "tool_use"),
            turn([{ type: "text", text: "All set." }], "end_turn"),
        ]);
        const helper = new UsageTotals();
        const out = await chooseRestaurants(client, session, { wishes: "seafood" }, "claude-haiku-5-5", helper, () => {});

        expect(out.error).toBe(false);
        expect(requests.map((r) => r.model)).toEqual(["claude-haiku-5-5", "claude-haiku-5-5"]);
        const brief = (requests[0].messages as { content: string }[])[0].content;
        expect(brief).toContain("Food wishes: seafood");
        expect(brief).toContain(mealSection(session.report).split("\n")[0]);
        expect(brief).not.toContain("free time still open");
        expect(session.meals.map((m) => m.place_id)).toContain(candidate);
        expect(helper.turns).toBe(2);
    });
});
