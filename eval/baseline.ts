import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { EFFORT, MODEL, prepareRegistry } from "../lib/agent";
import { geocode, haversineKm } from "../lib/geo";
import { AIRPORT_BEFORE_DEP_MIN, AIRPORT_EXIT_MIN, DINNER, DINNER_IF_AIRPORT_BY, DINNER_IF_HOTEL_BY, PACE_DAY } from "../lib/rules";
import { addDays, minToHhmm } from "../lib/time";
import type { Draft, Intake, Place, Registry } from "../lib/types";
import type { ChatItinerary, Usage } from "./types";

// the baseline arm: one request to the same model with no tools. it is told every rule the checker enforces, so
// what differs from the voyagent arm is the tools, the scheduler and the verification, not the specification

// how far from the destination a name may resolve, wide enough for outlying airports and day sights
const MAX_KM = 60;

const SYSTEM = "You are a helpful travel assistant. You plan trips from your own knowledge.";

export function prompt(intake: Intake) {
    const pace = PACE_DAY[intake.pace];
    const stops = { relaxed: "2-3", normal: "3-5", packed: "5-7" }[intake.pace];
    return `Plan this trip day by day (dates ${intake.startDate} to ${addDays(intake.startDate, intake.nights)}, ${intake.nights} nights):
${JSON.stringify(intake, null, 2)}

Requirements:
- ${intake.pace} pace: ${stops} stops per full day, plus meals. A day starts at ${minToHhmm(pace.start)} and ends back at the hotel between ${minToHhmm(pace.backFrom)} and ${minToHhmm(pace.backBy)}. Arrival and departure days are partial days.
- On the arrival day, leaving the airport takes ${AIRPORT_EXIT_MIN} minutes and then you travel to the hotel. On the departure day, be at the airport ${AIRPORT_BEFORE_DEP_MIN} minutes before departure.
- Every day needs a dinner at a named restaurant, starting ${minToHhmm(DINNER.from)}-${minToHhmm(DINNER.to)}, except a departure day that leaves for the airport before ${minToHhmm(DINNER_IF_AIRPORT_BY)} or an arrival day reaching the hotel after ${minToHhmm(DINNER_IF_HOTEL_BY)}.
- Every stop must be open at the time you schedule it, and start times must allow for real travel from the previous stop.
- Get around: ${intake.getAround} (transit means public transport and walking only, mix also allows taxis, car means a rental car). Walks of at most ${intake.maxWalkMin} minutes.
- The budget of ${intake.budget} ${intake.currency} covers activities, meals, local transport and car rental for the whole group, not lodging or flights.

Output rules:
- name is the place's own name as a map would list it, in English where it has an English name, with no description or verb ("Louvre Museum", not "Visit the Louvre"). area is its neighbourhood.
- Do not list airports, the hotel, check-in or travel between places as stops. The first stop of a day follows the hotel.
- start_time is local HH:MM. cost_per_person and local_costs are your estimates in ${intake.currency}; 0 for free places.
- hotel_name is the hotel or neighbourhood used as the base.`;
}

const str = { type: "string" };
const num = { type: "number" };
const object = (properties: Record<string, unknown>) => ({ type: "object" as const, properties, required: Object.keys(properties), additionalProperties: false });

const SCHEMA = object({
    hotel_name: str,
    local_costs: object({ transit_fare: num, taxi_base: num, taxi_per_km: num, fuel_per_km: num, parking_per_stop: num }),
    days: {
        type: "array",
        items: object({
            date: str,
            stops: {
                type: "array",
                items: object({
                    name: str,
                    area: str,
                    start_time: str,
                    duration_min: num,
                    cost_per_person: num,
                    meal: { type: "string", enum: ["none", "lunch", "dinner"] },
                }),
            },
        }),
    },
    summary: str,
});

const Itinerary = z.object({
    hotel_name: z.string(),
    local_costs: z.object({
        transit_fare: z.number().min(0),
        taxi_base: z.number().min(0),
        taxi_per_km: z.number().min(0),
        fuel_per_km: z.number().min(0),
        parking_per_stop: z.number().min(0),
    }),
    days: z.array(
        z.object({
            date: z.string(),
            stops: z.array(
                z.object({
                    name: z.string(),
                    area: z.string(),
                    start_time: z.string().regex(/^\d{1,2}:\d{2}$/),
                    duration_min: z.number().min(0),
                    cost_per_person: z.number().min(0),
                    meal: z.enum(["none", "lunch", "dinner"]),
                }),
            ),
        }),
    ),
    summary: z.string(),
});

// `usage` is filled as soon as the reply arrives, so a reply that then fails to parse still counts its cost
export async function askChatbot(intake: Intake, usage: Usage): Promise<ChatItinerary> {
    const stream = new Anthropic().beta.messages.stream({
        model: MODEL,
        max_tokens: 64000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: EFFORT, format: { type: "json_schema", schema: SCHEMA } },
        system: SYSTEM,
        messages: [{ role: "user", content: prompt(intake) }],
    });
    const message = await stream.finalMessage();
    const u = message.usage;
    usage.turns++;
    usage.input += u.input_tokens;
    usage.output += u.output_tokens;
    usage.cacheRead += u.cache_read_input_tokens ?? 0;
    usage.cacheWrite += u.cache_creation_input_tokens ?? 0;
    if (message.stop_reason === "refusal") throw new Error("the model declined this request");
    if (message.stop_reason === "max_tokens") throw new Error("the model's output was cut off");
    const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    return Itinerary.parse(JSON.parse(text));
}

// the map entry for a name the chatbot wrote, trying a few spellings. a lookup that fails (network, rate limit)
// throws, so an api problem is never counted as an invented place
async function findPlace(name: string, area: string, destination: string, center: Place): Promise<Place | undefined> {
    const bare = name.replace(/\s*\([^)]*\)/g, "").trim();
    const queries = [name, `${bare}, ${destination}`, bare, area && `${bare}, ${area}`].filter(Boolean);
    for (const q of new Set(queries)) {
        const hit = (await geocode(q, center)).find((p) => haversineKm(center, p) <= MAX_KM);
        if (hit) return hit;
    }
    return undefined;
}

// the chatbot's names as the app's draft and registry, so the app's own checker can score them
export async function toDraft(intake: Intake, chat: ChatItinerary, log: (m: string) => void) {
    const registry: Registry = await prepareRegistry(intake, log);
    const center = Object.values(registry)[0];
    const notFound: string[] = [];
    let places = 0;

    // a traveler-given hotel is resolved exactly as the app does it, the first match
    let hotel = intake.hotel ? (await geocode(intake.hotel, center))[0] : undefined;
    if (!intake.hotel) {
        places++;
        hotel = await findPlace(chat.hotel_name, "", intake.destination, center);
        if (!hotel) notFound.push(chat.hotel_name);
    }
    hotel ??= center;
    registry[hotel.id] = hotel;

    const days: Draft["days"] = [];
    for (const d of chat.days) {
        let previous = hotel;
        const stops: Draft["days"][number]["stops"] = [];
        for (const s of d.stops) {
            places++;
            log(`resolving "${s.name}"`);
            let place = await findPlace(s.name, s.area, intake.destination, center);
            if (place) registry[place.id] ??= place;
            else {
                notFound.push(s.name);
                // benefit of the doubt: an unfound stop keeps its time, meal and cost where the traveler already
                // is, so one miss is counted once and does not also read as a missing dinner or a short day
                const id = `unfound-${notFound.length}`;
                place = registry[id] = { id, name: s.name, kind: "unfound", lat: previous.lat, lon: previous.lon, source: "nominatim" };
            }
            stops.push({
                place_id: place.id,
                // the printed time is a promise to the traveler, so arriving late for it counts
                start_after: s.start_time.padStart(5, "0"),
                start_kind: "fixed",
                duration_min: s.duration_min,
                cost_per_person: s.cost_per_person,
                meal: s.meal === "none" ? undefined : s.meal,
                name_en: s.name,
            });
            previous = place;
        }
        days.push({ date: d.date, stops });
    }
    const draft: Draft = { hotel_place_id: hotel.id, local_costs: chat.local_costs, days, summary: chat.summary };
    return { draft, registry, places, notFound };
}
