import { addDays } from "./time";
import type { Category } from "./money";
import type { Draft, Intake, Pace, Registry } from "./types";

// what the traveler's own saved trips show about them, for the planner's next trip and the profile page. pure and
// free: no model call, only counts over what the app already keeps on each trip. a removed sight is in the trip's
// `rejected` list (the remove button, MCP remove_stop, "leave it out" when running late), a sight the traveler
// fought for is a must-see (the re-plan's "keep on its day"), a late start or a slower day is a day setting, and a
// day re-planned for running late keeps the stops already made (`done`). a line is only written when several trips
// or places agree, so one odd removal never becomes "dislikes museums"

export interface PastTrip {
    id: string;
    title: string;
    intake: Intake;
    draft: Draft;
    registry: Registry;
    // what was spent, by category (in the trip's own currency; only shares are compared)
    spent?: Partial<Record<Category, number>>;
}

// kinds of place grouped the way a traveler would say them
const GROUPS: [RegExp, string][] = [
    [/^(tourism=(museum|gallery)|amenity=arts_centre)$/, "museums and galleries"],
    [/^amenity=place_of_worship$|^building=(church|cathedral|temple|shrine|mosque)$/, "churches, temples and shrines"],
    [/^leisure=(park|garden|nature_reserve)$|^natural=/, "parks and gardens"],
    [/^amenity=marketplace$|^shop=(mall|department_store)$/, "markets and shopping streets"],
    [/^historic=/, "historic sites"],
    [/^tourism=(zoo|aquarium|theme_park)$/, "zoos, aquariums and theme parks"],
    [/^tourism=viewpoint$/, "viewpoints"],
    [/^tourism=attraction$/, "landmarks"],
];
export const groupOf = (kind: string) => GROUPS.find(([re]) => re.test(kind))?.[1];

export interface GroupCount {
    group: string;
    // sights of this kind on the trips' plans, removed or left out by the traveler, and held as must-sees
    planned: number;
    removed: number;
    must: number;
    trips: number;
}

export interface TravelerProfile {
    // trips it was learned from
    trips: number;
    groups: GroupCount[];
    likes: string[];
    dislikes: string[];
    // the plain lines: what the profile page shows and the planner reads
    lines: string[];
    // sights already visited, per destination (lower case), from trips that are over: a trip back there can skip them
    visited: Record<string, string[]>;
}

const NAME_MAX = 12;
const PACE_RANK: Record<Pace, number> = { relaxed: 0, normal: 1, packed: 2 };
const hhmm = (s?: string) => (s ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)) : NaN);
const most = <T extends string>(xs: T[]): [T, number] | undefined => {
    const counts = new Map<T, number>();
    for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
};
const cityOf = (intake: Intake) => intake.destination.split(",")[0].trim().toLowerCase();

export function buildProfile(trips: PastTrip[], today: string): TravelerProfile {
    // only trips with a plan teach anything; an agent's empty start_trip does not
    const used = trips.filter((t) => t.draft?.days?.length);
    const groups = new Map<string, GroupCount & { tripIds: Set<string> }>();
    const count = (group: string | undefined, tripId: string, key: "planned" | "removed" | "must") => {
        if (!group) return;
        const g = groups.get(group) ?? { group, planned: 0, removed: 0, must: 0, trips: 0, tripIds: new Set<string>() };
        g[key]++;
        g.tripIds.add(tripId);
        groups.set(group, g);
    };
    let lateStarts = 0;
    let slower = 0;
    let earlyEnds = 0;
    let runningLate = 0;
    let days = 0;
    let shopping = 0;
    let spentTotal = 0;
    const visited: Record<string, string[]> = {};

    for (const t of used) {
        const state = t.draft.state;
        const kindOf = (id: string) => t.registry[id]?.kind ?? "";
        const onPlan = new Set(t.draft.days.flatMap((d) => d.stops.filter((s) => !s.meal).map((s) => s.place_id)));
        for (const id of onPlan) count(groupOf(kindOf(id)), t.id, "planned");
        for (const id of state?.rejected ?? []) if (!onPlan.has(id)) count(groupOf(kindOf(id)), t.id, "removed");
        for (const i of state?.list.items ?? []) if (!i.meal && i.priority === "must") count(groupOf(kindOf(i.place_id)), t.id, "must");
        days += t.draft.days.length;
        for (const d of state?.list.days ?? []) {
            // a day re-planned for running late: the stops already made are kept as they happened
            if (d.done?.length && d.from) {
                runningLate++;
                continue;
            }
            if (hhmm(d.start) >= 10 * 60) lateStarts++;
            if (hhmm(d.end) <= 18 * 60) earlyEnds++;
            if (d.pace && PACE_RANK[d.pace] < PACE_RANK[t.intake.pace]) slower++;
        }
        const spent = Object.values(t.spent ?? {}).reduce((a, n) => a + (n ?? 0), 0);
        if (spent > 0) {
            spentTotal += spent;
            shopping += t.spent?.shopping ?? 0;
        }
        // a trip that is over: what it visited, for a trip back to the same place
        if (addDays(t.intake.startDate, t.intake.nights) < today) {
            const city = cityOf(t.intake);
            const names = [...onPlan].map((id) => t.registry[id]?.name).filter((n): n is string => !!n);
            visited[city] = [...new Set([...(visited[city] ?? []), ...names])];
        }
    }

    const list: GroupCount[] = [...groups.values()].map(({ tripIds, ...g }) => ({ ...g, trips: tripIds.size })).sort((a, b) => b.removed + b.must - (a.removed + a.must));
    // a dislike: removed at least twice, and at least as often as kept on the plan
    const dislikes = list.filter((g) => g.removed >= 2 && g.removed >= g.planned).map((g) => g.group);
    // a like: held as a must-see at least twice and never removed more than kept
    const likes = list.filter((g) => g.must >= 2 && g.removed < g.must && !dislikes.includes(g.group)).map((g) => g.group);

    const lines: string[] = [];
    const n = used.length;
    if (!n) return { trips: 0, groups: list, likes, dislikes, lines, visited };
    const from = (g: GroupCount, key: "removed" | "must") => `${g[key]} across ${g.trips} trip${g.trips === 1 ? "" : "s"}`;
    for (const d of dislikes) {
        const g = list.find((x) => x.group === d)!;
        lines.push(`Tends to skip ${d}: removed ${from(g, "removed")}, kept ${g.planned}.`);
    }
    for (const l of likes) {
        const g = list.find((x) => x.group === l)!;
        lines.push(`Makes a point of ${l}: kept as must-sees ${from(g, "must")}.`);
    }
    const pace = most(used.map((t) => t.intake.pace as Pace));
    if (n >= 2 && pace && pace[1] / n >= 0.6) lines.push(`Usually asks for a ${pace[0]} pace (${pace[1]} of ${n} trips).`);
    if (slower >= 2) lines.push(`Slowed ${slower} days down after planning: plan a little lighter than the pace asked for.`);
    if (lateStarts >= 2) lines.push(`Started ${lateStarts} days at 10:00 or later: avoid early first stops.`);
    if (earlyEnds >= 2) lines.push(`Ended ${earlyEnds} days by 18:00: keep evenings light.`);
    if (runningLate >= 2 || (runningLate >= 1 && days <= 7)) lines.push(`Ran late and re-planned ${runningLate} day${runningLate === 1 ? "" : "s"}: leave some slack between stops.`);
    const around = most(used.map((t) => t.intake.getAround));
    if (n >= 2 && around && around[1] === n) lines.push(`Gets around by ${around[0] === "mix" ? "transit and car" : around[0]} on every trip.`);
    if (spentTotal > 0 && shopping / spentTotal >= 0.25) lines.push(`Spends a good share on shopping (${Math.round((shopping / spentTotal) * 100)}% of recorded spending).`);
    const interests = [...new Set(used.map((t) => t.intake.interests.trim()).filter(Boolean))].slice(0, 3);
    if (interests.length) lines.push(`Has asked for: ${interests.map((i) => `"${i}"`).join("; ")}.`);
    return { trips: n, groups: list, likes, dislikes, lines, visited };
}

// what the planner reads with a new trip request: the profile as background that the trip's own request overrides,
// and the sights already seen on an earlier trip to the same place. empty when there is nothing worth saying
export function profileText(profile: TravelerProfile, intake: Intake): string {
    const seen = profile.visited[cityOf(intake)] ?? [];
    if (!profile.lines.length && !seen.length) return "";
    const parts = [
        `What this traveler's ${profile.trips} earlier trip${profile.trips === 1 ? "" : "s"} with Voyagent show (background only; where this trip's request says otherwise, the request wins):`,
        ...profile.lines.map((l) => `- ${l}`),
    ];
    if (seen.length) parts.push(`- Already visited on an earlier trip here (prefer new places unless the request asks for these): ${seen.slice(0, NAME_MAX).join(", ")}${seen.length > NAME_MAX ? ", ..." : ""}.`);
    return parts.join("\n");
}
