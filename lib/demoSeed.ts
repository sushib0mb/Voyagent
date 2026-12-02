import "server-only";
import { newInvite } from "./invites";
import { sampleSpending } from "./demoSpending";
import { settle } from "./settle";
import { shiftDays } from "./sampleDates";
import { ExpenseInputSchema, TripInputSchema, tripStore } from "./store";
import { supabaseAdmin } from "./supabase/server";
import type { Sample } from "./samplePlan";
import type { Evaluation } from "./types";

// the class demo's two accounts and their trips (DEMO.md), reset from /demo's Start demo or npm run demo:seed:
//   you (DEMO_EMAIL): Bangkok about three weeks ago, settled with your friend; Boston, on its second day today;
//   Las Vegas and San Francisco in about five weeks; and your friend's Paris trip, shared with you
//   your friend (DEMO_FRIEND_EMAIL): owns Paris, and is on Bangkok
// both accounts are made when missing, and every trip either owns is deleted first. the trips come checked against
// real transit already (lib/demoTrips.json, npx tsx demo/fixtures.ts), so a reset only writes rows. no claude

export interface DemoAccount {
    email: string;
    password: string;
    name: string;
}

export function demoAccounts(): { you: DemoAccount; friend: DemoAccount } | null {
    const env = (k: string) => process.env[k]?.trim() ?? "";
    const you = { email: env("DEMO_EMAIL"), password: env("DEMO_PASSWORD"), name: env("DEMO_NAME") || "Alex" };
    const friend = { email: env("DEMO_FRIEND_EMAIL"), password: env("DEMO_FRIEND_PASSWORD"), name: env("DEMO_FRIEND_NAME") || "Jordan" };
    if (!you.email || !you.password || !friend.email || !friend.password) return null;
    return { you, friend };
}

const DAY = 86400000;
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
// a move of about `days`, in whole weeks so weekdays and opening hours still fit
const weeks = (days: number) => Math.round(days / 7) * 7;

type Fixture = Sample & { evaluation: Evaluation };

export async function resetDemo(today: string, log: (line: string) => void = () => undefined): Promise<void> {
    const accounts = demoAccounts();
    if (!accounts) throw new Error("the demo is not set up on this server: DEMO_EMAIL, DEMO_PASSWORD, DEMO_FRIEND_EMAIL and DEMO_FRIEND_PASSWORD");
    const fixtures = (await import("./demoTrips.json")).default as unknown as Fixture[];
    const db = supabaseAdmin();
    const store = tripStore();

    // the account for an email, made (already confirmed) when missing; its password and name set from the settings
    async function account(a: DemoAccount) {
        const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
        if (error) throw error;
        const found = data.users.find((u) => u.email?.toLowerCase() === a.email.toLowerCase());
        const meta = { name: a.name, full_name: a.name };
        if (found) {
            const { error: e } = await db.auth.admin.updateUserById(found.id, { password: a.password, user_metadata: meta });
            if (e) throw e;
            return { id: found.id, name: a.name, email: a.email };
        }
        const { data: made, error: e } = await db.auth.admin.createUser({ email: a.email, password: a.password, email_confirm: true, user_metadata: meta });
        if (e || !made.user) throw e ?? new Error("the demo account was not created");
        log(`made the account for ${a.name}`);
        return { id: made.user.id, name: a.name, email: a.email };
    }

    const [me, pal] = await Promise.all([account(accounts.you), account(accounts.friend)]);
    log("accounts ready");
    const owned = await Promise.all([me, pal].map(async (u) => (await store.list(u.id)).filter((t) => t.role === "owner").map((t) => ({ user: u.id, id: t.id }))));
    await Promise.all(owned.flat().map((t) => store.remove(t.user, t.id)));
    log("old trips deleted");

    // a fixture moved by some days, its checked plan moved with it
    async function save(owner: { id: string }, name: string, target: (start: string, nights: number) => number) {
        const f = fixtures.find((x) => x.name === name)!;
        const days = target(f.intake.startDate, f.intake.nights);
        const moved = shiftDays(f, days);
        const evaluation: Evaluation = {
            ...f.evaluation,
            days: f.evaluation.days.map((d) => ({ ...d, date: shift(d.date, days) })),
            issues: f.evaluation.issues.map((i) => (i.day ? { ...i, day: shift(i.day, days) } : i)),
        };
        const plan = { intake: moved.intake, draft: moved.draft, evaluation };
        const saved = await store.create(owner.id, TripInputSchema.parse({ ...plan, registry: moved.registry }));
        log(`${f.intake.destination}: ${moved.intake.startDate}, ${f.intake.nights} nights`);
        return { id: saved.id, plan };
    }

    async function share(owner: { id: string }, tripId: string, guest: typeof me) {
        const inv = newInvite();
        await store.createInvite(owner.id, tripId, inv.hash, inv.expiresAt);
        await store.acceptInvite(guest, inv.hash);
    }

    async function spend(owner: typeof me, trip: Awaited<ReturnType<typeof save>>, opts: { upTo?: string; extra?: string; lump?: boolean } = {}) {
        let folks = await store.listPeople(owner, trip.id);
        if (opts.extra && folks.length < 2) folks = [...folks, await store.addPerson(owner, trip.id, opts.extra)];
        const spent = await Promise.all(sampleSpending(trip.plan, folks, opts.upTo, opts.lump).map((e) => store.createExpense(owner, trip.id, ExpenseInputSchema.parse(e))));
        return { folks, spent };
    }

    // the four trips are made side by side, each on its own

    // past: Bangkok, back about three weeks ago, everything paid back and confirmed. its spending comes one line per
    // kind (the stay, food, sights, rides), since it is only seen as settled
    async function bangkok() {
        const past = await save(me, "bangkok", (start, nights) => weeks(between(start, shift(today, -18 - nights))));
        await share(me, past.id, pal);
        const { folks, spent } = await spend(me, past, { lump: true });
        const currency = past.plan.intake.currency;
        const who = (pid: string) => [me, pal].find((u) => u.id === folks.find((p) => p.id === pid)?.userId) ?? me;
        for (const t of settle(folks, spent, currency).transfers) {
            const paid = await store.recordPayment(who(t.from), past.id, { from: t.from, to: t.to, amount: t.amount, currency });
            await store.confirmPayment(who(t.to), past.id, paid.id);
        }
    }

    // now: Boston, today its second day, in whole weeks when today can still fall inside the trip, spending so far
    // shared with Sam
    async function boston() {
        const now = await save(me, "boston", (start, nights) => {
            const move = between(start, shift(today, -1));
            for (let j = 0; j > -(nights - 1); j--) if ((move + j) % 7 === 0) return move + j;
            return move;
        });
        await spend(me, now, { upTo: today, extra: "Sam" });
    }

    // ahead: Las Vegas and San Francisco in about five weeks
    const vegas = () => save(me, "vegas-sf", (start) => weeks(between(start, shift(today, 35))));

    // shared with you: your friend's Paris trip in about three weeks, the hotel deposit already paid
    async function paris() {
        const theirs = await save(pal, "paris", (start) => weeks(between(start, shift(today, 21))));
        await share(pal, theirs.id, me);
        const people = await store.listPeople(pal, theirs.id);
        const deposit = { amount: 380, currency: theirs.plan.intake.currency, category: "lodging", note: "hotel deposit", day: null, placeId: null, split: people.length, paidBy: people.find((p) => p.userId === pal.id)?.id ?? null, sharedWith: null };
        await store.createExpense(pal, theirs.id, ExpenseInputSchema.parse(deposit));
    }

    await Promise.all([bangkok(), boston(), vegas(), paris()]);
}
