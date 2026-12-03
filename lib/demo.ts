import type { Intake, TripState } from "./types";

// the class demo (DEMO.md): one Tokyo trip with no hotel, planned once for real and recorded (npm run demo:record).
// in a demo build the new trip form plays that recording back instead of calling claude when what was typed matches

export const DEMO_INTAKE: Intake = {
    destination: "Tokyo",
    startDate: "2027-01-20",
    nights: 3,
    arrivalAirport: "",
    arrivalTime: "",
    departureAirport: "",
    departureTime: "",
    hotel: "",
    hotelHelp: true,
    adults: 2,
    kids: 0,
    budget: 1500,
    currency: "USD",
    lodgingNight: null,
    flightsCost: null,
    getAround: "mix",
    maxWalkMin: 15,
    carDailyRate: 60,
    pace: "normal",
    interests: "temples, museums, ramen",
    moreCities: [],
};

// how long the replay takes, start to finish
export const REPLAY_MS = 20_000;

// the demo's Change plan (npm run demo:change): asked once for real on top of the first hotel "Choose your base"
// offers, then played back by Replan for the demo trip at that hotel, whatever was typed
export const DEMO_CHANGE = "Day 3 has too many museums. Swap a couple of them for a park or a garden.";
export const DEMO_CHANGE_HOTEL = "w231540982";
export const CHANGE_REPLAY_MS = 12_000;

// a Replan on the demo trip after the recorded hotel was picked: the same place and dates, and that hotel
export function matchesDemoChange(intake: Intake | undefined, prior: { draft?: { state?: TripState; hotel_place_id?: string } } | undefined): boolean {
    const hotel = prior?.draft?.state?.list?.hotel_place_id ?? prior?.draft?.hotel_place_id;
    return (
        typeof intake?.destination === "string" &&
        intake.destination.trim().toLowerCase() === DEMO_INTAKE.destination.toLowerCase() &&
        intake.startDate === DEMO_INTAKE.startDate &&
        intake.nights === DEMO_INTAKE.nights &&
        !intake.moreCities?.length &&
        hotel === DEMO_CHANGE_HOTEL
    );
}

// the form's answers that change the plan: the place, the dates and no hotel. the rest (budget, interests) can be
// typed differently without leaving the recording
export function matchesDemo(intake: Intake | undefined): boolean {
    return (
        typeof intake?.destination === "string" &&
        typeof intake.hotel === "string" &&
        intake.destination.trim().toLowerCase() === DEMO_INTAKE.destination.toLowerCase() &&
        intake.startDate === DEMO_INTAKE.startDate &&
        intake.nights === DEMO_INTAKE.nights &&
        !intake.hotel.trim() &&
        !intake.moreCities?.length
    );
}

// a fingerprint of the demo trip as it stands before a hotel is picked: the recorded hotel search and the rebuild
// for each pick (lib/demoHotels.json, npx tsx demo/hotels.ts) are served only for a request whose trip has this
// fingerprint, so any other trip, or the demo trip after an edit, is looked up for real. the hotel is left out (it
// is what is being picked); keys are sorted and numbers rounded, since the database hands json back with its keys
// reordered and the last digit of a long fraction changed (7.2283333333333335 comes back as 7.228333333333333)
export function demoKey(intake: Intake, state: TripState | undefined): string | null {
    if (!state) return null;
    const asked = Object.fromEntries(
        (Object.keys(DEMO_INTAKE) as (keyof Intake)[])
            .filter((k) => k !== "hotel" && k !== "hotelHelp")
            .map((k) => [k, k === "destination" ? String(intake[k] ?? "").trim().toLowerCase() : (intake[k] ?? null)]),
    );
    return sorted({ asked, state: { ...state, list: { ...state.list, hotel_place_id: "" } } });
}

function sorted(value: unknown): string {
    const order = (v: unknown): unknown =>
        Array.isArray(v)
            ? v.map(order)
            : v && typeof v === "object"
              ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, order((v as Record<string, unknown>)[k])]))
              : typeof v === "number"
                ? Math.round(v * 1e6) / 1e6
                : v;
    return JSON.stringify(order(JSON.parse(JSON.stringify(value))));
}

// the recorded events spread over REPLAY_MS in their real order and proportion, each at least a little apart so
// the log reads line by line
export function replayTimes(at: number[], total = REPLAY_MS, gap = 120): number[] {
    const end = at[at.length - 1] || 1;
    const out: number[] = [];
    for (const t of at) out.push(Math.max((t / end) * total, out.length ? out[out.length - 1] + gap : 0));
    return out;
}
