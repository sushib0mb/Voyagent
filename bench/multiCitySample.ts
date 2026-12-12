import fs from "fs";
import path from "path";
import { prepareRegistry } from "../lib/agent";
import { geocode } from "../lib/geo";
import type { Intake, Place, Shortlist, ShortlistItem } from "../lib/types";
import { standIn } from "./standIn";

// the dev sample of a trip of several cities (lib/cities.ts): Las Vegas, then a flight to San Francisco. found with
// the free map search and built with the planner's flow and real transit, no claude call:
// npx tsx bench/multiCitySample.ts  (writes lib/samples/vegas-sf.json)

const intake: Intake = {
    destination: "Las Vegas",
    startDate: "2027-03-07",
    nights: 4,
    arrivalAirport: "LAS",
    arrivalTime: "12:00",
    departureAirport: "SFO",
    departureTime: "17:00",
    hotel: "Flamingo Las Vegas",
    hotelHelp: false,
    adults: 2,
    kids: 0,
    budget: 3000,
    currency: "USD",
    lodgingNight: 180,
    flightsCost: 600,
    getAround: "mix",
    maxWalkMin: 20,
    carDailyRate: 60,
    pace: "normal",
    interests: "casinos, the Strip at night, and the city's classic sights",
    moreCities: [
        {
            destination: "San Francisco",
            nights: 2,
            hotel: "Union Square, San Francisco",
            lodgingNight: 260,
            travel: "flight",
            leaveFrom: "LAS",
            leaveTime: "13:00",
            arriveAt: "SFO",
            arriveTime: "14:35",
            travelCost: 180,
        },
    ],
};

// [name to search, city (0 Las Vegas, 1 San Francisco), minutes, price per person, must]
const SIGHTS: [string, number, number, number, boolean][] = [
    ["Bellagio Las Vegas", 0, 75, 0, true],
    ["Fremont Street Experience", 0, 120, 0, true],
    ["The Venetian Las Vegas", 0, 90, 0, true],
    ["Caesars Palace", 0, 75, 0, true],
    ["High Roller Las Vegas", 0, 45, 35, false],
    ["Welcome to Fabulous Las Vegas sign", 0, 30, 0, false],
    ["The Neon Museum", 0, 60, 25, false],
    ["The LINQ Promenade", 0, 60, 0, false],
    ["Golden Gate Bridge", 1, 75, 0, true],
    ["Fisherman's Wharf San Francisco", 1, 90, 0, true],
    ["Chinatown San Francisco", 1, 75, 0, true],
    ["Lombard Street San Francisco", 1, 30, 0, false],
    ["Palace of Fine Arts", 1, 45, 0, false],
    ["Ferry Building San Francisco", 1, 60, 0, false],
    ["Golden Gate Park", 1, 90, 0, false],
    ["Coit Tower", 1, 45, 10, false],
];

// the free map search answers 503 when asked too often: wait and try again
async function find(q: string, near: Place): Promise<Place[]> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await geocode(q, near);
        } catch (e) {
            if (attempt >= 4) throw e;
            await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
        }
    }
}

async function main() {
    const registry = await prepareRegistry(intake, console.log);
    const first = Object.values(registry)[0];
    const hotel = (await find(intake.hotel, first))[0];
    if (!hotel) throw new Error("no hotel found");
    registry[hotel.id] = hotel;
    const items: ShortlistItem[] = [];
    for (const [q, city, minutes, price, must] of SIGHTS) {
        const near: Place = city ? registry.CITY1 : first;
        const hit = (await find(q, near))[0];
        if (!hit) {
            console.log(`not found: ${q}`);
            continue;
        }
        registry[hit.id] = hit;
        items.push({ place_id: hit.id, priority: must ? "must" : "nice", duration_min: minutes, cost_per_person: price, name_en: q.replace(/ (Las Vegas|San Francisco)$/, "") });
    }
    const list: Shortlist = {
        hotel_place_id: hotel.id,
        local_costs: { transit_fare: 2.5, taxi_base: 4, taxi_per_km: 2, fuel_per_km: 0.12, parking_per_stop: 15, lodging_night: 220 },
        items,
        summary: "Two days on the Strip and downtown Las Vegas, then a short flight to San Francisco for the bay and its classic sights.",
    };
    const built = await standIn(intake, list, registry, { mealCost: { lunch: 20, dinner: 40 }, local: /american|seafood|mexican|italian|steak/ });
    const draft = { ...built.draft, summary: list.summary };
    const cityIds = Object.keys(registry).filter((id) => /^(CITY|HOTEL|LEAVE|REACH)\d+$/.test(id));
    const used = new Set(["ARR", "DEP", ...cityIds, draft.hotel_place_id, ...draft.days.flatMap((d) => d.stops.map((s) => s.place_id)), ...built.state.list.items.map((i) => i.place_id), ...built.state.meals.map((m) => m.place_id)]);
    const reg = Object.fromEntries(Object.entries(registry).filter(([id]) => used.has(id)));
    const sample = { name: "vegas-sf", intake, draft, registry: reg, state: built.state };
    fs.writeFileSync(path.join(process.cwd(), "lib", "samples", "vegas-sf.json"), JSON.stringify(sample, null, 4) + "\n");
    const errors = built.evaluation.issues.filter((i) => i.level === "error");
    console.log(`vegas-sf: ${errors.length} errors, ${built.state.meals.length} restaurants, ${built.adjustments.join("; ") || "no fixes"}`);
    for (const e of errors) console.log(`  ${e.day ?? ""} ${e.message}`);
    for (const d of built.evaluation.days) console.log(`${d.date}: ${d.stops.map((s) => s.name).join(", ")} | legs ${d.legs.map((l) => l.mode).join(" ")}`);
}

main();
