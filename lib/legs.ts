import { cityLegs, joinDrafts, legIntake, legRegistry, moreCities, splitDraft, splitMeals, splitShortlist } from "./cities";
import { haversineKm } from "./distance";
import { fixedCosts, overBudgetText } from "./money";
import { hhmmToMin } from "./time";
import type { Draft, Evaluation, Intake, Leg, LegMode, LocalCosts, Registry, Shortlist, TimedDay } from "./types";

// a trip of several cities through the one-city scheduler and checker (lib/cities.ts says how a trip is cut into
// cities). each city is scheduled and checked on its own, with its own hotel, airports and share of the budget, and
// the results are joined back into one trip: the day of a move shows the morning in one city, the move, and the
// evening in the next. scheduler.ts and checker.ts call in here only for a trip with more than one city

// the budget each city plans with: what is left after the whole trip's stay and flights, shared by nights, plus
// the city's own stay and flights. the trip's own total is checked once more after joining (evaluateCities)
function legBudgets(intake: Intake, local: Partial<LocalCosts> | undefined): number[] {
    const legs = cityLegs(intake);
    const fixed = legs.map((_, k) => fixedCosts(legIntake(intake, k), local));
    const allFixed = fixed.reduce((a, f) => a + f.lodging + f.flights, 0);
    const car = intake.getAround === "car" ? intake.carDailyRate * (intake.nights + 1) : 0;
    const free = Math.max(0, intake.budget - allFixed - car);
    return legs.map((l, k) => {
        const share = intake.nights > 0 ? l.nights / intake.nights : 1 / legs.length;
        const legCar = intake.getAround === "car" ? intake.carDailyRate * (l.nights + 1) : 0;
        return Math.round(free * share + fixed[k].lodging + fixed[k].flights + legCar);
    });
}

const legIntakes = (intake: Intake, local: Partial<LocalCosts> | undefined) => {
    const budgets = legBudgets(intake, local);
    return cityLegs(intake).map((_, k) => ({ ...legIntake(intake, k), budget: budgets[k] }));
};

// ---- scheduling -----------------------------------------------------------------------------------------------

// the scheduler's own types, structurally, so this file does not import the scheduler (it imports this one)
interface Scheduled {
    draft: Draft;
    report: string;
    problems: string[];
    dropped: unknown[];
    slots: unknown[];
    gaps: unknown[];
    meals: import("./types").MealPick[];
    mealCost: number;
    pool: { offeredMin: number; roomMin: number; short: boolean };
}

interface ScheduleOpts {
    previous?: Draft;
    meals?: import("./types").MealPick[];
    feedback?: unknown;
}

export async function scheduleCities<R extends Scheduled, O extends ScheduleOpts>(
    intake: Intake,
    list: Shortlist,
    registry: Registry,
    opts: O,
    one: (intake: Intake, list: Shortlist, registry: Registry, opts: O) => Promise<R>,
): Promise<R> {
    // the plan being rebuilt keeps each sight in the stay it was in (a city visited twice)
    const lists = splitShortlist(list, intake, registry, opts.previous);
    const previous = opts.previous ? splitDraft(opts.previous, intake, registry) : undefined;
    const meals = splitMeals(opts.meals ?? [], intake, registry, list);
    const intakes = legIntakes(intake, list.local_costs);
    const parts: R[] = [];
    for (const [k, li] of intakes.entries()) {
        const reg = legRegistry(registry, intake, k, lists[k].hotel_place_id);
        parts.push(await one(li, lists[k], reg, { ...opts, previous: previous?.[k], meals: meals[k] }));
    }
    const names = intakes.map((i) => i.destination);
    const joined = joinDrafts(parts.map((p) => p.draft));
    // a moving day says where each half is: "Las Vegas: ... Then flight to San Francisco at 13:00: ..."
    const more = moreCities(intake);
    for (const [k, part] of parts.entries()) {
        if (!k) continue;
        const date = cityLegs(intake)[k].startDate;
        const day = joined.days.find((d) => d.date === date);
        if (!day) continue;
        const before = parts[k - 1].draft.days.find((d) => d.date === date);
        const after = part.draft.days.find((d) => d.date === date);
        const move = more[k - 1];
        const morning = before?.stops.length ? `${names[k - 1]}: ${before.reason ?? "a few stops"}. ` : "";
        day.reason = `${morning}Then ${move.travel} to ${names[k]} at ${move.leaveTime}${after?.reason && after.stops.length ? `: ${after.reason}` : ""}.`;
    }
    const draft = { ...joined, summary: list.summary };
    const prices = parts.map((p) => p.mealCost).filter((c) => c > 0);
    return {
        ...parts[0],
        draft,
        report: parts.map((p, k) => `${names[k]}:\n${p.report}`).join("\n"),
        problems: parts.flatMap((p, k) => p.problems.map((x) => `${names[k]}: ${x}`)),
        dropped: parts.flatMap((p) => p.dropped),
        slots: parts.flatMap((p) => p.slots),
        gaps: parts.flatMap((p) => p.gaps),
        meals: parts.flatMap((p) => p.meals),
        mealCost: prices.length ? prices.reduce((a, c) => a + c, 0) / prices.length : parts[0].mealCost,
        pool: {
            offeredMin: parts.reduce((a, p) => a + p.pool.offeredMin, 0),
            roomMin: parts.reduce((a, p) => a + p.pool.roomMin, 0),
            short: parts.some((p) => p.pool.short),
        },
    };
}

// ---- checking -------------------------------------------------------------------------------------------------

interface CheckOpts {
    keepApart?: string[][];
    days?: import("./types").DaySetting[];
}

const MOVE_MODE: Record<string, LegMode> = { flight: "flight", train: "train", bus: "bus", drive: "drive" };

export async function evaluateCities<O extends CheckOpts>(
    intake: Intake,
    draft: Draft,
    registry: Registry,
    opts: O,
    one: (intake: Intake, draft: Draft, registry: Registry, opts: O) => Promise<Evaluation>,
): Promise<Evaluation> {
    const drafts = splitDraft(draft, intake, registry);
    const intakes = legIntakes(intake, draft.local_costs);
    const more = moreCities(intake);
    const parts: Evaluation[] = [];
    const regs: Registry[] = [];
    for (const [k, li] of intakes.entries()) {
        regs.push(legRegistry(registry, intake, k, drafts[k].hotel_place_id));
        parts.push(await one(li, drafts[k], regs[k], opts));
    }

    // the days, a moving day joined: the morning, the move on the traveler's times, the evening
    const days: TimedDay[] = [];
    for (const [k, part] of parts.entries()) {
        for (const d of part.days) {
            const prev = days[days.length - 1];
            if (!prev || prev.date !== d.date || k === 0) {
                days.push(d);
                continue;
            }
            const move = more[k - 1];
            const from = regs[k - 1].DEP ?? registry[drafts[k - 1].hotel_place_id];
            const to = regs[k].ARR ?? registry[drafts[k].hotel_place_id];
            const shift = drafts[k - 1].days.find((x) => x.date === d.date)?.stops.length ?? prev.stops.length;
            const leg: Leg | null =
                from && to
                    ? {
                          fromId: from.id,
                          toId: to.id,
                          mode: MOVE_MODE[move.travel] ?? "drive",
                          departMin: hhmmToMin(move.leaveTime),
                          arriveMin: hhmmToMin(move.arriveTime),
                          minutes: hhmmToMin(move.arriveTime) - hhmmToMin(move.leaveTime),
                          km: haversineKm(from, to),
                          // the move's price is counted with the flights
                          cost: 0,
                          costSource: "user",
                          timeSource: "timetable",
                          lines: [`${move.travel} to ${move.destination}`],
                          geometry: [
                              [from.lat, from.lon],
                              [to.lat, to.lon],
                          ],
                          note: "on the times you gave",
                          move: true,
                      }
                    : null;
            days[days.length - 1] = {
                date: d.date,
                stops: [...prev.stops, ...d.stops.map((s) => ({ ...s, index: s.index + shift }))],
                legs: [...prev.legs, ...(leg ? [leg] : []), ...d.legs],
            };
        }
    }

    // the totals and the budget for the whole trip: each city was checked against its own share
    const t = parts.map((p) => p.totals);
    const sum = (f: (x: Evaluation["totals"]) => number | undefined) => t.reduce((a, x) => a + (f(x) ?? 0), 0);
    const activities = sum((x) => x.activities);
    const transport = sum((x) => x.transport);
    const food = sum((x) => x.food);
    const lodging = sum((x) => x.lodging);
    const flights = sum((x) => x.flights);
    const car = intake.getAround === "car" ? intake.carDailyRate * (intake.nights + 1) : 0;
    const lodgingEstimated = t.some((x) => x.lodgingEstimated);
    const total = activities + food + transport + car + lodging + flights;
    const issues = parts.flatMap((p) => p.issues).filter((i) => i.code !== "over_budget");
    if (total > intake.budget) issues.push({ level: "error", code: "over_budget", message: overBudgetText(total, intake, lodgingEstimated) });
    return {
        days,
        issues,
        totals: {
            activities,
            transport,
            car,
            food,
            lodging,
            lodgingNight: intake.nights > 0 ? lodging / intake.nights : 0,
            lodgingEstimated,
            flights,
            total,
            budget: intake.budget,
        },
        timezone: parts[0].timezone,
        transitCalls: parts.reduce((a, p) => a + p.transitCalls, 0),
    };
}
