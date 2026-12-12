import fs from "fs";
import path from "path";
import { geocode } from "../lib/geo";
import { standIn } from "../bench/standIn";
import type { Intake, Registry, ShortlistItem } from "../lib/types";

// a Paris trip for the demo's "shared with me" row, built like the bench samples: real places from the free map
// search, the scheduler and real transit, no claude. npx tsx demo/paris.ts writes demo/paris.json

const intake: Intake = {
    destination: "Paris",
    startDate: "2027-02-10",
    nights: 4,
    arrivalAirport: "",
    arrivalTime: "",
    departureAirport: "",
    departureTime: "",
    hotel: "Hôtel de Ville, Paris",
    hotelHelp: false,
    adults: 2,
    kids: 0,
    budget: 2200,
    currency: "EUR",
    lodgingNight: 190,
    flightsCost: null,
    getAround: "mix",
    maxWalkMin: 15,
    carDailyRate: 60,
    pace: "normal",
    interests: "museums, gardens, bakeries",
    moreCities: [],
};

const SIGHTS: [string, "must" | "nice", number, number][] = [
    ["Musée du Louvre", "must", 180, 22],
    ["Musée d'Orsay", "must", 120, 16],
    ["Tour Eiffel", "must", 90, 29],
    ["Sainte-Chapelle", "must", 45, 13],
    ["Cathédrale Notre-Dame de Paris", "nice", 45, 0],
    ["Basilique du Sacré-Cœur de Montmartre", "nice", 60, 0],
    ["Arc de Triomphe", "nice", 45, 16],
    ["Musée Rodin", "nice", 75, 15],
    ["Centre Pompidou", "nice", 90, 15],
    ["Jardin du Luxembourg", "nice", 60, 0],
    ["Panthéon, Paris", "nice", 45, 13],
    ["Musée de l'Orangerie", "nice", 60, 12.5],
];

async function main() {
    const center = (await geocode("Paris"))[0];
    const registry: Registry = { [center.id]: center };
    const hotel = (await geocode(intake.hotel, center))[0];
    registry[hotel.id] = hotel;
    const items: ShortlistItem[] = [];
    for (const [name, priority, duration_min, cost_per_person] of SIGHTS) {
        const hit = (await geocode(name, center))[0];
        if (!hit) {
            console.log(`not found: ${name}`);
            continue;
        }
        registry[hit.id] = hit;
        items.push({ place_id: hit.id, priority, duration_min, cost_per_person });
    }
    const list = { hotel_place_id: hotel.id, local_costs: { transit_fare: 2.15, taxi_base: 4, taxi_per_km: 1.5, fuel_per_km: 0.15, parking_per_stop: 6, lodging_night: 190 }, items, summary: "The big museums and the islands from a Marais base, with Montmartre and the Left Bank gardens." };
    const built = await standIn(intake, list, registry, { mealCost: { lunch: 18, dinner: 35 }, local: /french|bistro|brasserie|crêperie|creperie/ });
    const draft = { ...built.draft, summary: list.summary, state: built.state };
    const out = { name: "paris", intake, draft, registry, evaluation: built.evaluation };
    fs.writeFileSync(path.join(process.cwd(), "demo", "paris.json"), JSON.stringify(out) + "\n");
    console.log(`paris: ${built.evaluation.issues.filter((i) => i.level === "error").length} errors, ${draft.days.length} days, ${built.adjustments.join("; ") || "no fixes"}`);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
