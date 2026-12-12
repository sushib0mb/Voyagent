"use client";

import type { SaveStatus } from "@/components/useSavedTrips";
import { KEY_HEADER } from "@/lib/apiKey";
import { savedKey } from "@/lib/browserKey";
import { authedFetch } from "@/lib/supabase/browser";
import type { HotelOptions } from "@/lib/hotels";
import type { Draft, Evaluation, Intake, Registry, StreamEvent, TripState } from "@/lib/types";

// the browser side of planning, shared by the pages: calling /api/plan and /api/check, and the plan shape they pass around

export const DEFAULT_INTAKE: Intake = {
    destination: "Tokyo",
    startDate: "2026-12-02",
    nights: 3,
    // no flights by default: they are optional, and the form says so
    arrivalAirport: "",
    arrivalTime: "",
    departureAirport: "",
    departureTime: "",
    hotel: "Shinjuku Station",
    // asked only when the hotel is left empty
    hotelHelp: true,
    adults: 2,
    kids: 0,
    budget: 1500,
    currency: "USD",
    // not known yet: the planner estimates a night; flights count once recorded
    lodgingNight: null,
    flightsCost: null,
    getAround: "mix",
    maxWalkMin: 15,
    carDailyRate: 60,
    pace: "normal",
    interests: "temples, museums, ramen",
    // one city unless the traveler adds more
    moreCities: [],
};

// a plan and the trip request it was made for. the draft carries the state it was built from, when it has one
export interface Plan {
    intake: Intake;
    draft: Draft;
    evaluation: Evaluation;
    registry: Registry;
}

// what /api/plan takes
export interface PlanRequest {
    intake: Intake;
    prior?: Omit<Plan, "intake"> & { instruction: string };
}

// a failed request's own message, e.g. the rate limit, instead of a json parse error
export async function readJson<T>(res: Response): Promise<T> {
    const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    // the status comes along, so a page can tell a missing trip (404) from a failure
    if (!res.ok || !body) throw Object.assign(new Error(body?.error ?? `the server answered ${res.status}`), { status: res.status });
    return body;
}

// a log line for a failure, "stopped" when the user aborted
export function failureText(e: unknown): string {
    if (e instanceof DOMException && e.name === "AbortError") return "stopped";
    return "error: " + (e instanceof Error ? e.message : String(e));
}

// reads the agent's newline-delimited json event stream
export async function streamPlan(body: PlanRequest, signal: AbortSignal, onLog: (line: string) => void, onPlan: (plan: Plan) => void) {
    // the user's own api key, when they saved one; never sent over an unencrypted connection (localhost counts
    // as secure)
    const key = window.isSecureContext ? savedKey() : null;
    const res = await authedFetch("/api/plan", { method: "POST", body: JSON.stringify(body), headers: key ? { [KEY_HEADER]: key } : undefined, signal });
    if (!res.ok || !res.body) {
        await readJson(res);
        return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
            if (!line.trim()) continue;
            const e = JSON.parse(line) as StreamEvent;
            if (e.type === "log") onLog(e.msg);
            else if (e.type === "error") onLog("error: " + e.msg);
            else onPlan({ intake: body.intake, draft: e.draft, evaluation: e.evaluation, registry: e.registry });
        }
    }
}

// re-routes and re-checks a plan without calling the model
export async function checkPlan(intake: Intake, draft: Draft, registry: Registry): Promise<Plan> {
    const res = await authedFetch("/api/check", { method: "POST", body: JSON.stringify({ intake, draft, registry }) });
    const { evaluation } = await readJson<{ evaluation: Evaluation }>(res);
    return { intake, draft, evaluation, registry };
}

// rebuilds the days from an edited trip state without calling the model: places keep their days where they can,
// open meals get a nearby restaurant, then the real transit check
// airports: the flights changed, so the server finds the airports again before rebuilding
// fillSights: a sight was removed, so free time with no spare sights left gets nearby ones from the map
export async function revisePlan(plan: Plan, state: TripState, { airports = false, fillSights = false }: { airports?: boolean; fillSights?: boolean } = {}): Promise<Plan & { adjustments: string[] }> {
    const res = await authedFetch("/api/revise", { method: "POST", body: JSON.stringify({ intake: plan.intake, state, registry: plan.registry, previous: plan.draft, airports, fillSights }) });
    const d = await readJson<{ draft: Draft; evaluation: Evaluation; registry: Registry; adjustments: string[] }>(res);
    return { intake: plan.intake, draft: d.draft, evaluation: d.evaluation, registry: d.registry, adjustments: d.adjustments };
}

// three places to stay near the plan's sights, scored by average transit time to them (no model, free)
// city: on a trip of several cities, which one (0 the first)
export async function findHotels(plan: Plan, city: number, signal?: AbortSignal): Promise<HotelOptions> {
    const res = await authedFetch("/api/hotels", { method: "POST", body: JSON.stringify({ intake: plan.intake, draft: plan.draft, registry: plan.registry, city }), signal });
    return readJson<HotelOptions>(res);
}

export function statusText(s: SaveStatus) {
    switch (s.kind) {
        case "off":
            return "saving is off: Supabase is not configured on this server";
        case "idle":
            return "plans are saved automatically";
        case "saving":
            return "saving...";
        case "saved":
            return `saved ${s.at}`;
        case "conflict":
        case "error":
            return s.message;
    }
}
