export type GetAround = "transit" | "car" | "mix";
export type Pace = "relaxed" | "normal" | "packed";

export interface Intake {
    destination: string;
    startDate: string;
    nights: number;
    arrivalAirport: string;
    arrivalTime: string;
    departureAirport: string;
    departureTime: string;
    hotel: string;
    // with no hotel named: whether the traveler wants the app to suggest where to stay (the Plan tab's "Choose
    // your base" card). missing on trips from before the question existed
    hotelHelp?: boolean;
    adults: number;
    kids: number;
    // everything the trip costs: flights, the stay, food, sights, getting around and shopping
    budget: number;
    currency: string;
    // what the stay costs a night for everyone, in the trip's currency. null when not known yet: the planner's
    // estimate of a typical night (local_costs.lodging_night) counts instead. missing on trips from before it was asked
    lodgingNight?: number | null;
    // what the flights cost for everyone, there and back. null when not known yet: counted once recorded on Money
    flightsCost?: number | null;
    getAround: GetAround;
    maxWalkMin: number;
    carDailyRate: number;
    pace: Pace;
    interests: string;
    // the cities after the first, in order (lib/cities.ts). `destination`, `hotel` and `lodgingNight` are the first
    // city's, `nights` is the whole trip, and the flights in and out are the whole trip's. missing or empty: one city
    moreCities?: CityStop[];
}

export type CityTravel = "flight" | "train" | "bus" | "drive";

// a later city of a trip that visits several, and how the traveler gets there from the city before
export interface CityStop {
    destination: string;
    nights: number;
    // a hotel, station or area; "" for the city centre
    hotel: string;
    lodgingNight?: number | null;
    travel: CityTravel;
    // the airport or station the move leaves from and reaches; "" for the hotel (a drive)
    leaveFrom: string;
    leaveTime: string;
    arriveAt: string;
    arriveTime: string;
    // what the move costs everyone; null when not known yet
    travelCost?: number | null;
}

export interface Place {
    id: string;
    name: string;
    lat: number;
    lon: number;
    kind: string;
    openingHours?: string;
    // neighbourhood and city from the address, e.g. "Fenway-Kenmore, Boston", so the agent can group by name
    area?: string;
    // south, north, west, east; long streets, squares and parks are far bigger than one point
    bbox?: [number, number, number, number];
    // free hints for restaurants: cuisine, a listed website, a wikipedia or wikidata link (notable places)
    cuisine?: string;
    website?: boolean;
    notable?: boolean;
    source: "nominatim" | "overpass";
}

export type Registry = Record<string, Place>;

export interface LocalCosts {
    transit_fare: number;
    taxi_base: number;
    taxi_per_km: number;
    fuel_per_km: number;
    parking_per_stop: number;
    // the planner's estimate of a typical mid-range hotel night for the whole party, used when the traveler gave
    // no nightly price. missing on plans from before the stay counted toward the budget
    lodging_night?: number;
}

export type Meal = "lunch" | "dinner";

// how start_after is meant: "fixed" is a commitment (a booked tour, a pinned time) and arriving late misses it;
// "not_before" only holds the visit until then (an opening time, a meal), so arriving later is fine.
// undefined means fixed, which is how the agent-written plans and saved samples use it
export type StartKind = "fixed" | "not_before";

export interface DraftStop {
    place_id: string;
    start_after?: string;
    start_kind?: StartKind;
    duration_min: number;
    cost_per_person: number;
    meal?: Meal;
    // english name or romanization from the agent when the map data only has the local script
    name_en?: string;
    note?: string;
}

export interface DraftDay {
    date: string;
    stops: DraftStop[];
    // one line from the scheduler on why the day looks like it does
    reason?: string;
    // the day a trip moves to its next city: the stops before this index are in the city it leaves
    moveAt?: number;
}

export interface Draft {
    hotel_place_id: string;
    local_costs: LocalCosts;
    days: DraftDay[];
    summary: string;
    // a trip of several cities: the hotel of each city after the first (hotel_place_id is the first city's)
    hotels?: string[];
    // what the plan was built from, saved with it so edits rebuild the days instead of patching them. missing on
    // plans from before it existed and on drafts edited stop by stop, which then rebuild from their days
    state?: TripState;
}

export type TimeOfDay = "morning" | "afternoon" | "evening";

// what the agent chooses: places worth doing plus intent, the scheduler decides days, order and times
export interface ShortlistItem {
    place_id: string;
    priority: "must" | "nice";
    duration_min: number;
    cost_per_person: number;
    // a restaurant offered for this meal, the scheduler picks which options to use
    meal?: Meal;
    name_en?: string;
    note?: string;
    // pins, only for real intent: a date, a part of the day, or a fixed earliest start
    day?: string;
    time?: TimeOfDay;
    start_after?: string;
    // dates the place must not go on, e.g. "nothing in chinatown on the last day"
    not_days?: string[];
    // "traveler" when the traveler chose this place themselves (added it, pinned it to a day, kept it when a day ran
    // late), directly or through their agent; missing when the planner picked it. the traveler profile counts only these
    by?: "traveler";
}

// one day's own shape when the traveler asks for it: a late start, an early end (back at the hotel by then, no
// dinner out if that is before dinner time), or a different pace. times are HH:MM
export interface DaySetting {
    date: string;
    start?: string;
    end?: string;
    pace?: Pace;
    // during the trip, the part of the day already lived (lib/live.ts, replanFromNow): these stops stay in front
    // of the day exactly as they were, and the rest of the day is arranged from `from` (a place id) at `start`.
    // a day with `done` and no `from` is over: it keeps its stops and gets nothing new
    done?: DraftStop[];
    from?: string;
}

export interface Shortlist {
    hotel_place_id: string;
    local_costs: LocalCosts;
    items: ShortlistItem[];
    // place ids the traveler wants on one day, or on different days
    together?: string[][];
    apart?: string[][];
    days?: DaySetting[];
    summary: string;
    // a trip of several cities: the hotel of each city after the first, as in Draft.hotels
    hotels?: string[];
}

// a restaurant chosen for a meal. it remembers the places it sits between, so when the days change (a revision,
// a removed stop, the final check re-arranging) it follows them instead of staying on a date that moved away
export interface MealPick {
    kind: Meal;
    place_id: string;
    cost_per_person: number;
    name_en?: string;
    note?: string;
    date: string;
    after: string;
    before: string;
    // chosen by the app from nearby open places, because the agent could not choose
    auto?: boolean;
}

// what the plan is made from. the days on screen are always rebuilt from it by the scheduler, so every change,
// from the agent, the remove button or the final check, edits this and schedules again
export interface TripState {
    list: Shortlist;
    meals: MealPick[];
    // restaurants the traveler removed, never picked again for this trip
    rejected?: string[];
    // the real travel times the days were arranged with, so a rebuild arranges them the same way
    times?: SavedTimes;
    // what the traveler said about this trip in their own words, newest last: a typed change on the website, or the
    // reason their agent passed with an edit over MCP. the traveler profile learns from these
    asks?: TravelerAsk[];
}

export interface TravelerAsk {
    date: string;
    text: string;
    via: "web" | "agent";
}

// real door-to-door minutes per pair of place ids as plain json, and how slow transit ran against the estimate
export interface SavedTimes {
    legs: [string, { minutes: number; walk: boolean }][];
    transitFactor: number;
}

// "flight", "train" and "bus" are only the move between two cities, on the times the traveler gave
export type LegMode = "walk" | "transit" | "drive" | "taxi" | "flight" | "train" | "bus";
export type DataSource = "timetable" | "routed" | "estimate";

// one ride or walk inside a transit leg, as transitous returns it
export interface Segment {
    mode: string;
    line?: string;
    short?: string;
    color?: string;
    textColor?: string;
    agency?: string;
    headsign?: string;
    from: string;
    to: string;
    fromPos: [number, number];
    toPos: [number, number];
    departMin: number;
    arriveMin: number;
    stops: number;
    geometry: [number, number][];
}

export interface Leg {
    fromId: string;
    toId: string;
    mode: LegMode;
    departMin: number;
    arriveMin: number;
    minutes: number;
    km: number;
    cost: number;
    costSource: "transitous" | "model estimate" | "user" | "none";
    timeSource: DataSource;
    lines: string[];
    geometry: [number, number][];
    segments?: Segment[];
    note?: string;
    // the move from one city of the trip to the next (lib/legs.ts), on the traveler's own times
    move?: boolean;
}

export interface TimedStop {
    // position of this stop in its draft day, the stable way to point at one stop: a meal break held at a
    // sight shares the sight's place id
    index: number;
    placeId: string;
    name: string;
    arriveMin: number;
    startMin: number;
    endMin: number;
    cost: number;
    hours: "open" | "closed" | "unknown";
    meal?: Meal;
    note?: string;
}

export interface TimedDay {
    date: string;
    stops: TimedStop[];
    legs: Leg[];
}

export type IssueCode =
    | "unknown_hotel"
    | "unknown_place"
    | "date_out_of_range"
    | "missed_start"
    | "closed"
    | "misses_flight"
    | "day_too_short"
    | "day_too_long"
    | "no_dinner"
    | "dinner_time"
    | "lunch_time"
    | "over_budget"
    | "no_transit"
    | "transit_fallback"
    | "lookup_failed"
    | "split_area"
    | "travel_heavy"
    | "timetable_borrowed";

export interface Issue {
    level: "error" | "warning";
    code: IssueCode;
    day?: string;
    // the stop the issue is about, so fixes never have to find it by name
    placeId?: string;
    message: string;
}

export interface Evaluation {
    days: TimedDay[];
    issues: Issue[];
    // activities are the sights, food the meals at the planner's guessed prices, lodging the nights at lodgingNight
    // (the traveler's price, else the planner's estimate), flights the traveler's figure. food, lodging and flights
    // are missing on plans checked before they counted toward the budget
    totals: { activities: number; transport: number; car: number; food?: number; lodging?: number; lodgingNight?: number; lodgingEstimated?: boolean; flights?: number; total: number; budget: number };
    timezone: string;
    transitCalls: number;
}

// the plan on screen plus the traveler's change request, for a replan. state is missing for plans made before
// it existed, the replan then rebuilds a shortlist from the days
export interface Prior {
    registry: Registry;
    draft: Draft;
    evaluation: Evaluation;
    state?: TripState;
    instruction: string;
}

export type StreamEvent =
    | { type: "log"; msg: string }
    | { type: "result"; draft: Draft; evaluation: Evaluation; registry: Registry; state: TripState }
    | { type: "error"; msg: string };
