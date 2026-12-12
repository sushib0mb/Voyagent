import fs from "fs";
import path from "path";
import { prepareRegistry } from "../lib/agent";
import { geocode } from "../lib/geo";
import type { Intake, Place, Shortlist, ShortlistItem } from "../lib/types";
import { standIn } from "./standIn";

// the dev sample of a city visited twice (lib/cities.ts, sameCity): Rome, a train to Florence, and back to Rome.
// the two Rome stays share Rome's sights by nights; only the first stay has a hotel, so the Plan tab's "Choose your
// base" card offers Florence and the second Rome stay. found with the free map search and built with the planner's
// flow and real transit, no claude call:
// npx tsx bench/repeatCitySample.ts  (writes lib/samples/rome-florence.json)

const intake: Intake = {
    destination: "Rome",
    startDate: "2027-04-12",
    nights: 7,
    arrivalAirport: "FCO",
    arrivalTime: "10:30",
    departureAirport: "FCO",
    departureTime: "18:00",
    hotel: "Hotel Artemide, Rome",
    hotelHelp: true,
    adults: 2,
    kids: 0,
    budget: 4500,
    currency: "EUR",
    lodgingNight: 190,
    flightsCost: 900,
    getAround: "mix",
    maxWalkMin: 20,
    carDailyRate: 50,
    pace: "normal",
    interests: "ancient Rome, Renaissance art, piazzas and food",
    moreCities: [
        { destination: "Florence", nights: 2, hotel: "", lodgingNight: 170, travel: "train", leaveFrom: "Roma Termini", leaveTime: "09:50", arriveAt: "Firenze Santa Maria Novella", arriveTime: "11:26", travelCost: 70 },
        { destination: "Rome", nights: 2, hotel: "", lodgingNight: 190, travel: "train", leaveFrom: "Firenze Santa Maria Novella", leaveTime: "10:10", arriveAt: "Roma Termini", arriveTime: "11:46", travelCost: 70 },
    ],
};

// [name to search, city to search near (0 Rome, 1 Florence), minutes, price per person, must]. Rome's sights are not
// told which Rome stay they go to: the scheduler shares them out
const SIGHTS: [string, number, number, number, boolean][] = [
    ["Colosseum", 0, 120, 18, true],
    ["Roman Forum", 0, 90, 0, true],
    ["Vatican Museums", 0, 180, 20, true],
    ["St. Peter's Basilica", 0, 75, 0, true],
    ["Pantheon Rome", 0, 45, 5, true],
    ["Trevi Fountain", 0, 20, 0, true],
    ["Galleria Borghese", 0, 120, 15, false],
    ["Piazza Navona", 0, 30, 0, false],
    ["Spanish Steps", 0, 20, 0, false],
    ["Castel Sant'Angelo", 0, 75, 16, false],
    ["Trastevere", 0, 90, 0, false],
    ["Uffizi Gallery", 1, 150, 25, true],
    ["Florence Cathedral", 1, 60, 0, true],
    ["Ponte Vecchio", 1, 30, 0, true],
    ["Galleria dell'Accademia Florence", 1, 75, 16, true],
    ["Piazzale Michelangelo", 1, 45, 0, false],
    ["Palazzo Pitti", 1, 90, 16, false],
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
        items.push({ place_id: hit.id, priority: must ? "must" : "nice", duration_min: minutes, cost_per_person: price, name_en: q.replace(/ (Rome|Florence)$/, "") });
    }
    const list: Shortlist = {
        hotel_place_id: hotel.id,
        local_costs: { transit_fare: 1.5, taxi_base: 4, taxi_per_km: 1.5, fuel_per_km: 0.15, parking_per_stop: 20, lodging_night: 180 },
        items,
        summary: "Ancient and Vatican Rome, two days of Renaissance Florence by fast train, then back to Rome for its piazzas.",
    };
    const built = await standIn(intake, list, registry, { mealCost: { lunch: 20, dinner: 40 }, local: /italian|pizza|regional|tuscan|roman/ });
    const draft = { ...built.draft, summary: list.summary };
    const cityIds = Object.keys(registry).filter((id) => /^(CITY|HOTEL|LEAVE|REACH)\d+$/.test(id));
    const used = new Set(["ARR", "DEP", ...cityIds, draft.hotel_place_id, ...draft.days.flatMap((d) => d.stops.map((s) => s.place_id)), ...built.state.list.items.map((i) => i.place_id), ...built.state.meals.map((m) => m.place_id)]);
    const reg = Object.fromEntries(Object.entries(registry).filter(([id]) => used.has(id)));
    const sample = { name: "rome-florence", intake, draft, registry: reg, state: built.state };
    fs.writeFileSync(path.join(process.cwd(), "lib", "samples", "rome-florence.json"), JSON.stringify(sample, null, 4) + "\n");
    const errors = built.evaluation.issues.filter((i) => i.level === "error");
    console.log(`rome-florence: ${errors.length} errors, ${built.state.meals.length} restaurants, ${built.adjustments.join("; ") || "no fixes"}`);
    for (const e of errors) console.log(`  ${e.day ?? ""} ${e.message}`);
    for (const d of built.evaluation.days) console.log(`${d.date}: ${d.stops.map((s) => s.name).join(", ")} | legs ${d.legs.map((l) => l.mode).join(" ")}`);
}

main();
