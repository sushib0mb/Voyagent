import { cityLegs, isMultiCity, splitDraft } from "./cities";
import { addDays } from "./time";
import type { Category } from "./money";
import type { Draft, Intake, Pace, Registry, TravelerAsk } from "./types";

// what the traveler's own saved trips show about them, for the planner's next trip and the profile page. pure and
// free: no model call, only counts over what the app already keeps on each trip. a removed sight is in the trip's
// `rejected` list (the remove button, MCP remove_stop, "leave it out" when running late), a sight the traveler
// chose themselves carries `by: "traveler"` (MCP add_stop and move_to_day, the re-plan's "keep on its day"; the
// planner's own must-sees do not count), what they said in their own words is in `asks` (typed changes on the
// website, the reason an agent passes with an MCP edit), a late start or a slower day is a day setting, and a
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

// what a traveler asks for in words (the trip form's interests, a typed change, the reason an agent passed), sorted
// into the same kinds of place as above plus a few that are not places, so it adds up with what they did instead of
// being repeated back. read clause by clause: "skip the churches, more museums" is one less and one more
const TOPICS: [RegExp, string][] = [
    [/museum|galler|\bart\b|\barts\b|exhibit/, "museums and galleries"],
    [/church|temple|shrine|cathedral|mosque|monaster|pagoda/, "churches, temples and shrines"],
    [/\bparks?\b|garden|nature|hik(e|ing)|beach|outdoor|lake|mountain/, "parks and gardens"],
    [/market|shop|mall|boutique|souvenir/, "markets and shopping streets"],
    [/histor|heritage|castle|palace|ancient|ruins|old town/, "historic sites"],
    [/\bzoos?\b|aquarium|theme park|\bkids?\b|child|family/, "zoos, aquariums and theme parks"],
    [/\bviews?\b|skyline|observation|lookout|rooftop/, "viewpoints"],
    [/landmark|monument|architect|famous|iconic/, "landmarks"],
    [/food|\beat|restaurant|cuisine|ramen|sushi|dining|caf(e|é)|coffee|bakery|dessert|street food/, "food"],
    [/nightlife|\bbars?\b|club|cocktail|\bpubs?\b|live music/, "nightlife"],
];
const LESS = /\b(no|not|skip|skipping|fewer|less|avoid|enough|without|too many|too much|don'?t|never|instead of)\b/;

export interface TopicCount {
    topic: string;
    // how many requests mentioned it
    count: number;
}

// the topics a piece of the traveler's own words asks for more of, and less of
export function topicsOf(text: string): { more: string[]; less: string[] } {
    const more = new Set<string>();
    const less = new Set<string>();
    for (const clause of text.toLowerCase().split(/[,;.!?]|\band\b|\bbut\b|\bthen\b/)) {
        const found = TOPICS.filter(([re]) => re.test(clause)).map(([, t]) => t);
        for (const t of found) (LESS.test(clause) ? less : more).add(t);
    }
    for (const t of less) more.delete(t);
    return { more: [...more], less: [...less] };
}

export interface GroupCount {
    group: string;
    // sights of this kind on the trips' plans, removed or left out by the traveler, and chosen by the traveler
    // themselves (added, pinned to a day, kept when a day ran late; `by: "traveler"`), not the planner's must-sees
    planned: number;
    removed: number;
    chosen: number;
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
    // what the traveler said about their trips in their own words, newest first, with the trip it was about
    asks: (TravelerAsk & { trip: string })[];
    // those words and the trips' interests, sorted into kinds of thing: asked for, and asked for less of
    topics: { more: TopicCount[]; less: TopicCount[] };
    // the few words the Profile page's summary shows
    summary: { likes: string[]; skips: string[]; habits: string[] };
}

const NAME_MAX = 12;
// the traveler's own words the planner reads, newest first (the page shows them as topics)
const ASKS_MAX = 5;
// asks kept per trip, oldest dropped first
export const TRIP_ASKS_MAX = 20;

// a trip state with something the traveler said added; blank text changes nothing
export function withAsk<S extends { asks?: TravelerAsk[] }>(state: S, text: string | undefined, via: TravelerAsk["via"], date: string): S {
    const said = text?.trim().replace(/\s+/g, " ").slice(0, 300);
    if (!said) return state;
    return { ...state, asks: [...(state.asks ?? []), { date, text: said, via }].slice(-TRIP_ASKS_MAX) };
}
const PACE_RANK: Record<Pace, number> = { relaxed: 0, normal: 1, packed: 2 };
const hhmm = (s?: string) => (s ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)) : NaN);
const most = <T extends string>(xs: T[]): [T, number] | undefined => {
    const counts = new Map<T, number>();
    for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
};
const cityKey = (destination: string) => destination.split(",")[0].trim().toLowerCase();
// every city a trip goes to (a trip of several cities, lib/cities.ts), each once
const citiesOf = (intake: Intake) => [...new Set(cityLegs(intake).map((l) => cityKey(l.destination)))];

export function buildProfile(trips: PastTrip[], today: string): TravelerProfile {
    // only trips with a plan teach anything; an agent's empty start_trip does not
    const used = trips.filter((t) => t.draft?.days?.length);
    const groups = new Map<string, GroupCount & { tripIds: Set<string> }>();
    const count = (group: string | undefined, tripId: string, key: "planned" | "removed" | "chosen") => {
        if (!group) return;
        const g = groups.get(group) ?? { group, planned: 0, removed: 0, chosen: 0, trips: 0, tripIds: new Set<string>() };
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
    const asks: TravelerProfile["asks"] = [];

    for (const t of used) {
        const state = t.draft.state;
        const kindOf = (id: string) => t.registry[id]?.kind ?? "";
        const onPlan = new Set(t.draft.days.flatMap((d) => d.stops.filter((s) => !s.meal).map((s) => s.place_id)));
        for (const id of onPlan) count(groupOf(kindOf(id)), t.id, "planned");
        for (const id of state?.rejected ?? []) if (!onPlan.has(id)) count(groupOf(kindOf(id)), t.id, "removed");
        for (const i of state?.list.items ?? []) if (!i.meal && i.by === "traveler") count(groupOf(kindOf(i.place_id)), t.id, "chosen");
        for (const a of state?.asks ?? []) asks.push({ ...a, trip: t.title });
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
            // each place under the city it was visited in: Florence's sights are not Rome's
            const parts = isMultiCity(t.intake) ? splitDraft(t.draft, t.intake, t.registry ?? {}) : [t.draft];
            const legs = cityLegs(t.intake);
            for (const [k, part] of parts.entries()) {
                const city = cityKey(legs[k]?.destination ?? t.intake.destination);
                const ids = new Set(part.days.flatMap((d) => d.stops.map((s) => s.place_id)).filter((id) => onPlan.has(id)));
                const names = [...ids].map((id) => t.registry[id]?.name).filter((n): n is string => !!n);
                if (names.length) visited[city] = [...new Set([...(visited[city] ?? []), ...names])];
            }
        }
    }

    const list: GroupCount[] = [...groups.values()].map(({ tripIds, ...g }) => ({ ...g, trips: tripIds.size })).sort((a, b) => b.removed + b.chosen - (a.removed + a.chosen));
    // a dislike: removed at least twice, and at least as often as kept on the plan
    const dislikes = list.filter((g) => g.removed >= 2 && g.removed >= g.planned).map((g) => g.group);
    // a like: chosen by the traveler at least twice and removed less often than chosen
    const likes = list.filter((g) => g.chosen >= 2 && g.removed < g.chosen && !dislikes.includes(g.group)).map((g) => g.group);

    const lines: string[] = [];
    const n = used.length;
    asks.sort((a, b) => b.date.localeCompare(a.date));
    const said = countTopics([...used.map((t) => t.intake.interests), ...asks.map((a) => a.text)]);
    // what they do outweighs a word on an old form: a kind they keep removing is not also "asked for"
    const topics = { ...said, more: said.more.filter((t) => !dislikes.includes(t.topic)) };
    const habits: string[] = [];
    const empty = { trips: 0, groups: list, likes, dislikes, lines, visited, asks, topics, summary: { likes: [], skips: [], habits } };
    if (!n) return empty;
    const from = (g: GroupCount, key: "removed" | "chosen") => `${g[key]} across ${g.trips} trip${g.trips === 1 ? "" : "s"}`;
    for (const d of dislikes) {
        const g = list.find((x) => x.group === d)!;
        lines.push(`Tends to skip ${d}: removed ${from(g, "removed")}, kept ${g.planned}.`);
    }
    for (const l of likes) {
        const g = list.find((x) => x.group === l)!;
        lines.push(`Makes a point of ${l}: added, moved or kept ${from(g, "chosen")}.`);
    }
    // semicolons, since the kinds have commas and "and" of their own ("churches, temples and shrines")
    if (topics.more.length) lines.push(`Asks for: ${topics.more.slice(0, TOPICS_MAX).map((t) => t.topic).join("; ")}.`);
    if (topics.less.length) lines.push(`Has asked for less of: ${topics.less.slice(0, TOPICS_MAX).map((t) => t.topic).join("; ")}.`);
    const pace = most(used.map((t) => t.intake.pace as Pace));
    if (n >= 2 && pace && pace[1] / n >= 0.6) {
        lines.push(`Usually asks for a ${pace[0]} pace (${pace[1]} of ${n} trips).`);
        habits.push(`${pace[0]} pace`);
    }
    if (slower >= 2) {
        lines.push(`Slowed ${slower} days down after planning: plan a little lighter than the pace asked for.`);
        habits.push("lighter days");
    }
    if (lateStarts >= 2) {
        lines.push(`Started ${lateStarts} days at 10:00 or later: avoid early first stops.`);
        habits.push("late starts");
    }
    if (earlyEnds >= 2) {
        lines.push(`Ended ${earlyEnds} days by 18:00: keep evenings light.`);
        habits.push("early evenings");
    }
    if (runningLate >= 2 || (runningLate >= 1 && days <= 7)) {
        lines.push(`Ran late and re-planned ${runningLate} day${runningLate === 1 ? "" : "s"}: leave some slack between stops.`);
        habits.push("needs slack between stops");
    }
    const around = most(used.map((t) => t.intake.getAround));
    if (n >= 2 && around && around[1] === n) lines.push(`Gets around by ${around[0] === "mix" ? "transit and car" : around[0]} on every trip.`);
    if (spentTotal > 0 && shopping / spentTotal >= 0.25) lines.push(`Spends a good share on shopping (${Math.round((shopping / spentTotal) * 100)}% of recorded spending).`);
    // the summary: what they do first, then what they say; a kind they skip is never also listed as liked
    const skips = unique([...dislikes, ...topics.less.map((t) => t.topic)]);
    const liked = unique([...likes, ...topics.more.map((t) => t.topic)]).filter((t) => !skips.includes(t));
    return { ...empty, trips: n, summary: { likes: liked.slice(0, SUMMARY_MAX), skips: skips.slice(0, SUMMARY_MAX), habits: habits.slice(0, SUMMARY_MAX) } };
}

const TOPICS_MAX = 4;
const SUMMARY_MAX = 3;
const unique = (xs: string[]) => [...new Set(xs)];

// each topic once per piece of text, most asked first
function countTopics(texts: string[]): { more: TopicCount[]; less: TopicCount[] } {
    const more = new Map<string, number>();
    const less = new Map<string, number>();
    for (const text of texts) {
        const t = topicsOf(text);
        for (const x of t.more) more.set(x, (more.get(x) ?? 0) + 1);
        for (const x of t.less) less.set(x, (less.get(x) ?? 0) + 1);
    }
    // a topic asked for and against lands on the side asked more often; a tie goes to less, usually the later correction
    for (const [t, n] of less) if ((more.get(t) ?? 0) > n) less.delete(t);
    for (const t of less.keys()) more.delete(t);
    const sorted = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([topic, count]) => ({ topic, count }));
    return { more: sorted(more), less: sorted(less) };
}

// what the planner reads with a new trip request: the profile as background that the trip's own request overrides,
// and the sights already seen on an earlier trip to the same place. empty when there is nothing worth saying
export function profileText(profile: TravelerProfile, intake: Intake): string {
    // every city of the new trip: a Rome → Florence trip hears about both
    const seen = [...new Set(citiesOf(intake).flatMap((c) => profile.visited[c] ?? []))];
    if (!profile.lines.length && !seen.length) return "";
    const parts = [
        `What this traveler's ${profile.trips} earlier trip${profile.trips === 1 ? "" : "s"} with Voyagent show (background only; where this trip's request says otherwise, the request wins):`,
        ...profile.lines.map((l) => `- ${l}`),
    ];
    // the words themselves too: the topics above miss things like "mornings are slow for us"
    if (profile.asks.length) parts.push(`- In their own words, latest first: ${profile.asks.slice(0, ASKS_MAX).map((a) => `"${a.text}"`).join("; ")}.`);
    if (seen.length) parts.push(`- Already visited on an earlier trip here (prefer new places unless the request asks for these): ${seen.slice(0, NAME_MAX).join(", ")}${seen.length > NAME_MAX ? ", ..." : ""}.`);
    return parts.join("\n");
}
