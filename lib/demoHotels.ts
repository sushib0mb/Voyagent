import recorded from "./demoHotels.json";
import { demoKey } from "./demo";
import type { HotelOptions } from "./hotels";
import type { Draft, Evaluation, Intake, Registry, TripState } from "./types";

// the demo trip's hotel search and the rebuild for each pick, recorded ahead (npx tsx demo/hotels.ts), served by
// /api/hotels and /api/revise in development and on previews only, and only for the demo trip as it was planned
// (lib/demo.ts demoKey). anything else, or a missing recording, returns null and is done for real

interface Recorded {
    key: string | null;
    options: HotelOptions;
    picks: Record<string, { draft: Draft; evaluation: Evaluation; registry: Registry; adjustments: string[] }>;
}

const data = recorded as unknown as Recorded;
// a short pause, so the card's "finding hotels" and the head's "moving your base" lines are seen, not flashed
const PAUSE_MS = 700;
const pause = () => new Promise((r) => setTimeout(r, PAUSE_MS));

const mine = (intake: Intake, state: TripState | undefined) => !!data.key && demoKey(intake, state) === data.key;

export async function demoHotelOptions(intake: Intake, draft: Draft): Promise<HotelOptions | null> {
    if (!mine(intake, draft.state)) return null;
    await pause();
    return data.options;
}

export async function demoHotelPick(intake: Intake, state: TripState): Promise<Recorded["picks"][string] | null> {
    const pick = data.picks[state.list.hotel_place_id];
    if (!pick || !mine(intake, state)) return null;
    await pause();
    return pick;
}
