import type { Intake } from "./types";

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

// the recorded events spread over REPLAY_MS in their real order and proportion, each at least a little apart so
// the log reads line by line
export function replayTimes(at: number[], total = REPLAY_MS, gap = 120): number[] {
    const end = at[at.length - 1] || 1;
    const out: number[] = [];
    for (const t of at) out.push(Math.max((t / end) * total, out.length ? out[out.length - 1] + gap : 0));
    return out;
}
