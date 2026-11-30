import fs from "fs";
import path from "path";
import { addDays } from "../lib/time";
import type { Built } from "../lib/trip";
import type { Intake, Registry, Shortlist, TripState } from "../lib/types";
import { revise, standIn } from "./standIn";

// scripted revisions on each saved trip, made the way the planner's edit_trip tool makes them, then checked:
// did the request happen, did anything else move, did restaurants survive. no claude call: npm run bench:revisions

const DIR = path.join(process.cwd(), "bench");
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : undefined;
const TASTE = { mealCost: { lunch: 15, dinner: 30 } };

interface Trip {
    name: string;
    intake: Intake;
    list: Shortlist;
    registry: Registry;
}

const sightsOn = (b: Built, date: string) => (b.draft.days.find((d) => d.date === date)?.stops ?? []).filter((s) => !s.meal).map((s) => s.place_id);
const dayOf = (b: Built) => new Map(b.draft.days.flatMap((d) => d.stops.filter((s) => !s.meal).map((s) => [s.place_id, d.date] as const)));
const lost = (b: Built) => b.evaluation.days.flatMap((d) => d.stops).filter((s) => /^(Lunch|Dinner) near /.test(s.name)).length;
const errors = (b: Built) => b.evaluation.issues.filter((i) => i.level === "error").map((i) => `${i.code} ${i.day ?? ""}`);

interface Revision {
    name: string;
    edit: (s: TripState, b: Built, dates: string[]) => TripState;
    // whether the request happened, and the sights the request itself moves, which are not counted as collateral
    check: (after: Built, before: Built, dates: string[]) => { ok: boolean; expected: Set<string> };
}

const pin = (s: TripState, ids: string[], date: string): TripState => ({ ...s, list: { ...s.list, items: s.list.items.map((i) => (ids.includes(i.place_id) && !i.meal ? { ...i, day: date } : i)) } });

const REVISIONS: Revision[] = [
    {
        name: "swap days 2 and 3",
        edit: (s, b, dates) => pin(pin(s, sightsOn(b, dates[1]), dates[2]), sightsOn(b, dates[2]), dates[1]),
        check: (after, before, dates) => {
            const a = sightsOn(before, dates[1]);
            const c = sightsOn(before, dates[2]);
            const now = dayOf(after);
            // a spare may be left out when its new day is shorter, a must-see has to move
            const nice = new Set(before.state.list.items.filter((i) => i.priority === "nice").map((i) => i.place_id));
            const moved = (id: string, to: string) => now.get(id) === to || (nice.has(id) && !now.has(id));
            return { ok: a.every((id) => moved(id, dates[2])) && c.every((id) => moved(id, dates[1])), expected: new Set([...a, ...c]) };
        },
    },
    {
        name: "remove a sight on day 2",
        edit: (s, b, dates) => {
            const id = sightsOn(b, dates[1])[0];
            return { ...s, list: { ...s.list, items: s.list.items.filter((i) => i.meal || i.place_id !== id) } };
        },
        check: (after, before, dates) => {
            const id = sightsOn(before, dates[1])[0];
            return { ok: !dayOf(after).has(id), expected: new Set([id]) };
        },
    },
    {
        name: "free afternoon on day 2",
        edit: (s, b, dates) => ({ ...s, list: { ...s.list, days: [...(s.list.days ?? []), { date: dates[1], end: "15:00" }] } }),
        check: (after, before, dates) => {
            const day = after.evaluation.days.find((d) => d.date === dates[1]);
            const back = day?.legs.at(-1)?.arriveMin ?? 0;
            return { ok: back <= 15 * 60 + 15, expected: new Set(sightsOn(before, dates[1])) };
        },
    },
    {
        name: "nothing from day 1 on day 2's date",
        edit: (s, b, dates) => {
            const ids = sightsOn(b, dates[0]);
            return { ...s, list: { ...s.list, items: s.list.items.map((i) => (ids.includes(i.place_id) ? { ...i, not_days: [dates[1]] } : i)) } };
        },
        check: (after, before, dates) => {
            const ids = sightsOn(before, dates[0]);
            const now = dayOf(after);
            return { ok: ids.every((id) => now.get(id) !== dates[1]), expected: new Set<string>() };
        },
    },
    {
        name: "change day 1 dinner",
        edit: (s, b, dates) => {
            const gone = s.meals.filter((m) => m.date === dates[0] && m.kind === "dinner");
            return { ...s, meals: s.meals.filter((m) => !gone.includes(m)), rejected: [...(s.rejected ?? []), ...gone.map((m) => m.place_id)] };
        },
        check: (after, before, dates) => {
            const was = before.state.meals.find((m) => m.date === dates[0] && m.kind === "dinner")?.place_id;
            const now = after.state.meals.find((m) => m.date === dates[0] && m.kind === "dinner")?.place_id;
            return { ok: !!now && now !== was, expected: new Set<string>() };
        },
    },
];

async function main() {
    const trips: Trip[] = fs
        .readdirSync(path.join(DIR, "trips"))
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(fs.readFileSync(path.join(DIR, "trips", f), "utf8")) as Trip)
        .filter((t) => !only || t.name === only);
    let passed = 0;
    let total = 0;
    for (const trip of trips) {
        const registry = structuredClone(trip.registry);
        const before = await standIn(trip.intake, trip.list, registry, TASTE);
        const dates = Array.from({ length: trip.intake.nights + 1 }, (_, i) => addDays(trip.intake.startDate, i));
        const was = dayOf(before);
        for (const r of REVISIONS) {
            const after = await revise(trip.intake, before, registry, (s) => r.edit(s, before, dates));
            const { ok, expected } = r.check(after, before, dates);
            const now = dayOf(after);
            // sights that changed day although the request did not ask for it
            const moved = [...was].filter(([id, d]) => !expected.has(id) && now.has(id) && now.get(id) !== d).length;
            // restaurants kept on days the request did not touch
            const kept = before.state.meals.filter((m) => after.state.meals.some((n) => n.place_id === m.place_id)).length;
            const errs = errors(after);
            const good = ok && errs.length === 0 && lost(after) === 0;
            passed += good ? 1 : 0;
            total++;
            console.log(
                `${good ? "pass" : "FAIL"} ${trip.name} / ${r.name}: request ${ok ? "done" : "NOT done"}, ${moved} other sights moved, ${kept} of ${before.state.meals.length} restaurants kept, ${lost(after)} meals without a restaurant${errs.length ? `, errors: ${errs.join(", ")}` : ""}`,
            );
        }
    }
    console.log(`\n${passed} of ${total} revisions passed`);
}

main();
