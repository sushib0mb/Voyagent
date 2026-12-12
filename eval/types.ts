import type { Draft, Intake, IssueCode, Registry } from "../lib/types";

export type Arm = "baseline" | "voyagent";
export const ARMS: Arm[] = ["baseline", "voyagent"];

export interface TripRequest {
    id: string;
    intake: Intake;
}

export interface Usage {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    searches: number;
    turns: number;
}

// an itinerary as the plain chatbot writes it: names and times, no ids
export interface ChatStop {
    name: string;
    area: string;
    start_time: string;
    duration_min: number;
    cost_per_person: number;
    meal: "none" | "lunch" | "dinner";
}

export interface ChatItinerary {
    hotel_name: string;
    local_costs: Draft["local_costs"];
    days: { date: string; stops: ChatStop[] }[];
    summary: string;
}

// what the paid step produced, saved before anything else happens so a crash never costs a second model run
export interface Generation {
    requestId: string;
    arm: Arm;
    model: string;
    effort: string;
    at: string;
    seconds: number;
    usage: Usage;
    // spent on earlier failed attempts that were retried
    priorCostUsd: number;
    error?: string;
    itinerary?: ChatItinerary;
    plan?: { draft: Draft; registry: Registry };
    log?: string[];
}

export interface Score {
    places: number;
    // places named in the plan that the map data does not have: invented, misnamed or unmapped
    notFound: number;
    notFoundNames: string[];
    errors: number;
    // errors other than missed_start, which judges the plan's own clock times
    errorsIgnoringTimes: number;
    errorsByCode: Partial<Record<IssueCode, number>>;
    warningsByCode: Partial<Record<IssueCode, number>>;
    total: number;
    budget: number;
    // percent over budget, 0 when within it
    overrunPct: number;
    stopsPerDay: number;
}
