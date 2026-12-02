import { z } from "zod";
import type { CityStop, Intake } from "./types";

// the questions a trip starts from, in one place: the website's form (components/TripForm.tsx) takes its labels,
// hints and choices from here, and the MCP server asks an outside agent's user the same questions, by
// elicitation or through start_trip (lib/mcp/server.ts). the table is keyed by every field of Intake, so a field
// added to the request without a question here does not compile. pure, safe in the browser

export type QuestionKind = "text" | "date" | "time" | "count" | "number" | "currency" | "choice" | "yesno" | "cities";

export interface Choice {
    value: string;
    label: string;
    hint?: string;
}

export interface Question<K extends keyof Intake = keyof Intake> {
    key: K;
    // the name an agent uses (start_trip's arguments, the elicitation form)
    field: string;
    // the form's short label
    label: string;
    // the question as said to the traveler
    ask: string;
    hint?: string;
    kind: QuestionKind;
    choices?: Choice[];
    min?: number;
    max?: number;
    // what to suggest; also what the form starts with
    suggest?: Intake[K];
    // a blank answer is a real answer ("no flight", "no hotel yet"), not a missing one
    blank?: string;
    // asked only when this holds for the answers so far, which depends on the answer to `after`
    when?: (a: Partial<Intake>) => boolean;
    after?: keyof Intake;
    // what the field is when the question is not asked
    otherwise?: Intake[K];
}

type Table = { [K in keyof Required<Intake>]: Omit<Question<K>, "key"> };

const flying = (a: Partial<Intake>, airport: "arrivalAirport" | "departureAirport") => !!a[airport]?.trim();

export const PACE_CHOICES: Choice[] = [
    { value: "relaxed", label: "relaxed", hint: "2-4 sights a day, late starts" },
    { value: "normal", label: "normal", hint: "4-6 sights a day" },
    { value: "packed", label: "packed", hint: "6-8 sights a day, early starts" },
];

export const GET_AROUND_CHOICES: Choice[] = [
    { value: "mix", label: "transit + taxi", hint: "public transit, a taxi when it saves a lot of time" },
    { value: "transit", label: "transit only", hint: "never a taxi; long gaps are walked" },
    { value: "car", label: "rental car", hint: "drives between stops, parking included" },
];

export const HOTEL_HELP_CHOICES: Choice[] = [
    { value: "yes", label: "yes, show me options" },
    { value: "no", label: "no thanks" },
];

const TABLE: Table = {
    destination: { field: "destination", label: "where to", ask: "Where are you going?", hint: "a city, e.g. Lisbon", kind: "text", max: 200 },
    startDate: { field: "start_date", label: "first day", ask: "What is the first day of the trip?", hint: "YYYY-MM-DD", kind: "date" },
    nights: { field: "nights", label: "nights", ask: "How many nights, for the whole trip?", kind: "count", min: 0, max: 14, suggest: 3 },
    moreCities: {
        field: "more_cities",
        label: "more cities",
        ask: "Is it one city, or several? For each city after the first: its name, nights there, hotel, and how you get there from the city before (flight, train, bus or drive) with the airport or station and the local times you leave and arrive.",
        hint: "the first city is `destination` and takes the nights the later cities leave; the trip's own flights land in the first city and leave from the last",
        kind: "cities",
        blank: "one city only",
    },
    arrivalAirport: {
        field: "arrival_airport",
        label: "arrive at",
        ask: "Are you flying in? Which airport do you land at?",
        hint: "airport name or code; blank if not flying in",
        kind: "text",
        max: 200,
        blank: "not flying in",
    },
    arrivalTime: {
        field: "arrival_time",
        label: "landing",
        ask: "What time do you land (local time)?",
        hint: "HH:MM",
        kind: "time",
        suggest: "12:00",
        when: (a) => flying(a, "arrivalAirport"),
        after: "arrivalAirport",
        otherwise: "",
    },
    departureAirport: {
        field: "departure_airport",
        label: "leave from",
        ask: "Are you flying out? Which airport do you leave from?",
        hint: "airport name or code; blank if not flying out",
        kind: "text",
        max: 200,
        blank: "not flying out",
    },
    departureTime: {
        field: "departure_time",
        label: "takeoff",
        ask: "What time does the flight leave (local time)?",
        hint: "HH:MM",
        kind: "time",
        suggest: "18:00",
        when: (a) => flying(a, "departureAirport"),
        after: "departureAirport",
        otherwise: "",
    },
    hotel: {
        field: "hotel",
        label: "staying near",
        ask: "Where are you staying? A hotel, station or area.",
        hint: "a hotel, station or area; leave empty to let the planner choose",
        kind: "text",
        max: 300,
        blank: "no hotel yet",
    },
    hotelHelp: {
        field: "hotel_help",
        label: "want help choosing where to stay?",
        ask: "Want help choosing where to stay? Voyagent suggests three hotels near your sights, timed by transit.",
        hint: "yes: the plan suggests three hotels near your sights, timed by transit",
        kind: "yesno",
        choices: HOTEL_HELP_CHOICES,
        suggest: true,
        when: (a) => a.hotel !== undefined && !a.hotel.trim(),
        after: "hotel",
    },
    adults: { field: "adults", label: "adults", ask: "How many adults?", kind: "count", min: 1, max: 12, suggest: 2 },
    kids: { field: "kids", label: "kids", ask: "How many kids?", kind: "count", min: 0, max: 12, suggest: 0 },
    budget: {
        field: "budget",
        label: "for the whole trip",
        ask: "What is the budget for the whole trip, for everyone?",
        hint: "everything: flights, the stay, food, sights, getting around and shopping",
        kind: "number",
        min: 0,
    },
    currency: { field: "currency", label: "currency", ask: "In which currency?", hint: "3 letters, e.g. USD", kind: "currency", suggest: "USD" },
    lodgingNight: {
        field: "lodging_per_night",
        label: "the stay, per night",
        ask: "What does the stay cost per night, for everyone?",
        hint: "in the trip's currency; leave empty if you do not know yet and Voyagent estimates a typical hotel night",
        kind: "number",
        min: 0,
        blank: "not known yet: Voyagent estimates a typical hotel night",
    },
    flightsCost: {
        field: "flights_cost",
        label: "flights, there and back",
        ask: "What do the flights cost, there and back, for everyone?",
        hint: "in the trip's currency; leave empty if not booked yet and record them on Money once you have",
        kind: "number",
        min: 0,
        blank: "not booked yet: counted once recorded on Money",
        when: (a) => flying(a, "arrivalAirport") || flying(a, "departureAirport"),
        after: "departureAirport",
        otherwise: null,
    },
    getAround: { field: "get_around", label: "getting around", ask: "How do you want to get around?", kind: "choice", choices: GET_AROUND_CHOICES, suggest: "mix" },
    maxWalkMin: { field: "max_walk_min", label: "longest walk", ask: "What is the longest walk between stops, in minutes?", hint: "minutes between stops", kind: "count", min: 5, max: 60, suggest: 15 },
    carDailyRate: {
        field: "car_daily_rate",
        label: "car per day",
        ask: "What does the rental car cost per day?",
        hint: "in the trip's currency",
        kind: "number",
        min: 0,
        suggest: 60,
        when: (a) => a.getAround === "car",
        after: "getAround",
        otherwise: 0,
    },
    pace: { field: "pace", label: "pace", ask: "What pace do you like?", kind: "choice", choices: PACE_CHOICES, suggest: "normal" },
    interests: {
        field: "interests",
        label: "interests and must-sees",
        ask: "What are you interested in, and anything you must see?",
        hint: "the planner mixes these with the city's best-known sights",
        kind: "text",
        max: 2000,
        blank: "no particular interests",
    },
};

// in the order they are asked
const ORDER: (keyof Intake)[] = [
    "destination",
    "startDate",
    "nights",
    "moreCities",
    "arrivalAirport",
    "arrivalTime",
    "departureAirport",
    "departureTime",
    "hotel",
    "hotelHelp",
    "adults",
    "kids",
    "budget",
    "currency",
    "lodgingNight",
    "flightsCost",
    "getAround",
    "maxWalkMin",
    "carDailyRate",
    "pace",
    "interests",
];

export const QUESTIONS: Question[] = ORDER.map((key) => ({ key, ...TABLE[key] }) as Question);

export const question = <K extends keyof Intake>(key: K) => ({ key, ...TABLE[key] }) as Question<K>;

// ---- answers ------------------------------------------------------------------------------------------------

const asked = (q: Question, a: Partial<Intake>) => !q.when || q.when(a);

// the questions still to ask, given the answers so far
// the cities are never missing: left out, the trip is the one destination it names
export function missingQuestions(answers: Partial<Intake>): Question[] {
    return QUESTIONS.filter((q) => q.kind !== "cities" && asked(q, answers) && answers[q.key] === undefined);
}

// a complete request once nothing is missing
export function toIntake(answers: Partial<Intake>): Intake | null {
    if (missingQuestions(answers).length) return null;
    const out: Record<string, unknown> = {};
    for (const q of QUESTIONS) {
        if (q.kind === "cities") out[q.key] = answers[q.key] ?? [];
        else if (asked(q, answers)) out[q.key] = answers[q.key];
        else if (q.otherwise !== undefined) out[q.key] = q.otherwise;
    }
    const intake = out as unknown as Intake;
    intake.currency = intake.currency.toUpperCase();
    return intake;
}

// one answer's check, as zod, for start_trip's input schema. every field is optional there: what is missing comes
// back as questions instead of an error
function schemaOf(q: Question): z.ZodType {
    switch (q.kind) {
        case "text":
            return z.string().max(q.max ?? 500);
        case "date":
            return z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
        case "time":
            return z.string().regex(/^\d{2}:\d{2}$/, "HH:MM");
        case "count":
            return z.number().int().min(q.min ?? 0).max(q.max ?? 1000);
        case "number":
            // a number that may be unknown (the stay's price, the flights) takes null for "not known yet"
            return q.blank ? z.number().min(q.min ?? 0).nullable() : z.number().min(q.min ?? 0);
        case "currency":
            return z.string().regex(/^[A-Za-z]{3}$/, "a 3-letter currency code");
        case "choice":
            return z.enum(q.choices!.map((c) => c.value) as [string, ...string[]]);
        case "yesno":
            return z.boolean();
        case "cities":
            return z.array(cityShape).max(5);
    }
}

// a later city as an agent sends it. no nulls in here: an unknown price is left out, which some clients handle
// better than a nullable number
const hhmm = z.string().regex(/^\d{2}:\d{2}$/, "HH:MM");
const cityShape = z.object({
    destination: z.string().min(1).max(200).describe("the city"),
    nights: z.number().int().min(0).max(14).describe("nights in this city"),
    hotel: z.string().max(300).describe('a hotel, station or area; "" for the city centre'),
    lodging_per_night: z.number().min(0).optional().describe("what the stay here costs a night, for everyone; leave out when not known"),
    travel: z.enum(["flight", "train", "bus", "drive"]).describe("how the traveler gets here from the city before"),
    leave_from: z.string().max(200).describe('the airport or station the move leaves from; "" to leave from the hotel (a drive)'),
    leave_time: hhmm.describe("local time the move leaves, on the first day in this city"),
    arrive_at: z.string().max(200).describe('the airport or station it reaches; "" to go straight to the hotel'),
    arrive_time: hhmm.describe("local time it arrives, the same day"),
    travel_cost: z.number().min(0).optional().describe("what the move costs, for everyone; leave out when not known"),
});

const toCity = (c: z.infer<typeof cityShape>): CityStop => ({
    destination: c.destination,
    nights: c.nights,
    hotel: c.hotel,
    lodgingNight: c.lodging_per_night ?? null,
    travel: c.travel,
    leaveFrom: c.leave_from,
    leaveTime: c.leave_time,
    arriveAt: c.arrive_at,
    arriveTime: c.arrive_time,
    travelCost: c.travel_cost ?? null,
});

// what a blank answer is sent as: "" for text, null for a number
const blankAs = (q: Question) => (q.kind === "number" ? "null" : q.kind === "cities" ? "[]" : '""');
const describe = (q: Question) => [q.ask, q.hint, q.blank && `${blankAs(q)} means ${q.blank}`].filter(Boolean).join(" ");

// start_trip's arguments: every question by its field name, all optional
export const answerShape = Object.fromEntries(QUESTIONS.map((q) => [q.field, schemaOf(q).optional().describe(describe(q))])) as Record<string, z.ZodOptional<z.ZodType>>;

// the agent's arguments (by field name) as answers (by Intake key); unknown fields are ignored
export function fromFields(args: Record<string, unknown>): Partial<Intake> {
    const out: Record<string, unknown> = {};
    for (const q of QUESTIONS) {
        const v = args[q.field];
        if (v === undefined) continue;
        out[q.key] = q.kind === "cities" && Array.isArray(v) ? v.map((c) => (cityShape.safeParse(c).success ? toCity(c) : c)) : v;
    }
    return out as Partial<Intake>;
}

// what to say about one open question: field, question, choices and suggestion
export function questionLine(q: Question) {
    const choices = q.choices ? ` choices: ${q.choices.map((c) => `${q.kind === "yesno" ? c.value === "yes" : c.value} (${c.label}${c.hint ? `: ${c.hint}` : ""})`).join(", ")}.` : "";
    const suggest = q.suggest !== undefined ? ` suggested: ${JSON.stringify(q.suggest)}.` : "";
    const blank = q.blank ? ` ${q.kind === "number" ? "null" : q.kind === "cities" ? "[] (empty list)" : '"" (empty)'} means ${q.blank}.` : "";
    const hint = q.hint && !q.choices ? ` (${q.hint})` : "";
    return `- ${q.field}: ${q.ask}${hint}${choices}${suggest}${blank}`;
}

// ---- elicitation ------------------------------------------------------------------------------------------

// MCP elicitation forms are flat objects of strings, numbers, booleans and string enums
type Primitive =
    | { type: "string"; title: string; description?: string; format?: "date"; minLength?: number; maxLength?: number; default?: string }
    | { type: "string"; title: string; description?: string; oneOf: { const: string; title: string }[]; default?: string }
    | { type: "number" | "integer"; title: string; description?: string; minimum?: number; maximum?: number; default?: number }
    | { type: "boolean"; title: string; description?: string; default?: boolean };

export interface ElicitSchema {
    type: "object";
    properties: Record<string, Primitive>;
    required: string[];
}

function primitive(q: Question): Primitive {
    const base = { title: q.ask, ...(q.hint ? { description: q.hint } : {}) };
    switch (q.kind) {
        case "text":
        case "time":
        case "currency":
            return { type: "string", ...base, ...(q.max ? { maxLength: q.max } : {}), ...(typeof q.suggest === "string" ? { default: q.suggest } : {}) };
        case "date":
            return { type: "string", ...base, format: "date" };
        case "count":
        case "number":
            return { type: q.kind === "count" ? "integer" : "number", ...base, ...(q.min !== undefined ? { minimum: q.min } : {}), ...(q.max !== undefined ? { maximum: q.max } : {}), ...(typeof q.suggest === "number" ? { default: q.suggest } : {}) };
        case "choice":
            return { type: "string", ...base, oneOf: q.choices!.map((c) => ({ const: c.value, title: c.hint ? `${c.label}: ${c.hint}` : c.label })), ...(typeof q.suggest === "string" ? { default: q.suggest } : {}) };
        case "yesno":
            return { type: "boolean", ...base, ...(typeof q.suggest === "boolean" ? { default: q.suggest } : {}) };
        case "cities":
            throw new Error("a list of cities is not a form field");
    }
}

// a form for the open questions. a blank-able question (no flight, no hotel yet) is not required; the form cannot
// show a question only after another answer, so one that depends on the others (the landing time, the car's
// rate, help choosing a hotel) is asked whenever it may apply, and not required
export function elicitSchema(open: Question[], answers: Partial<Intake>): ElicitSchema {
    const properties: Record<string, Primitive> = {};
    const required: string[] = [];
    for (const q of open) {
        // a list of cities cannot go in a flat form: the agent passes it, and the form leaves it at one city
        if (q.kind === "cities") continue;
        properties[q.field] = primitive(q);
        if (!q.blank && !q.when) required.push(q.field);
    }
    // an answer in this same form can open a question: offer those too, unrequired, so one form usually covers
    // everything
    const asking = new Set(open.map((q) => q.key));
    for (const q of QUESTIONS) if (q.after && asking.has(q.after) && !properties[q.field] && answers[q.key] === undefined) properties[q.field] = primitive(q);
    return { type: "object", properties, required };
}

// a form's answers as Intake answers: a left-out blank-able question counts as blank, numbers stay numbers
export function fromForm(content: Record<string, unknown>, shown: ElicitSchema): Partial<Intake> {
    const answers = fromFields(content);
    for (const q of QUESTIONS) {
        if (answers[q.key] !== undefined) continue;
        // the cities are never in the form: still unanswered after it means one city
        if (q.kind === "cities") (answers as Record<string, unknown>)[q.key] = [];
        else if (shown.properties[q.field] && q.blank) (answers as Record<string, unknown>)[q.key] = q.kind === "number" ? null : "";
    }
    return answers;
}
