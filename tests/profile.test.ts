import { describe, expect, it } from "vitest";
import { buildProfile, groupOf, profileText, topicsOf, withAsk, TRIP_ASKS_MAX, type PastTrip } from "@/lib/profile";
import type { DaySetting, ShortlistItem, TravelerAsk } from "@/lib/types";
import { draft, intake, place, registry, shortlist, MFA, GARDNER, OLD_STATE } from "./fixtures";

const CHURCH_A = place("church-a", "Old North Church", "amenity=place_of_worship", 42.3663, -71.0544);
const CHURCH_B = place("church-b", "Trinity Church", "amenity=place_of_worship", 42.3499, -71.0752);
const CHURCH_C = place("church-c", "Park Street Church", "amenity=place_of_worship", 42.3567, -71.062);
const PARK = place("park", "Public Garden", "leisure=park", 42.354, -71.07);

const item = (id: string, priority: "must" | "nice" = "nice", by?: "traveler"): ShortlistItem => ({ place_id: id, priority, duration_min: 60, cost_per_person: 0, ...(by ? { by } : {}) });

// a one-day trip: the sights on its plan, the shortlist they came from, what was removed and the day settings
function trip(id: string, over: { onPlan: string[]; items?: ShortlistItem[]; rejected?: string[]; days?: DaySetting[]; start?: string; pace?: "relaxed" | "normal" | "packed"; destination?: string; interests?: string; spent?: PastTrip["spent"]; asks?: TravelerAsk[] }): PastTrip {
    const start = over.start ?? "2026-06-01";
    const d = draft([{ date: start, stops: over.onPlan.map((p) => ({ place_id: p, duration_min: 60, cost_per_person: 0 })) }]);
    return {
        id,
        title: id,
        intake: intake({ startDate: start, nights: 0, pace: over.pace ?? "normal", destination: over.destination ?? "Boston", interests: over.interests ?? "" }),
        draft: { ...d, state: { list: shortlist({ items: over.items ?? over.onPlan.map((p) => item(p)), days: over.days }), meals: [], rejected: over.rejected, asks: over.asks } },
        registry: registry(CHURCH_A, CHURCH_B, CHURCH_C, PARK),
        spent: over.spent,
    };
}

describe("the traveler profile", () => {
    it("files a trip of several cities' sights under the city each was visited in", () => {
        // Boston, then a day in New York: the New York sight goes under New York, not Boston
        const NYC = place("met", "The Met", "tourism=museum", 40.7794, -73.9632);
        const days = draft([
            { date: "2026-06-01", stops: [{ place_id: MFA.id, duration_min: 60, cost_per_person: 0 }] },
            { date: "2026-06-02", stops: [{ place_id: NYC.id, duration_min: 60, cost_per_person: 0 }] },
            { date: "2026-06-03", stops: [{ place_id: NYC.id, duration_min: 60, cost_per_person: 0 }] },
        ]);
        const reg = { ...registry(NYC), HOTEL1: { ...NYC, id: "HOTEL1" }, CITY1: { ...NYC, id: "CITY1" } };
        const t: PastTrip = {
            id: "t",
            title: "t",
            intake: intake({
                destination: "Boston",
                startDate: "2026-06-01",
                nights: 2,
                moreCities: [{ destination: "New York", nights: 1, hotel: "", travel: "train", leaveFrom: "", leaveTime: "10:00", arriveAt: "", arriveTime: "14:00" }],
            }),
            draft: { ...days, days: days.days.map((d) => (d.date === "2026-06-02" ? { ...d, stops: [], moveAt: 0 } : d)) },
            registry: reg,
        };
        t.draft.days[0].stops.push({ place_id: GARDNER.id, duration_min: 60, cost_per_person: 0 });
        const p = buildProfile([t], "2026-12-02");
        expect(p.visited).toEqual({ boston: [MFA.name, GARDNER.name], "new york": [NYC.name] });
        // a new trip to New York hears about The Met; one to Boston only about Boston
        expect(profileText(p, intake({ destination: "New York" }))).toContain(NYC.name);
        expect(profileText(p, intake({ destination: "Boston" }))).not.toContain(NYC.name);
    });

    it("groups kinds of place the way a traveler says them", () => {
        expect(groupOf("tourism=museum")).toBe("museums and galleries");
        expect(groupOf("amenity=place_of_worship")).toBe("churches, temples and shrines");
        expect(groupOf("amenity=restaurant")).toBeUndefined();
    });

    it("learns a dislike from sights removed on more than one trip, and a like from places the traveler chose", () => {
        const p = buildProfile(
            [
                trip("t1", { onPlan: [MFA.id], items: [item(MFA.id, "must", "traveler")], rejected: [CHURCH_A.id, CHURCH_B.id] }),
                trip("t2", { onPlan: [GARDNER.id, CHURCH_C.id], items: [item(GARDNER.id, "must", "traveler"), item(CHURCH_C.id)], rejected: [CHURCH_A.id] }),
            ],
            "2026-12-02",
        );
        expect(p.trips).toBe(2);
        expect(p.dislikes).toEqual(["churches, temples and shrines"]);
        expect(p.likes).toEqual(["museums and galleries"]);
        expect(p.lines[0]).toBe("Tends to skip churches, temples and shrines: removed 3 across 2 trips, kept 1.");
        expect(p.lines[1]).toBe("Makes a point of museums and galleries: added, moved or kept 2 across 2 trips.");
    });

    it("says nothing from one odd removal", () => {
        const p = buildProfile([trip("t1", { onPlan: [MFA.id, CHURCH_B.id], rejected: [CHURCH_A.id] })], "2026-12-02");
        expect(p.dislikes).toEqual([]);
        expect(p.lines).toEqual([]);
    });

    it("reads habits from day settings, never counting a day re-planned for running late as a late start", () => {
        const late: DaySetting = { date: "2026-06-01", start: "10:30" };
        const replanned: DaySetting = { date: "2026-06-01", start: "12:55", from: MFA.id, done: [{ place_id: OLD_STATE.id, duration_min: 60, cost_per_person: 0 }] };
        const p = buildProfile(
            [
                trip("t1", { onPlan: [MFA.id], days: [late], pace: "relaxed" }),
                trip("t2", { onPlan: [MFA.id], days: [{ ...late, pace: "relaxed" }], pace: "relaxed" }),
                trip("t3", { onPlan: [MFA.id], days: [replanned], pace: "relaxed" }),
            ],
            "2026-12-02",
        );
        expect(p.lines).toContain("Usually asks for a relaxed pace (3 of 3 trips).");
        expect(p.lines).toContain("Started 2 days at 10:00 or later: avoid early first stops.");
        expect(p.lines).toContain("Ran late and re-planned 1 day: leave some slack between stops.");
        expect(p.lines).toContain("Gets around by transit on every trip.");
    });

    it("notices shopping, and sorts what the traveler asked for into kinds of thing", () => {
        const p = buildProfile([trip("t1", { onPlan: [MFA.id], interests: "food markets", spent: { shopping: 120, activity: 80, transport: 40 } })], "2026-12-02");
        expect(p.lines).toContain("Spends a good share on shopping (50% of recorded spending).");
        expect(p.lines).toContain("Asks for: markets and shopping streets; food.");
        expect(p.lines.join(" ")).not.toContain('"food markets"');
    });

    it("remembers what an ended trip visited, and tells the planner only for a trip back there", () => {
        const p = buildProfile([trip("past", { onPlan: [MFA.id, PARK.id], rejected: [CHURCH_A.id, CHURCH_B.id] }), trip("ahead", { onPlan: [GARDNER.id], start: "2027-03-01" })], "2026-12-02");
        expect(p.visited).toEqual({ boston: [MFA.name, PARK.name] });
        const boston = profileText(p, intake({ destination: "Boston, MA" }));
        expect(boston).toContain("Already visited on an earlier trip here");
        expect(boston).toContain(MFA.name);
        expect(boston).not.toContain(GARDNER.name);
        expect(boston.split("\n")[0]).toContain("the request wins");
        const tokyo = profileText(p, intake({ destination: "Tokyo" }));
        expect(tokyo).not.toContain("Already visited");
        expect(tokyo).toContain("Tends to skip churches");
    });

    it("is empty without planned trips", () => {
        const p = buildProfile([{ ...trip("empty", { onPlan: [] }), draft: draft([]) }], "2026-12-02");
        expect(p.trips).toBe(0);
        expect(profileText(p, intake())).toBe("");
    });
});

describe("the /dev past trips", () => {
    it("turn the Boston and Tokyo samples into trips the profile learns from", async () => {
        const { SAMPLES } = await import("@/lib/samplePlan");
        const { shiftWeeks } = await import("@/lib/sampleDates");
        const { withTravelerEdits } = await import("@/lib/devPastTrip");
        const trips: PastTrip[] = ["boston", "tokyo"].map((name, n) => {
            const s = shiftWeeks(withTravelerEdits(SAMPLES.find((x) => x.name === name)!, { text: `${name} ask`, via: "web" }), -60 - n * 10);
            return { id: name, title: name, intake: s.intake, draft: s.draft, registry: s.registry };
        });
        const p = buildProfile(trips, "2026-12-02");
        expect(p.dislikes).toContain("churches, temples and shrines");
        expect(p.likes).toContain("museums and galleries");
        expect(p.lines).toContain("Started 2 days at 10:00 or later: avoid early first stops.");
        expect(p.lines).toContain("Slowed 2 days down after planning: plan a little lighter than the pace asked for.");
        expect(Object.keys(p.visited).length).toBe(2);
        expect(p.asks.map((a) => a.text)).toEqual(["boston ask", "tokyo ask"]);
        for (const t of trips) expect(t.draft.days.flatMap((d) => d.stops).some((s) => groupOf(t.registry[s.place_id]?.kind ?? "") === "churches, temples and shrines")).toBe(false);
    });
});

describe("what counts as the traveler's own", () => {
    it("ignores the planner's must-sees: only places the traveler chose make a like", () => {
        const planner = buildProfile([trip("t1", { onPlan: [MFA.id], items: [item(MFA.id, "must")] }), trip("t2", { onPlan: [GARDNER.id], items: [item(GARDNER.id, "must")] })], "2026-12-02");
        expect(planner.likes).toEqual([]);
        expect(planner.groups.find((g) => g.group === "museums and galleries")).toMatchObject({ planned: 2, chosen: 0 });
    });

    it("keeps what the traveler said, newest first, and tells the planner", () => {
        const p = buildProfile(
            [
                trip("t1", { onPlan: [MFA.id], asks: [{ date: "2026-05-01", text: "fewer churches please", via: "web" }] }),
                trip("t2", { onPlan: [GARDNER.id], asks: [{ date: "2026-06-01", text: "we love markets", via: "agent" }] }),
            ],
            "2026-12-02",
        );
        expect(p.asks.map((a) => [a.text, a.trip])).toEqual([["we love markets", "t2"], ["fewer churches please", "t1"]]);
        expect(p.lines).toContain("Asks for: markets and shopping streets.");
        expect(p.lines).toContain("Has asked for less of: churches, temples and shrines.");
        // the page shows topics; the planner also reads the words themselves
        expect(p.lines.join(" ")).not.toContain("we love markets");
        expect(profileText(p, intake())).toContain('In their own words, latest first: "we love markets"; "fewer churches please".');
    });

    it("adds an ask to a trip state, skipping blanks and keeping only the latest", () => {
        const state = { asks: [] as TravelerAsk[] };
        expect(withAsk(state, "  ", "web", "2026-12-02")).toBe(state);
        let s = state;
        for (let i = 0; i < TRIP_ASKS_MAX + 3; i++) s = withAsk(s, ` ask   ${i} `, "agent", "2026-12-02");
        expect(s.asks).toHaveLength(TRIP_ASKS_MAX);
        expect(s.asks.at(-1)).toEqual({ date: "2026-12-02", text: `ask ${TRIP_ASKS_MAX + 2}`, via: "agent" });
    });
});

describe("what the traveler asks for, as topics", () => {
    it("reads each clause for more or less", () => {
        expect(topicsOf("temples, museums, food")).toEqual({ more: ["churches, temples and shrines", "museums and galleries", "food"], less: [] });
        expect(topicsOf("skip the churches, more museums instead")).toEqual({ more: ["museums and galleries"], less: ["churches, temples and shrines"] });
        expect(topicsOf("we have seen enough shrines, and mornings are slow for us")).toEqual({ more: [], less: ["churches, temples and shrines"] });
        expect(topicsOf("museums, shopping, and highly rated food")).toEqual({ more: ["museums and galleries", "markets and shopping streets", "food"], less: [] });
        expect(topicsOf("mornings are slow")).toEqual({ more: [], less: [] });
    });

    it("sums up in a few words: likes from what they did and said, never one they skip", () => {
        const p = buildProfile(
            [
                trip("t1", { onPlan: [MFA.id], items: [item(MFA.id, "must", "traveler")], rejected: [CHURCH_A.id, CHURCH_B.id], interests: "temples and food", days: [{ date: "2026-06-01", start: "10:30" }] }),
                trip("t2", { onPlan: [GARDNER.id], items: [item(GARDNER.id, "must", "traveler")], rejected: [CHURCH_C.id], interests: "museums", days: [{ date: "2026-06-01", start: "11:00" }] }),
            ],
            "2026-12-02",
        );
        // "temples" on the form, then two churches removed: a skip, and not also asked for
        expect(p.topics.more.map((x) => x.topic)).not.toContain("churches, temples and shrines");
        expect(p.summary).toEqual({ likes: ["museums and galleries", "food"], skips: ["churches, temples and shrines"], habits: ["normal pace", "late starts"] });
    });
});
