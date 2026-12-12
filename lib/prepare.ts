// where a trip stands and what to do next. pure: the store gathers the facts (lib/store.ts, facts), the trip's
// head shows the next step on every tab and the Prepare tab lists the whole checklist

import { addDays } from "./time";
import { bookings, countryName, degrees, packingList, practicalLines, weatherFor, whereIs, type PlanSight } from "./beforeTrip";
import { SETTLE_ANCHOR, type Closing } from "./closeTrip";
import type { Phase } from "./money";
import type { Role } from "./store";

export type TripTab = "plan" | "prepare" | "money" | "people";

// one error the real-world check found, as stored with the plan (lib/types.ts, Issue)
export interface Problem {
    code: string;
    // the trip day it is on, YYYY-MM-DD, when it belongs to one
    day: string | null;
    message: string;
}

export interface Payment {
    from: string;
    to: string;
    amount: number;
}

// what the checklist needs to know about a trip, cheap to read (no plan, no receipt links)
export interface TripFacts {
    role: Role;
    // today in the trip's own time zone, YYYY-MM-DD
    today: string;
    startDate: string;
    nights: number;
    // the traveler named a hotel; when not, the planner chose a base
    hotel: string;
    flights: boolean;
    budget: number;
    currency: string;
    // the check's errors (warnings are not shown to the traveler)
    problems: Problem[];
    // how many are traveling, from the request
    travelers: number;
    // people on the trip's list (who expenses are paid by and shared between)
    people: number;
    members: number;
    expenses: number;
    // spent today, in the trip's currency
    spentToday: number;
    // the fewest payments that settle the trip, by name
    payments: Payment[];
    // whether the trip is settled: everyone even and every payment confirmed (lib/closeTrip.ts)
    closing: Closing;
    // for the before-trip help (lib/beforeTrip.ts): where the trip goes, the plan's time zone and the base's
    // latitude (the season when the city is not in the tables), the sights in the plan, and what shapes the packing
    destination: string;
    // every city of the trip, its first day and its hotel ("" when not chosen); one entry on a one-city trip.
    // missing on facts from before trips of several cities had their own stays
    stays?: { city: string; startDate: string; hotel: string }[];
    timezone: string;
    lat: number | null;
    sights: PlanSight[];
    interests: string;
    kids: number;
    getAround: string;
}

// a line the traveler ticks off themselves (a booking made, something packed). ticks are kept in their browser
export interface Check {
    id: string;
    text: string;
}

export interface CheckItem {
    id: string;
    title: string;
    detail: string;
    // more lines under the detail, e.g. each problem in the plan
    lines?: string[];
    done: boolean;
    tab: TripTab;
    // a place on that tab to go straight to, e.g. the Plan tab's "Choose your base" card
    anchor?: string;
    // ticked off by the traveler; the item is done once all are (withTicks)
    checks?: Check[];
    // good to know, nothing to do: not counted as open
    info?: boolean;
}

export interface NextStep {
    text: string;
    tab: TripTab;
    anchor?: string;
}

// the Plan tab's "Choose your base" card (components/ChooseBase.tsx)
export const BASE_ANCHOR = "choose-base";

// the Plan tab's flights card (components/FlightsCard.tsx)
export const FLIGHTS_ANCHOR = "flights";

// before the first day, during, or after the last. a trip with no dates yet is still being planned
export function tripPhase(today: string, startDate: string, nights: number): Phase {
    if (!startDate) return "before";
    if (today < startDate) return "before";
    return today > addDays(startDate, nights) ? "after" : "during";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const dayNumber = (startDate: string, day: string) => Math.round((Date.parse(day) - Date.parse(startDate)) / 86_400_000) + 1;
const shortDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

// the Plan tab's section for one day (components/Itinerary.tsx); the plan opens that day when linked to it
export const dayAnchor = (n: number) => `day-${n}`;

// the checker's message, said for the traveler: the checker words some of them for the planning agent
// (place ids, instructions to add a restaurant), which mean nothing on the Prepare tab
export function problemText(p: Problem): string {
    const m = p.message.trim();
    switch (p.code) {
        case "closed":
            return m.replace(/ is closed during ([\d:]+)-([\d:]+) \(hours: (.+)\)$/, " is closed when you would be there ($1–$2); its hours are $3");
        case "missed_start":
            return m.replace(/^(.+): planned for ([\d:]+) but arrives ([\d:]+)$/, "$1 is planned for $2, but you would only get there at $3");
        case "misses_flight":
            return `Too late for your flight: the plan ${m}`;
        case "no_dinner":
            return "No dinner is planned";
        case "dinner_time":
            return m.split(";")[0].replace(/^dinner at/, "Dinner at") + ", outside the usual dinner hours";
        case "day_too_long":
            return `The day runs long: ${m}`;
        case "unknown_place":
        case "unknown_hotel":
            return "A stop could not be matched to a real place";
        case "date_out_of_range":
            return "A day falls outside the trip's dates";
        default:
            return m.charAt(0).toUpperCase() + m.slice(1);
    }
}

// a problem with the day it is on, e.g. "Day 3 (Sun, Jan 17): No dinner is planned"
export function problemLine(p: Problem, startDate: string): string {
    if (!p.day || !startDate) return problemText(p);
    return `Day ${dayNumber(startDate, p.day)} (${shortDate(p.day)}): ${problemText(p)}`;
}

function planItem(f: TripFacts): CheckItem {
    const [first] = f.problems;
    if (!first) return { id: "plan", title: "The plan passes the real-world check", detail: "Every leg and visit fits real transit and opening hours.", done: true, tab: "plan" };
    // straight to the day of the first problem
    const anchor = first.day && f.startDate ? dayAnchor(dayNumber(f.startDate, first.day)) : undefined;
    const fix = "Change or remove the stop on the Plan tab, or ask for a change there.";
    if (f.problems.length === 1)
        return { id: "plan", title: first.day && f.startDate ? `Fix a problem on day ${dayNumber(f.startDate, first.day)}` : "Fix a problem in the plan", detail: `${problemText(first)}. ${fix}`, done: false, tab: "plan", anchor };
    return { id: "plan", title: `Fix ${plural(f.problems.length, "problem")} in the plan`, detail: fix, lines: f.problems.map((p) => problemLine(p, f.startDate)), done: false, tab: "plan", anchor };
}

export const money = (n: number, currency: string) => `${n.toFixed(2)} ${currency}`;

// the things to settle before leaving, in the order they matter. the plan, stay, flights and budget are the
// owner's to change, so a member sees only what they can act on
export function checklist(f: TripFacts): CheckItem[] {
    const owner = f.role === "owner";
    const items: CheckItem[] = [];
    if (owner) {
        items.push(planItem(f));
        items.push(stayItem(f));
        items.push(
            f.flights
                ? { id: "flights", title: "Flights", detail: "The first and last days fit your flight times.", done: true, tab: "plan", anchor: FLIGHTS_ANCHOR }
                : { id: "flights", title: "Add your flights", detail: "With your flight times, the first and last days are planned around landing and leaving. Free: no new plan is needed.", done: false, tab: "plan", anchor: FLIGHTS_ANCHOR },
        );
        items.push(
            f.budget > 0
                ? { id: "budget", title: "Budget", detail: `${money(f.budget, f.currency)} for the whole trip: flights, the stay, food, sights and getting around.`, done: true, tab: "money" }
                : { id: "budget", title: "Set a budget", detail: "Spending is then tracked against it during the trip.", done: false, tab: "money" },
        );
    }
    if (f.travelers > 1) {
        const listed = Math.max(f.people, 1);
        items.push(
            listed >= f.travelers
                ? { id: "people", title: "Everyone traveling is on the trip", detail: "Expenses can be split between them.", done: true, tab: "people" }
                : {
                      id: "people",
                      title: "Add the people you travel with",
                      detail: `${listed} of ${f.travelers} on the list. Add them, or send an invite link, so expenses can be split.`,
                      done: false,
                      tab: "people",
                  },
        );
    }
    items.push(...beforeTripHelp(f));
    return items;
}

// where the traveler stays: the hotel, or on a trip of several cities each city's, with the cities still to choose
function stayItem(f: TripFacts): CheckItem {
    const stays = f.stays && f.stays.length > 1 ? f.stays : null;
    if (!stays)
        return f.hotel.trim()
            ? { id: "stay", title: "Where you stay", detail: f.hotel.trim(), done: true, tab: "plan" }
            : {
                  id: "stay",
                  title: "Choose where to stay",
                  detail: "No hotel yet, so each day starts from a central spot the planner picked. The Plan tab suggests three hotels near your sights, timed by transit.",
                  done: false,
                  tab: "plan",
                  anchor: BASE_ANCHOR,
              };
    const open = stays.filter((s) => !s.hotel);
    const lines = stays.map((s) => `${s.city}: ${s.hotel || "not chosen yet"}`);
    if (!open.length) return { id: "stay", title: "Where you stay", detail: "", lines, done: true, tab: "plan" };
    const names = open.map((s) => s.city);
    return {
        id: "stay",
        title: `Choose where to stay in ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]}`,
        detail: "Until then those days start from a central spot. The Plan tab suggests three hotels near each city's sights, timed by transit.",
        lines,
        done: false,
        tab: "plan",
        anchor: BASE_ANCHOR,
    };
}

// the before-trip help: tickets to book ahead, entry rules, practical facts and a packing list. general guidance
// from tables kept in lib/beforeTrip.ts (free, no AI), shown to everyone on the trip since everyone travels
export function beforeTripHelp(f: TripFacts): CheckItem[] {
    const items: CheckItem[] = [];
    // a trip of several cities gets each city's help: the first city's keeps the plain ids (and its ticks), the time
    // zone (the first city's) only helps find the first city's country
    const cities = (f.stays && f.stays.length > 1 ? f.stays : [{ city: f.destination, startDate: f.startDate }]).map((c, i) => {
        const where = whereIs(c.city, i === 0 ? f.timezone : "");
        return { ...c, where, place: where.city?.name ?? (where.country ? countryName(where.country) : c.city.trim()) };
    });
    const { where, place } = cities[0];

    const books = bookings(f.sights, f.startDate);
    if (books.length) {
        const late = books.some((b) => b.bookBy <= f.today);
        const first = books[0].sight.day;
        items.push({
            id: "book",
            title: books.length === 1 ? `Book tickets ahead: ${books[0].sight.name}` : `Book tickets ahead for ${plural(books.length, "sight")}`,
            detail: late
                ? "These usually sell out or need a timed ticket, and the usual time to book has passed: book now."
                : "These usually sell out or need a timed ticket. Book by the date given, counted back from the day each is on.",
            checks: books.map((b) => {
                const on = f.startDate ? ` (day ${dayNumber(f.startDate, b.sight.day)}, ${shortDate(b.sight.day)})` : "";
                const by = b.bookBy <= f.today ? `book now, ideally by ${shortDate(b.bookBy)}` : `book by ${shortDate(b.bookBy)}`;
                return { id: `book:${b.sight.id}`, text: `${b.sight.name}${on}: ${by}. ${b.why.charAt(0).toUpperCase()}${b.why.slice(1)}.` };
            }),
            done: false,
            tab: "plan",
            ...(first && f.startDate ? { anchor: dayAnchor(dayNumber(f.startDate, first)) } : {}),
        });
    } else if (f.sights.length)
        items.push({ id: "book", title: "Nothing in the plan needs booking ahead", detail: "None of its sights is known to sell out; tickets can be bought on the day.", done: true, tab: "plan", info: true });

    if (where.country) {
        const c = where.country;
        items.push({
            id: "entry",
            title: `Entry to ${countryName(c)}`,
            detail: `${c.entry} Rules depend on your passport: check the official government site before you fly.`,
            checks: [
                { id: "entry:passport", text: "Passport valid for the whole trip (many countries ask for 6 months beyond it)" },
                ...(c.entryTask ? [{ id: `entry:${c.code}`, text: c.entryTask }] : []),
            ],
            done: false,
            tab: "prepare",
        });
        items.push({ id: "practical", title: `Good to know in ${place}`, detail: "General guidance kept by hand; it can change.", lines: practicalLines(where), done: true, tab: "prepare", info: true });
    }
    // the later cities: entry to each country not yet covered, and good-to-know for each new country
    const covered = new Set(where.country ? [where.country.code] : []);
    for (const c of cities.slice(1)) {
        const country = c.where.country;
        if (!country || covered.has(country.code)) continue;
        covered.add(country.code);
        items.push({
            id: `entry-${country.code}`,
            title: `Entry to ${countryName(country)}`,
            detail: `${country.entry} Rules depend on your passport: check the official government site before you go.`,
            checks: country.entryTask ? [{ id: `entry:${country.code}`, text: country.entryTask }] : [],
            done: false,
            tab: "prepare",
            ...(country.entryTask ? {} : { done: true, info: true }),
        });
        items.push({ id: `practical-${country.code}`, title: `Good to know in ${c.place}`, detail: "General guidance kept by hand; it can change.", lines: practicalLines(c.where), done: true, tab: "prepare", info: true });
    }

    if (f.startDate) {
        const weather = weatherFor(where.city, f.lat, f.startDate);
        const season = !weather
            ? "Check the forecast a few days before."
            : weather.high != null && weather.low != null
              ? `${place} in ${weather.month} is usually ${weather.feel}: highs around ${degrees(weather.high)}, lows around ${degrees(weather.low)}${weather.wet ? ", and rain is likely" : ""}. Check the forecast a few days before.`
              : `${place} in ${weather.month} is likely ${weather.feel}. Check the forecast a few days before.`;
        // the later cities' weather, in their own month, so the packing covers them too
        // a city the trip comes back to in the same month is said once
        const said = new Set([`${place}|${weather?.month ?? ""}`]);
        const later = cities
            .slice(1)
            .map((c) => ({ c, w: weatherFor(c.where.city, null, c.startDate || f.startDate) }))
            .filter((x) => x.w && !said.has(`${x.c.place}|${x.w.month}`) && said.add(`${x.c.place}|${x.w.month}`))
            .map(({ c, w }) => (w!.high != null && w!.low != null ? `${c.place} in ${w!.month}: usually ${w!.feel}, highs around ${degrees(w!.high)}, lows around ${degrees(w!.low)}${w!.wet ? ", rain likely" : ""}.` : `${c.place} in ${w!.month}: likely ${w!.feel}.`));
        items.push({
            id: "packing",
            title: weather ? `Pack for ${weather.feel} weather` : "Pack for the trip",
            detail: [season, ...later].join(" "),
            checks: packingList({ weather, country: where.country, days: f.nights + 1, sights: f.sights, interests: f.interests, kids: f.kids, getAround: f.getAround }).map((l) => ({ id: `pack:${l.id}`, text: l.text })),
            done: false,
            tab: "prepare",
        });
    }
    return items;
}

// the checklist with the traveler's own ticks applied: an item with checks is done once every check is ticked
export function withTicks(items: CheckItem[], ticked: ReadonlySet<string>): CheckItem[] {
    return items.map((i) => (i.checks?.length ? { ...i, done: i.checks.every((c) => ticked.has(c.id)) } : i));
}

// still to do: not done, and not just information
export const isOpen = (i: CheckItem) => !i.done && !i.info;

// the tab's name and list for each part of the trip: getting ready before it, the day at hand during it, and
// wrapping up (expenses, settling up, the recap) after it. one tab, so the trip's tabs never move
export interface PhaseView {
    phase: Phase;
    // the tab's name in this phase
    tab: string;
    heading: string;
    items: CheckItem[];
}

export const PHASE_TABS: Record<Phase, string> = { before: "Prepare", during: "Today", after: "Wrap up" };

function duringItems(f: TripFacts): CheckItem[] {
    const day = dayNumber(f.startDate, f.today);
    // short: the live day above already says where the traveler is and what is next
    const items: CheckItem[] = [
        { id: "today", title: `Day ${day} of ${f.nights + 1} on the Plan tab`, detail: "", done: false, tab: "plan", anchor: dayAnchor(day) },
        f.spentToday > 0
            ? { id: "spent", title: `${money(f.spentToday, f.currency)} spent today`, detail: "", done: true, tab: "money" }
            : { id: "spent", title: "Add what you spend today", detail: "", done: false, tab: "money" },
    ];
    // problems on the days still ahead are worth fixing now; past days are what they were
    const ahead = f.problems.filter((p) => !p.day || p.day >= f.today);
    if (f.role === "owner" && ahead.length) items.push(planItem({ ...f, problems: ahead }));
    if (f.stays && f.stays.length > 1) {
        // the city of today: the last one already reached
        const here = [...f.stays].reverse().find((s) => s.startDate <= f.today) ?? f.stays[0];
        if (here.hotel) items.push({ id: "stay", title: `Where you stay in ${here.city}`, detail: here.hotel, done: true, tab: "plan" });
    } else if (f.hotel.trim()) items.push({ id: "stay", title: "Where you stay", detail: f.hotel.trim(), done: true, tab: "plan" });
    return items;
}

// the settle-up after the trip: the payments still to make, then each one confirmed, then the trip is closed
function settleItem(f: TripFacts): CheckItem {
    const c = f.closing;
    const at = { tab: "money" as const, anchor: SETTLE_ANCHOR };
    if (f.payments.length)
        return {
            id: "settle",
            title: `Settle up: ${plural(f.payments.length, "payment")} to make`,
            detail: "The fewest payments that even everyone out:",
            lines: f.payments.map((p) => `${p.from} pays ${p.to} ${money(p.amount, f.currency)}`),
            done: false,
            ...at,
        };
    switch (c.state) {
        case "open":
            return { id: "settle", title: `Say who paid for ${plural(c.unassigned, "expense")}`, detail: "Expenses with no payer are left out of the settle-up until someone is set as having paid.", done: false, ...at };
        case "waiting":
            return {
                id: "settle",
                title: c.unconfirmed === 1 ? "Settle up: 1 payment to confirm" : `Settle up: ${c.unconfirmed} payments to confirm`,
                detail: "Everyone is even. Whoever received each payment confirms it on the Money tab, and the trip is settled.",
                done: false,
                ...at,
            };
        case "settled":
            return { id: "settle", title: "The trip is settled", detail: "Everyone is even and every payment is confirmed. Download the final split from the Money tab.", done: true, ...at };
        default:
            return { id: "settle", title: "Nothing to settle up", detail: "Nobody has paid for anything shared yet.", done: true, tab: "money" };
    }
}

function afterItems(f: TripFacts): CheckItem[] {
    const items: CheckItem[] = [
        f.expenses > 0
            ? { id: "expenses", title: `${plural(f.expenses, "expense")} recorded`, detail: "Anything missing can still be added on the Money tab.", done: true, tab: "money" }
            : { id: "expenses", title: "Add what you spent", detail: "The recap and the settle-up are worked out from the expenses.", done: false, tab: "money" },
    ];
    if (f.people > 1) items.push(settleItem(f));
    if (f.expenses > 0) items.push({ id: "recap", title: "See your trip recap", detail: "Spent against the budget and the plan, day by day, and the biggest expenses.", done: false, tab: "money" });
    return items;
}

export function phaseView(f: TripFacts): PhaseView {
    const phase = tripPhase(f.today, f.startDate, f.nights);
    if (phase === "during") return { phase, tab: PHASE_TABS.during, heading: "During the trip", items: duringItems(f) };
    if (phase === "after") return { phase, tab: PHASE_TABS.after, heading: "Wrapping up", items: afterItems(f) };
    return { phase, tab: PHASE_TABS.before, heading: "Before you go", items: checklist(f) };
}

// the one thing the trip's head points at, on every tab
export function nextStep(f: TripFacts): NextStep | null {
    const phase = tripPhase(f.today, f.startDate, f.nights);
    if (phase === "after") {
        const [first, ...rest] = f.payments;
        if (first) return { text: `Settle up: ${first.from} pays ${first.to} ${money(first.amount, f.currency)}${rest.length ? ` and ${plural(rest.length, "more payment")}` : ""}`, tab: "money" };
        const c = f.closing;
        if (f.people > 1 && c.state === "open" && c.unassigned) return { text: `Say who paid for ${plural(c.unassigned, "expense")}`, tab: "money" };
        if (f.people > 1 && c.state === "waiting") return { text: `Settle up: ${plural(c.unconfirmed, "payment")} to confirm`, tab: "money", anchor: SETTLE_ANCHOR };
        if (f.people > 1 && c.state === "settled") return { text: "Settled: download the final split", tab: "money", anchor: SETTLE_ANCHOR };
        return f.expenses > 0 ? { text: "See your trip recap", tab: "money" } : { text: "Add what you spent to see the recap", tab: "money" };
    }
    if (phase === "during") {
        const day = Math.round((Date.parse(f.today) - Date.parse(f.startDate)) / 86_400_000) + 1;
        if (f.spentToday === 0) return { text: `Day ${day} of ${f.nights + 1}: add what you spend today`, tab: "money" };
        return { text: `Day ${day} of ${f.nights + 1}: ${money(f.spentToday, f.currency)} spent today`, tab: "plan" };
    }
    // the traveler's own ticks live in their browser, so the head points only at what the app can tell is done
    const todo = checklist(f).find((i) => isOpen(i) && !i.checks);
    if (todo) return { text: todo.title, tab: todo.tab, ...(todo.anchor ? { anchor: todo.anchor } : {}) };
    if (!f.startDate) return null;
    const days = Math.round((Date.parse(f.startDate) - Date.parse(f.today)) / 86_400_000);
    return { text: days === 1 ? "Ready to go: the trip starts tomorrow" : `Ready to go: the trip starts in ${days} days`, tab: "prepare" };
}
