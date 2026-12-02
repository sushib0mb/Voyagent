import type { Draft, Registry } from "./types";

// what a rebuild changed, in plain lines an agent (or a person) can read: sights added, dropped or moved to
// another day, restaurants swapped, and the base. pure, so the MCP tools and tests share it

const nameOf = (draft: Draft, registry: Registry, id: string) => {
    for (const d of draft.days) for (const s of d.stops) if (s.place_id === id && s.name_en) return s.name_en;
    return registry[id]?.name ?? id;
};

// the days each sight is on, and each day's lunch and dinner
function placements(draft: Draft) {
    const sights = new Map<string, string[]>();
    const meals = new Map<string, string>();
    for (const d of draft.days)
        for (const s of d.stops) {
            if (s.meal) meals.set(`${d.date} ${s.meal}`, s.place_id);
            else if (!sights.get(s.place_id)?.includes(d.date)) sights.set(s.place_id, [...(sights.get(s.place_id) ?? []), d.date]);
        }
    return { sights, meals };
}

export function planChanges(before: Draft, after: Draft, registry: Registry): string[] {
    const out: string[] = [];
    if (before.hotel_place_id !== after.hotel_place_id) {
        out.push(`base: ${before.hotel_place_id ? nameOf(before, registry, before.hotel_place_id) : "none"} -> ${nameOf(after, registry, after.hotel_place_id)}`);
    }
    const a = placements(before);
    const b = placements(after);
    for (const [id, days] of b.sights) {
        const was = a.sights.get(id);
        if (!was) out.push(`added ${nameOf(after, registry, id)} on ${days.join(", ")}`);
        else if (was.join() !== days.join()) out.push(`moved ${nameOf(after, registry, id)} from ${was.join(", ")} to ${days.join(", ")}`);
    }
    for (const [id, days] of a.sights) if (!b.sights.has(id)) out.push(`dropped ${nameOf(before, registry, id)} (was on ${days.join(", ")})`);
    const slots = [...new Set([...a.meals.keys(), ...b.meals.keys()])].sort();
    for (const slot of slots) {
        const was = a.meals.get(slot);
        const now = b.meals.get(slot);
        if (was === now) continue;
        if (!now) out.push(`${slot}: no restaurant now (was ${nameOf(before, registry, was!)})`);
        else if (!was) out.push(`${slot}: ${nameOf(after, registry, now)}`);
        else out.push(`${slot}: ${nameOf(before, registry, was)} -> ${nameOf(after, registry, now)}`);
    }
    return out;
}
