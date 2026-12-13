import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ApiError } from "./auth";
import { supabaseAdmin } from "./supabase/server";
import { CATEGORIES, tripToday, type Category, type Expense } from "./money";
import { planSights } from "./beforeTrip";
import type { TripFacts } from "./prepare";
import type { PastTrip } from "./profile";
import { closing, type SettleState } from "./closeTrip";
import { tripCities } from "./cities";
import { cityStays } from "./hotels";
import { settle, type Person, type Settled } from "./settle";
import type { Draft, Evaluation, Intake, Registry } from "./types";

// saved trips. this is the only module that talks to the database: it runs with the secret key, which
// bypasses row level security, so every query here filters by the user it is acting for: their own rows, or a
// trip they were invited to (access(), checked before anything is read from it; changes stay the owner's)

// ---- input ------------------------------------------------------------------------------------------------

const IntakeSchema = z.object({
    destination: z.string().max(200),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    nights: z.number().int().min(0).max(60),
    arrivalAirport: z.string().max(200),
    arrivalTime: z.string().max(5),
    departureAirport: z.string().max(200),
    departureTime: z.string().max(5),
    hotel: z.string().max(300),
    hotelHelp: z.boolean().optional(),
    adults: z.number().int().min(0).max(50),
    kids: z.number().int().min(0).max(50),
    budget: z.number().min(0),
    currency: z.string().max(10),
    lodgingNight: z.number().min(0).nullable().optional(),
    flightsCost: z.number().min(0).nullable().optional(),
    getAround: z.enum(["transit", "car", "mix"]),
    maxWalkMin: z.number().min(0).max(240),
    carDailyRate: z.number().min(0),
    pace: z.enum(["relaxed", "normal", "packed"]),
    interests: z.string().max(2000),
    // a trip of several cities (lib/cities.ts)
    moreCities: z
        .array(
            z.object({
                destination: z.string().max(200),
                nights: z.number().int().min(0).max(60),
                hotel: z.string().max(300),
                lodgingNight: z.number().min(0).nullable().optional(),
                travel: z.enum(["flight", "train", "bus", "drive"]),
                leaveFrom: z.string().max(200),
                leaveTime: z.string().max(5),
                arriveAt: z.string().max(200),
                arriveTime: z.string().max(5),
                travelCost: z.number().min(0).nullable().optional(),
            }),
        )
        .max(5)
        .optional(),
});

// the plan documents are checked at the top level only: their inner shape belongs to the planner and changes
// with it, and the app reads them back with the same code that wrote them
const DraftSchema = z.looseObject({
    hotel_place_id: z.string(),
    local_costs: z.looseObject({}),
    days: z.array(z.looseObject({ date: z.string(), stops: z.array(z.looseObject({ place_id: z.string() })) })),
    summary: z.string(),
});
const EvaluationSchema = z.looseObject({
    days: z.array(z.looseObject({ date: z.string(), stops: z.array(z.unknown()), legs: z.array(z.unknown()) })),
    issues: z.array(z.unknown()),
    totals: z.looseObject({}),
});
const RegistrySchema = z.record(z.string(), z.looseObject({ id: z.string(), name: z.string(), lat: z.number(), lon: z.number() }));

export const TripInputSchema = z.object({
    title: z.string().trim().min(1).max(200).optional(),
    intake: IntakeSchema,
    draft: DraftSchema,
    evaluation: EvaluationSchema,
    registry: RegistrySchema,
});

export const TripUpdateSchema = TripInputSchema.extend({ version: z.number().int().min(1) });

// a new name for a trip, from the pencil beside it
export const TripRenameSchema = z.object({ title: z.string().trim().min(1).max(80) });

export const ExpenseInputSchema = z.object({
    amount: z.number().min(0).max(1_000_000_000),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/, "a 3-letter currency code, e.g. EUR").transform((c) => c.toUpperCase()),
    category: z.enum(CATEGORIES),
    note: z.string().trim().max(500).nullish().transform((n) => n || null),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((d) => d ?? null),
    placeId: z.string().max(200).nullish().transform((p) => p ?? null),
    split: z.number().int().min(1).max(100).default(1),
    paidBy: z.uuid().nullish().transform((p) => p ?? null),
    sharedWith: z.array(z.uuid()).max(100).nullish().transform((s) => (s && s.length ? [...new Set(s)] : null)),
    spentAt: z.iso.datetime({ offset: true }).optional(),
});
export type ExpenseInput = z.infer<typeof ExpenseInputSchema>;

// receipt photos: the page shrinks them first, so this is generous
export const MAX_RECEIPT_BYTES = 4_000_000;
export const RECEIPT_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const RECEIPTS = "receipts";
// how long a receipt link handed to the browser works
const RECEIPT_LINK_SECONDS = 60 * 60;
export const MAX_EXPENSES_PER_TRIP = 1000;

// a whole plan with its route shapes is a few hundred kB; this leaves room and still stops abuse
export const MAX_TRIP_BYTES = 4_000_000;

export type TripInput = z.infer<typeof TripInputSchema>;

// ---- output -----------------------------------------------------------------------------------------------

export interface TripSummary {
    role: Role;
    id: string;
    title: string;
    version: number;
    updatedAt: string;
    destination: string;
    startDate: string;
    nights: number;
    currency: string;
    // on a trip that is over: whether it is settled (lib/closeTrip.ts); set by GET /api/trips
    settle?: SettleState;
}

// what the signed-in user may do with a trip: the owner changes it, a viewer (invited through a link) only reads
export type Role = "owner" | "viewer";

export interface Trip {
    role: Role;
    id: string;
    title: string;
    version: number;
    updatedAt: string;
    intake: Intake;
    draft: Draft;
    evaluation: Evaluation;
    registry: Registry;
}

// a trip without its plan, for the header every tab of the trip shows and pages that need the user's role
export type TripHead = Pick<Trip, "role" | "id" | "title" | "version" | "updatedAt"> & { startDate: string; nights: number };

// what a write returns: enough for the client to send the next update
export interface SavedVersion {
    id: string;
    version: number;
    updatedAt: string;
}

interface TripRow {
    id: string;
    title: string;
    version: number;
    updated_at: string;
    intake: Intake;
    draft: Draft;
    evaluation: Evaluation;
    registry: Registry;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// the dates are shown beside the name (lib/tripName.ts), so they are not part of it
// "Las Vegas → San Francisco" for a trip of several cities
const defaultTitle = (intake: Intake) => (intake.destination.trim() ? tripCities(intake) : "Trip");

// a database failure as an ApiError; the details go to the server log, not to the visitor
function dbError(error: PostgrestError): ApiError {
    // a table or column was never created: point at the fix
    if (error.code === "42P01" || error.code === "PGRST205" || error.code === "42703" || error.code === "PGRST204") {
        return new ApiError(503, "the database is not up to date; run the files in supabase/migrations, in order, in the Supabase SQL Editor");
    }
    // food and flights became categories in migration 0007; before it runs, the old check refuses them
    if (error.code === "23514" && error.message.includes("expenses_category_check")) {
        return new ApiError(503, "food and flights expenses need the database update in supabase/migrations/0007_food.sql; run it in the Supabase SQL Editor, or save this one as Other for now");
    }
    console.error("supabase:", error.code, error.message);
    return new ApiError(500, "the database could not save or load the trip");
}

const notFound = () => new ApiError(404, "no such trip");
const noExpense = () => new ApiError(404, "no such expense");

interface ExpenseRow {
    id: string;
    trip_id: string;
    amount: number | string;
    currency: string;
    category: Expense["category"];
    note: string | null;
    day: string | null;
    place_id: string | null;
    spent_at: string;
    split_count: number | null;
    paid_by: string | null;
    shared_with: string[] | null;
    receipt_path: string | null;
}

// ---- settle-up payments (migration 0006) ----

export const MAX_PAYMENTS = 200;

export const PaymentInputSchema = z
    .object({
        from: z.string().regex(/^[0-9a-f-]{36}$/i),
        to: z.string().regex(/^[0-9a-f-]{36}$/i),
        amount: z.number().positive().max(1_000_000),
        currency: z.string().trim().length(3),
    })
    .refine((p) => p.from !== p.to, "someone cannot pay themselves");

export type PaymentInput = z.infer<typeof PaymentInputSchema>;

export interface Payment extends Settled {
    id: string;
    recordedBy: string | null;
    // when the person who received it confirmed it
    confirmedAt: string | null;
    createdAt: string;
}

interface PaymentRow {
    id: string;
    from_person: string;
    to_person: string;
    amount: number | string;
    currency: string;
    recorded_by: string | null;
    confirmed_at: string | null;
    created_at: string;
}

const PAYMENT_FIELDS = "id, from_person, to_person, amount, currency, recorded_by, confirmed_at, created_at";

const paymentOut = (r: PaymentRow): Payment => ({
    id: r.id,
    from: r.from_person,
    to: r.to_person,
    // numeric columns come back as strings
    amount: Number(r.amount),
    currency: r.currency,
    recordedBy: r.recorded_by,
    confirmedAt: r.confirmed_at,
    createdAt: r.created_at,
});

const EXPENSE_FIELDS = "id, trip_id, amount, currency, category, note, day, place_id, spent_at, split_count, paid_by, shared_with, receipt_path";

const expenseOut = (r: ExpenseRow, receiptUrl: string | null): Expense => ({
    id: r.id,
    tripId: r.trip_id,
    // numeric columns come back as strings
    amount: Number(r.amount),
    currency: r.currency,
    category: r.category,
    note: r.note,
    day: r.day,
    placeId: r.place_id,
    spentAt: r.spent_at,
    split: r.split_count ?? 1,
    paidBy: r.paid_by ?? null,
    sharedWith: r.shared_with?.length ? r.shared_with : null,
    receiptUrl,
});

const expenseRow = (e: ExpenseInput) => ({
    amount: e.amount,
    currency: e.currency,
    category: e.category,
    note: e.note,
    day: e.day,
    place_id: e.placeId,
    split_count: e.sharedWith ? e.sharedWith.length : e.split,
    paid_by: e.paidBy,
    shared_with: e.sharedWith,
    ...(e.spentAt ? { spent_at: e.spentAt } : {}),
});

const summary = (r: Pick<TripRow, "id" | "title" | "version" | "updated_at" | "intake">, role: Role): TripSummary => ({
    role,
    id: r.id,
    title: r.title,
    version: r.version,
    updatedAt: r.updated_at,
    destination: r.intake?.destination ?? "",
    startDate: r.intake?.startDate ?? "",
    nights: r.intake?.nights ?? 0,
    currency: (r.intake?.currency ?? "").trim().toUpperCase(),
});

const saved = (row: { id: string; version: number; updated_at: string }): SavedVersion => ({ id: row.id, version: row.version, updatedAt: row.updated_at });

// how many of the user's latest trips the traveler profile learns from
const PROFILE_TRIPS = 20;

export function createStore(db: SupabaseClient) {
    const trips = () => db.from("trips");
    const tokens = () => db.from("agent_tokens");
    const expenses = () => db.from("expenses");
    const members = () => db.from("trip_members");
    const invites = () => db.from("trip_invites");
    const people = () => db.from("trip_people");
    const activity = () => db.from("trip_activity");
    const payments = () => db.from("trip_payments");
    const reports = () => db.from("bug_reports");
    const oauthClients = () => db.from("oauth_clients");
    const oauthCodes = () => db.from("oauth_codes");

    // the people given on an expense must be on its trip
    async function checkPeople(tripId: string, input: ExpenseInput) {
        const ids = [...(input.paidBy ? [input.paidBy] : []), ...(input.sharedWith ?? [])];
        if (!ids.length) return;
        const { data, error } = await people().select("id").eq("trip_id", tripId).in("id", ids);
        if (error) throw dbError(error);
        const found = new Set((data as { id: string }[]).map((r) => r.id));
        if (ids.some((id) => !found.has(id))) throw new ApiError(400, "someone on this expense is not on the trip; reload the page");
    }

    // a photo that cannot be removed only wastes space: logged, never shown to the user as a failure
    async function removeFiles(paths: string[]) {
        if (!paths.length) return;
        const { error } = await db.storage.from(RECEIPTS).remove(paths);
        if (error) console.error("supabase storage:", error.message);
    }

    // the user's role on a trip: its owner, or a viewer through an accepted invite. anything else is a 404, the
    // same as a trip that does not exist
    async function membership(userId: string, tripId: string): Promise<{ role: Role; ownerId: string }> {
        if (!UUID.test(tripId)) throw notFound();
        const { data, error } = await trips().select("user_id").eq("id", tripId).maybeSingle();
        if (error) throw dbError(error);
        if (!data) throw notFound();
        const ownerId = (data as { user_id: string }).user_id;
        if (ownerId === userId) return { role: "owner", ownerId };
        const { data: member, error: e2 } = await members().select("role").eq("trip_id", tripId).eq("user_id", userId).maybeSingle();
        if (e2) throw dbError(e2);
        if (!member) throw notFound();
        return { role: "viewer", ownerId };
    }

    async function access(userId: string, tripId: string): Promise<Role> {
        return (await membership(userId, tripId)).role;
    }

    // a read of a trip's rows started together with the access check, so the two cost one wait instead of two.
    // what it read is only returned once the check passed. never for writes: they wait for the check
    async function readAs<T>(userId: string, tripId: string, read: () => PromiseLike<T>): Promise<{ role: Role; data: T }> {
        if (!UUID.test(tripId)) throw notFound();
        const checking = membership(userId, tripId);
        const reading = Promise.resolve(read());
        // a failed read must not surface as an unhandled rejection when the check fails first
        reading.catch(() => undefined);
        const { role } = await checking;
        return { role, data: await reading };
    }

    // one line in the trip's history: who did what. a failure (e.g. before migration 0005) is only logged, so it
    // never blocks the change itself
    async function record(tripId: string, actor: Actor, action: Action, summary: string, details: Record<string, unknown> = {}) {
        const who = actorOf(actor);
        const { error } = await activity().insert({ trip_id: tripId, actor: who.id, actor_name: who.label, action, summary: summary.slice(0, 300), details });
        if (error) console.error("supabase activity:", error.code, error.message);
    }

    async function ownTrip(userId: string, tripId: string) {
        if (!UUID.test(tripId)) throw notFound();
        const { data, error } = await trips().select("id").eq("user_id", userId).eq("id", tripId).maybeSingle();
        if (error) throw dbError(error);
        if (!data) throw notFound();
    }

    // an expense on a trip the user may change expenses on (its owner or a member)
    async function expenseRowOf(userId: string, tripId: string, expenseId: string): Promise<ExpenseRow> {
        if (!UUID.test(tripId) || !UUID.test(expenseId)) throw noExpense();
        await access(userId, tripId);
        const { data, error } = await expenses().select(EXPENSE_FIELDS).eq("trip_id", tripId).eq("id", expenseId).maybeSingle();
        if (error) throw dbError(error);
        if (!data) throw noExpense();
        return data as ExpenseRow;
    }

    // short-lived links to the photos, for the browser; a photo whose link fails shows as missing
    async function withLinks(rows: ExpenseRow[]): Promise<Expense[]> {
        const paths = rows.map((r) => r.receipt_path).filter((p): p is string => !!p);
        const links = new Map<string, string>();
        if (paths.length) {
            const { data, error } = await db.storage.from(RECEIPTS).createSignedUrls(paths, RECEIPT_LINK_SECONDS);
            if (error) console.error("supabase storage:", error.message);
            for (const l of data ?? []) if (l.path && l.signedUrl) links.set(l.path, l.signedUrl);
        }
        return rows.map((r) => expenseOut(r, r.receipt_path ? (links.get(r.receipt_path) ?? null) : null));
    }

    return {
        async list(userId: string): Promise<TripSummary[]> {
            const { data, error } = await trips().select("id, title, version, updated_at, intake").eq("user_id", userId).order("updated_at", { ascending: false }).limit(100);
            if (error) throw dbError(error);
            return (data as Pick<TripRow, "id" | "title" | "version" | "updated_at" | "intake">[]).map((r) => summary(r, "owner"));
        },

        // the user's own recent trips with their plans and what was spent on each by category, for the traveler
        // profile (lib/profile.ts). only trips they own: a trip shared with them is someone else's choices.
        // `except` leaves out the trip being planned
        async profileTrips(userId: string, except?: string): Promise<PastTrip[]> {
            let q = trips().select("id, title, intake, draft, registry").eq("user_id", userId).order("updated_at", { ascending: false }).limit(PROFILE_TRIPS);
            if (except && UUID.test(except)) q = q.neq("id", except);
            const { data, error } = await q;
            if (error) throw dbError(error);
            const rows = data as Pick<TripRow, "id" | "title" | "intake" | "draft" | "registry">[];
            const spent = new Map<string, Partial<Record<Category, number>>>();
            if (rows.length) {
                const { data: ex, error: e2 } = await expenses().select("trip_id, category, amount").in("trip_id", rows.map((r) => r.id)).limit(5000);
                if (e2) console.error("supabase expenses:", e2.code, e2.message);
                for (const e of (ex ?? []) as { trip_id: string; category: Category; amount: number }[]) {
                    const s = spent.get(e.trip_id) ?? {};
                    s[e.category] = (s[e.category] ?? 0) + Number(e.amount);
                    spent.set(e.trip_id, s);
                }
            }
            return rows.map((r) => ({ id: r.id, title: r.title, intake: r.intake, draft: r.draft, registry: r.registry, spent: spent.get(r.id) }));
        },

        // whether each of these trips is settled, in three reads for all of them. the trips must come from this user's
        // own list() and listShared(), which is what lets them be read here. a trip whose expenses may not all have
        // been read is left out rather than shown settled
        async settleStates(trips: TripSummary[]): Promise<Record<string, SettleState>> {
            const ids = trips.map((t) => t.id).filter((id) => UUID.test(id));
            if (!ids.length) return {};
            const LIMIT = 5000;
            const [p, e, pay] = await Promise.all([
                people().select("id, name, user_id, trip_id").in("trip_id", ids).order("created_at", { ascending: true }).limit(LIMIT),
                expenses().select("trip_id, amount, currency, paid_by, shared_with").in("trip_id", ids).limit(LIMIT),
                payments().select(`trip_id, ${PAYMENT_FIELDS}`).in("trip_id", ids).limit(LIMIT),
            ]);
            // before migrations 0004/0006 there are no people or payments: nothing to show, and My trips still lists
            if (p.error || e.error || (e.data ?? []).length >= LIMIT) return {};
            const by = <T extends { trip_id: string }>(rows: T[]) => {
                const m = new Map<string, T[]>();
                for (const r of rows) m.set(r.trip_id, [...(m.get(r.trip_id) ?? []), r]);
                return m;
            };
            const folks = by((p.data ?? []) as { id: string; name: string; user_id: string | null; trip_id: string }[]);
            const spent = by((e.data ?? []) as { trip_id: string; amount: number | string; currency: string; paid_by: string | null; shared_with: string[] | null }[]);
            const paid = by(pay.error ? [] : ((pay.data ?? []) as (PaymentRow & { trip_id: string })[]));
            const out: Record<string, SettleState> = {};
            for (const t of trips) {
                const list = (folks.get(t.id) ?? []).map((r) => ({ id: r.id, name: r.name, userId: r.user_id }));
                const made = (paid.get(t.id) ?? []).map(paymentOut);
                const ex = (spent.get(t.id) ?? []).map((r) => ({ amount: Number(r.amount), currency: r.currency, paidBy: r.paid_by, sharedWith: r.shared_with }));
                out[t.id] = closing(list.length, settle(list, ex, t.currency, made), made, t.currency).state;
            }
            return out;
        },

        // trips other people shared with this user, newest first
        async listShared(userId: string): Promise<TripSummary[]> {
            const { data: rows, error: e1 } = await members().select("trip_id").eq("user_id", userId).limit(100);
            // before migration 0004 there is nothing shared, and the user's own trips must still list
            if (e1 && (e1.code === "42P01" || e1.code === "PGRST205")) return [];
            if (e1) throw dbError(e1);
            const ids = (rows as { trip_id: string }[]).map((r) => r.trip_id);
            if (!ids.length) return [];
            const { data, error } = await trips().select("id, title, version, updated_at, intake").in("id", ids).order("updated_at", { ascending: false });
            if (error) throw dbError(error);
            return (data as Pick<TripRow, "id" | "title" | "version" | "updated_at" | "intake">[]).map((r) => summary(r, "viewer"));
        },


        async get(userId: string, id: string): Promise<Trip> {
            const { role, data: { data, error } } = await readAs(userId, id, () => trips().select("id, title, version, updated_at, intake, draft, evaluation, registry").eq("id", id).maybeSingle());
            if (error) throw dbError(error);
            if (!data) throw notFound();
            const r = data as TripRow;
            return { role, id: r.id, title: r.title, version: r.version, updatedAt: r.updated_at, intake: r.intake, draft: r.draft, evaluation: r.evaluation, registry: r.registry };
        },

        // just the version and time of the last save, for an open page checking whether the trip changed elsewhere
        async version(userId: string, id: string): Promise<SavedVersion> {
            const { data: { data, error } } = await readAs(userId, id, () => trips().select("id, version, updated_at").eq("id", id).maybeSingle());
            if (error) throw dbError(error);
            if (!data) throw notFound();
            return saved(data as { id: string; version: number; updated_at: string });
        },

        // what a page shows above its own content: the trip's title, the user's role and the version, without the
        // plan itself (which can be hundreds of kilobytes)
        async head(userId: string, id: string): Promise<TripHead> {
            // the request (intake) is small; the plan's draft, evaluation and registry are what is left out
            const { role, data: { data, error } } = await readAs(userId, id, () => trips().select("id, title, version, updated_at, intake").eq("id", id).maybeSingle());
            if (error) throw dbError(error);
            if (!data) throw notFound();
            const r = data as { id: string; title: string; version: number; updated_at: string; intake: Intake | null };
            return { role, id: r.id, title: r.title, version: r.version, updatedAt: r.updated_at, startDate: r.intake?.startDate ?? "", nights: r.intake?.nights ?? 0 };
        },

        // what the checklist and the next step need (lib/prepare.ts): the request, the check's issues, counts of
        // people and members, and the expenses' amounts without their receipt links
        // today is the trip's own date, unless development pretends otherwise (lib/devClock.ts)
        async facts(userId: string, id: string, pretendToday?: string): Promise<TripFacts> {
            const read = () =>
                Promise.all([
                    // the plan's days and places too, for the before-trip help (the sights and the base's latitude);
                    // only a short list of sights leaves the server
                    trips().select("intake, issues:evaluation->issues, timezone:evaluation->>timezone, days:draft->days, base:draft->>hotel_place_id, registry").eq("id", id).maybeSingle(),
                    people().select("id, name, user_id").eq("trip_id", id).order("created_at", { ascending: true }),
                    members().select("user_id", { count: "exact", head: true }).eq("trip_id", id),
                    expenses().select("amount, currency, day, paid_by, shared_with").eq("trip_id", id).limit(MAX_EXPENSES_PER_TRIP),
                    payments().select(PAYMENT_FIELDS).eq("trip_id", id).limit(MAX_PAYMENTS),
                ]);
            const { role, data: [t, p, m, e, pay] } = await readAs(userId, id, read);
            for (const r of [t, p, m, e]) if (r.error) throw dbError(r.error);
            // before migration 0006 there are no payments: the settle-up is then worked out without them
            const made = pay.error ? [] : ((pay.data ?? []) as PaymentRow[]).map(paymentOut);
            if (!t.data) throw notFound();
            const trip = t.data as {
                intake: Intake | null;
                issues: { level: string; code: string; day?: string; message: string }[] | null;
                timezone: string | null;
                days: Draft["days"] | null;
                base: string | null;
                registry: Registry | null;
            };
            const lat = trip.base ? trip.registry?.[trip.base]?.lat : undefined;
            const intake = trip.intake;
            const currency = (intake?.currency ?? "").trim().toUpperCase();
            const today = pretendToday ?? tripToday(trip.timezone ?? "");
            const list = ((p.data ?? []) as { id: string; name: string; user_id: string | null }[]).map((r) => ({ id: r.id, name: r.name, userId: r.user_id }));
            const spent = ((e.data ?? []) as { amount: number | string; currency: string; day: string | null; paid_by: string | null; shared_with: string[] | null }[]).map((r) => ({
                amount: Number(r.amount),
                currency: r.currency,
                day: r.day,
                paidBy: r.paid_by,
                sharedWith: r.shared_with,
            }));
            const names = new Map(list.map((x) => [x.id, x.name]));
            const settlement = settle(list, spent, currency, made);
            const owed = list.length > 1 ? settlement.transfers.map((x) => ({ from: names.get(x.from) ?? "someone", to: names.get(x.to) ?? "someone", amount: x.amount })) : [];
            return {
                role,
                today,
                startDate: intake?.startDate ?? "",
                nights: intake?.nights ?? 0,
                hotel: intake?.hotel ?? "",
                flights: Boolean(intake?.arrivalTime || intake?.departureTime),
                budget: intake?.budget ?? 0,
                currency,
                problems: (trip.issues ?? []).filter((i) => i.level === "error").map((i) => ({ code: i.code, day: i.day ?? null, message: i.message })),
                travelers: (intake?.adults ?? 1) + (intake?.kids ?? 0),
                people: list.length,
                members: m.count ?? 0,
                expenses: spent.length,
                spentToday: spent.filter((x) => x.day === today && x.currency.toUpperCase() === currency).reduce((a, x) => a + x.amount, 0),
                payments: owed,
                closing: closing(list.length, settlement, made, currency),
                destination: intake?.destination ?? "",
                stays: intake ? cityStays(intake) : [],
                timezone: trip.timezone ?? "",
                lat: typeof lat === "number" && Number.isFinite(lat) ? lat : null,
                sights: planSights({ days: trip.days ?? [] }, trip.registry),
                interests: intake?.interests ?? "",
                kids: intake?.kids ?? 0,
                getAround: intake?.getAround ?? "",
            };
        },

        async create(userId: string, input: TripInput): Promise<SavedVersion> {
            const { title, ...plan } = input;
            const { data, error } = await trips()
                .insert({ ...plan, title: title ?? defaultTitle(input.intake as Intake), user_id: userId, version: 1 })
                .select("id, version, updated_at")
                .single();
            if (error) throw dbError(error);
            return saved(data);
        },

        // saves only over the version the client last saw, so two tabs, or the website and an agent, can never
        // silently overwrite each other's changes: a stale write gets a 409 with the current version
        async update(userId: string, id: string, expectedVersion: number, input: TripInput): Promise<SavedVersion> {
            if (!UUID.test(id)) throw notFound();
            const { title, ...plan } = input;
            const { data, error } = await trips()
                .update({ ...plan, ...(title ? { title } : {}), version: expectedVersion + 1 })
                .eq("user_id", userId)
                .eq("id", id)
                .eq("version", expectedVersion)
                .select("id, version, updated_at")
                .maybeSingle();
            if (error) throw dbError(error);
            if (data) return saved(data);
            // nothing matched: either the trip is gone (or not theirs), or someone saved in between
            const { data: current, error: lookup } = await trips().select("version").eq("user_id", userId).eq("id", id).maybeSingle();
            if (lookup) throw dbError(lookup);
            if (!current) throw notFound();
            throw new ApiError(409, "this trip was changed somewhere else since you opened it; reload it to see the latest version", { version: current.version });
        },

        // the owner renames the trip. only the title changes and the version stays, so a plan page open
        // elsewhere keeps saving without a conflict
        async rename(userId: string, id: string, title: string): Promise<void> {
            if (!UUID.test(id)) throw notFound();
            const { data, error } = await trips().update({ title }).eq("user_id", userId).eq("id", id).select("id");
            if (error) throw dbError(error);
            if (!data?.length) throw notFound();
        },

        async remove(userId: string, id: string): Promise<void> {
            if (!UUID.test(id)) throw notFound();
            // the trip's expenses go with it (on delete cascade); their receipt photos are removed here
            const { data: photos } = await expenses().select("receipt_path").eq("user_id", userId).eq("trip_id", id).not("receipt_path", "is", null);
            const { data, error } = await trips().delete().eq("user_id", userId).eq("id", id).select("id");
            if (error) throw dbError(error);
            if (!data?.length) throw notFound();
            await removeFiles(((photos ?? []) as { receipt_path: string }[]).map((p) => p.receipt_path));
        },

        // a guest's trips, and what they spent, moved to the account they signed in to (lib/carry.ts checks
        // that the caller was that guest). returns how many trips moved
        async moveTrips(fromUserId: string, toUserId: string): Promise<number> {
            const { data, error } = await trips().update({ user_id: toUserId }).eq("user_id", fromUserId).select("id");
            if (error) throw dbError(error);
            // receipt photos stay in the guest's folder: only the server reads them, by the path on the expense
            const { error: spent } = await expenses().update({ user_id: toUserId }).eq("user_id", fromUserId);
            if (spent) throw dbError(spent);
            return data?.length ?? 0;
        },

        // ---- expenses: what was spent on a trip, with an optional receipt photo ----

        // the owner's and every viewer's view of the trip's spending; only the owner adds to it
        async listExpenses(userId: string, tripId: string): Promise<Expense[]> {
            const { data: { data, error } } = await readAs(userId, tripId, () => expenses().select(EXPENSE_FIELDS).eq("trip_id", tripId).order("spent_at", { ascending: true }).limit(MAX_EXPENSES_PER_TRIP));
            if (error) throw dbError(error);
            return withLinks(data as ExpenseRow[]);
        },

        // the owner and every member add, change and remove expenses; the row belongs to the trip's owner (it goes
        // where the trip goes) and the history says who did it
        async createExpense(actor: Actor, tripId: string, input: ExpenseInput): Promise<Expense> {
            const { id: userId } = actorOf(actor);
            const { ownerId } = await membership(userId, tripId);
            const { count, error: counting } = await expenses().select("id", { count: "exact", head: true }).eq("trip_id", tripId);
            if (counting) throw dbError(counting);
            if ((count ?? 0) >= MAX_EXPENSES_PER_TRIP) throw new ApiError(409, `a trip can hold at most ${MAX_EXPENSES_PER_TRIP} expenses`);
            await checkPeople(tripId, input);
            const { data, error } = await expenses().insert({ ...expenseRow(input), trip_id: tripId, user_id: ownerId }).select(EXPENSE_FIELDS).single();
            if (error) throw dbError(error);
            const e = expenseOut(data as ExpenseRow, null);
            await record(tripId, actor, "expense_added", `added ${describe(e)}`, { expense: e.id, after: snapshot(e) });
            return e;
        },

        async updateExpense(actor: Actor, tripId: string, expenseId: string, input: ExpenseInput): Promise<Expense> {
            const before = expenseOut(await expenseRowOf(actorOf(actor).id, tripId, expenseId), null);
            await checkPeople(tripId, input);
            const { data, error } = await expenses().update(expenseRow(input)).eq("trip_id", tripId).eq("id", expenseId).select(EXPENSE_FIELDS).maybeSingle();
            if (error) throw dbError(error);
            if (!data) throw noExpense();
            const e = (await withLinks([data as ExpenseRow]))[0];
            const what = changes(before, e);
            await record(tripId, actor, "expense_changed", `changed ${describe(before)}${what ? `: ${what}` : ""}`, { expense: e.id, before: snapshot(before), after: snapshot(e) });
            return e;
        },

        async removeExpense(actor: Actor, tripId: string, expenseId: string): Promise<void> {
            const before = await expenseRowOf(actorOf(actor).id, tripId, expenseId);
            const { data, error } = await expenses().delete().eq("trip_id", tripId).eq("id", expenseId).select("receipt_path");
            if (error) throw dbError(error);
            if (!data?.length) throw noExpense();
            await removeFiles((data as { receipt_path: string | null }[]).map((r) => r.receipt_path).filter((p): p is string => !!p));
            const e = expenseOut(before, null);
            await record(tripId, actor, "expense_deleted", `deleted ${describe(e)}`, { expense: e.id, before: snapshot(e) });
        },

        // stores the photo in the trip owner's folder and points the expense at it; a previous photo is removed
        async setReceipt(actor: Actor, tripId: string, expenseId: string, bytes: Uint8Array, type: string): Promise<Expense> {
            const ext = RECEIPT_TYPES[type];
            if (!ext) throw new ApiError(400, "a receipt must be a JPEG, PNG or WebP image");
            if (bytes.byteLength > MAX_RECEIPT_BYTES) throw new ApiError(413, "the receipt photo is too large");
            const { id: userId } = actorOf(actor);
            const { ownerId } = await membership(userId, tripId);
            const row = await expenseRowOf(userId, tripId, expenseId);
            const path = `${ownerId}/${tripId}/${expenseId}-${crypto.randomUUID()}.${ext}`;
            const { error: upload } = await db.storage.from(RECEIPTS).upload(path, bytes, { contentType: type, upsert: false });
            if (upload) {
                console.error("supabase storage:", upload.message);
                throw new ApiError(503, "the receipt could not be stored; if the receipts bucket is missing, run supabase/migrations/0003_receipts.sql in the Supabase SQL Editor");
            }
            const { data, error } = await expenses().update({ receipt_path: path }).eq("trip_id", tripId).eq("id", expenseId).select(EXPENSE_FIELDS).maybeSingle();
            if (error || !data) {
                await removeFiles([path]);
                if (error) throw dbError(error);
                throw noExpense();
            }
            if (row.receipt_path) await removeFiles([row.receipt_path]);
            const e = (await withLinks([data as ExpenseRow]))[0];
            await record(tripId, actor, "receipt_added", `added a receipt photo to ${describe(e)}`, { expense: e.id });
            return e;
        },

        async removeReceipt(actor: Actor, tripId: string, expenseId: string): Promise<Expense> {
            const row = await expenseRowOf(actorOf(actor).id, tripId, expenseId);
            const { data, error } = await expenses().update({ receipt_path: null }).eq("trip_id", tripId).eq("id", expenseId).select(EXPENSE_FIELDS).maybeSingle();
            if (error) throw dbError(error);
            if (!data) throw noExpense();
            if (row.receipt_path) await removeFiles([row.receipt_path]);
            const e = expenseOut(data as ExpenseRow, null);
            await record(tripId, actor, "receipt_removed", `removed the receipt photo of ${describe(e)}`, { expense: e.id });
            return e;
        },

        // the trip's history, newest first: who added, changed or deleted what
        async listActivity(userId: string, tripId: string): Promise<ActivityEntry[]> {
            const { data: { data, error } } = await readAs(userId, tripId, () => activity().select("id, actor, actor_name, action, summary, created_at").eq("trip_id", tripId).order("created_at", { ascending: false }).limit(MAX_ACTIVITY));
            if (error) throw dbError(error);
            return (data as { id: string; actor: string | null; actor_name: string; action: Action; summary: string; created_at: string }[]).map((r) => ({
                id: r.id,
                actorId: r.actor,
                actor: r.actor_name,
                action: r.action,
                summary: r.summary,
                at: r.created_at,
            }));
        },

        // ---- people on a trip: who expenses are paid by and shared between ----

        // everyone on the trip, oldest first. the owner is always one of them: added the first time the list is read
        async listPeople(user: { id: string; name?: string | null; email?: string | null }, tripId: string): Promise<Person[]> {
            const read = async () => {
                const { data, error } = await people().select("id, name, user_id").eq("trip_id", tripId).order("created_at", { ascending: true });
                if (error) throw dbError(error);
                return (data as { id: string; name: string; user_id: string | null }[]).map((r) => ({ id: r.id, name: r.name, userId: r.user_id }));
            };
            const { role, data: list } = await readAs(user.id, tripId, read);
            if (role !== "owner" || list.some((p) => p.userId === user.id)) return list;
            const { error } = await people().upsert({ trip_id: tripId, user_id: user.id, name: personName(user) }, { onConflict: "trip_id,user_id", ignoreDuplicates: true });
            if (error) throw dbError(error);
            return read();
        },

        async addPerson(actor: Actor, tripId: string, name: string): Promise<Person> {
            const { id: userId } = actorOf(actor);
            await ownTrip(userId, tripId);
            const { count, error: counting } = await people().select("id", { count: "exact", head: true }).eq("trip_id", tripId);
            if (counting) throw dbError(counting);
            if ((count ?? 0) >= MAX_PEOPLE) throw new ApiError(409, `a trip can have at most ${MAX_PEOPLE} people`);
            const { data, error } = await people().insert({ trip_id: tripId, name }).select("id, name, user_id").single();
            if (error) throw dbError(error);
            const r = data as { id: string; name: string; user_id: string | null };
            await record(tripId, actor, "person_added", `added ${r.name} to the trip`);
            return { id: r.id, name: r.name, userId: r.user_id };
        },

        async renamePerson(actor: Actor, tripId: string, personId: string, name: string): Promise<void> {
            const { id: userId } = actorOf(actor);
            await ownTrip(userId, tripId);
            if (!UUID.test(personId)) throw new ApiError(404, "no such person on this trip");
            const { data: was } = await people().select("name").eq("trip_id", tripId).eq("id", personId).maybeSingle();
            const { data, error } = await people().update({ name }).eq("trip_id", tripId).eq("id", personId).select("id");
            if (error) throw dbError(error);
            if (!data?.length) throw new ApiError(404, "no such person on this trip");
            await record(tripId, actor, "person_renamed", `renamed ${(was as { name?: string } | null)?.name ?? "someone"} to ${name}`);
        },

        // a person can leave the list only when no expense names them, so no split changes behind anyone's back
        async removePerson(actor: Actor, tripId: string, personId: string): Promise<void> {
            const { id: userId } = actorOf(actor);
            await ownTrip(userId, tripId);
            if (!UUID.test(personId)) throw new ApiError(404, "no such person on this trip");
            const { count, error: counting } = await expenses().select("id", { count: "exact", head: true }).eq("trip_id", tripId).or(`paid_by.eq.${personId},shared_with.cs.{${personId}}`);
            if (counting) throw dbError(counting);
            if (count) throw new ApiError(409, `this person is on ${count} expense${count > 1 ? "s" : ""}; change ${count > 1 ? "them" : "it"} first`);
            const { count: paying, error: e2 } = await payments().select("id", { count: "exact", head: true }).eq("trip_id", tripId).or(`from_person.eq.${personId},to_person.eq.${personId}`);
            if (e2 && e2.code !== "42P01") throw dbError(e2);
            if (paying) throw new ApiError(409, "this person is on a settle-up payment; undo it first");
            const { data, error } = await people().delete().eq("trip_id", tripId).eq("id", personId).is("user_id", null).select("name");
            if (error) throw dbError(error);
            if (!data?.length) throw new ApiError(409, "people with an account leave the trip from the members list");
            await record(tripId, actor, "person_removed", `took ${(data as { name: string }[])[0].name} off the trip`);
        },

        // ---- settle-up payments: money handed over between people on the trip ----

        // every payment recorded on the trip, oldest first (owner and members)
        async listPayments(userId: string, tripId: string): Promise<Payment[]> {
            const { data: { data, error } } = await readAs(userId, tripId, () => payments().select(PAYMENT_FIELDS).eq("trip_id", tripId).order("created_at", { ascending: true }).limit(MAX_PAYMENTS));
            if (error) throw dbError(error);
            return (data as PaymentRow[]).map(paymentOut);
        },

        // the owner or a member records that one person paid another; both must be on the trip's list
        async recordPayment(actor: Actor, tripId: string, input: PaymentInput): Promise<Payment> {
            const { id: userId } = actorOf(actor);
            await membership(userId, tripId);
            const { data: found, error: e1 } = await people().select("id, name").eq("trip_id", tripId).in("id", [input.from, input.to]);
            if (e1) throw dbError(e1);
            const names = new Map((found as { id: string; name: string }[]).map((r) => [r.id, r.name]));
            if (!names.has(input.from) || !names.has(input.to)) throw new ApiError(400, "someone on this payment is not on the trip; reload the page");
            const { count, error: counting } = await payments().select("id", { count: "exact", head: true }).eq("trip_id", tripId);
            if (counting) throw dbError(counting);
            if ((count ?? 0) >= MAX_PAYMENTS) throw new ApiError(409, `a trip can hold at most ${MAX_PAYMENTS} payments`);
            const { data, error } = await payments()
                .insert({ trip_id: tripId, from_person: input.from, to_person: input.to, amount: input.amount, currency: input.currency.toUpperCase(), recorded_by: userId })
                .select(PAYMENT_FIELDS)
                .single();
            if (error) throw dbError(error);
            const out = paymentOut(data as PaymentRow);
            await record(tripId, actor, "payment_recorded", `recorded that ${names.get(input.from)} paid ${names.get(input.to)} ${out.amount.toFixed(2)} ${out.currency}`, { payment: out });
            return out;
        },

        // the person who received a payment confirms it, from the account tied to them on the trip's list
        async confirmPayment(actor: Actor, tripId: string, paymentId: string): Promise<Payment> {
            const { id: userId } = actorOf(actor);
            await membership(userId, tripId);
            if (!UUID.test(paymentId)) throw new ApiError(404, "no such payment on this trip");
            const { data: row, error: e1 } = await payments().select(PAYMENT_FIELDS).eq("trip_id", tripId).eq("id", paymentId).maybeSingle();
            if (e1) throw dbError(e1);
            if (!row) throw new ApiError(404, "no such payment on this trip");
            const pay = paymentOut(row as PaymentRow);
            const { data: payee, error: e2 } = await people().select("name, user_id").eq("trip_id", tripId).eq("id", pay.to).maybeSingle();
            if (e2) throw dbError(e2);
            const p = payee as { name: string; user_id: string | null } | null;
            if (!p || p.user_id !== userId) throw new ApiError(403, "only the person who received the money can confirm it");
            if (pay.confirmedAt) return pay;
            const { data, error } = await payments().update({ confirmed_at: new Date().toISOString() }).eq("trip_id", tripId).eq("id", paymentId).select(PAYMENT_FIELDS).single();
            if (error) throw dbError(error);
            await record(tripId, actor, "payment_confirmed", `${p.name} confirmed receiving ${pay.amount.toFixed(2)} ${pay.currency}`);
            return paymentOut(data as PaymentRow);
        },

        // undoes a payment recorded by mistake: whoever recorded it, or the owner
        async removePayment(actor: Actor, tripId: string, paymentId: string): Promise<void> {
            const { id: userId } = actorOf(actor);
            const { role } = await membership(userId, tripId);
            if (!UUID.test(paymentId)) throw new ApiError(404, "no such payment on this trip");
            const { data: row, error: e1 } = await payments().select(PAYMENT_FIELDS).eq("trip_id", tripId).eq("id", paymentId).maybeSingle();
            if (e1) throw dbError(e1);
            if (!row) throw new ApiError(404, "no such payment on this trip");
            const pay = paymentOut(row as PaymentRow);
            if (role !== "owner" && pay.recordedBy !== userId) throw new ApiError(403, "only whoever recorded this payment, or the trip's owner, can undo it");
            const { error } = await payments().delete().eq("trip_id", tripId).eq("id", paymentId);
            if (error) throw dbError(error);
            await record(tripId, actor, "payment_removed", `undid a payment of ${pay.amount.toFixed(2)} ${pay.currency}`, { payment: pay });
        },

        // ---- sharing: invite links and the members who joined through them ----

        async createInvite(userId: string, tripId: string, hash: string, expiresAt: Date): Promise<Invite> {
            await ownTrip(userId, tripId);
            const { count, error: counting } = await invites().select("id", { count: "exact", head: true }).eq("trip_id", tripId).is("revoked_at", null).gt("expires_at", new Date().toISOString());
            if (counting) throw dbError(counting);
            if ((count ?? 0) >= MAX_INVITES) throw new ApiError(409, `this trip already has ${MAX_INVITES} open invite links; revoke one first`);
            const { data, error } = await invites().insert({ trip_id: tripId, created_by: userId, token_hash: hash, expires_at: expiresAt.toISOString() }).select(INVITE_FIELDS).single();
            if (error) throw dbError(error);
            return inviteOut(data as InviteRow);
        },

        async listInvites(userId: string, tripId: string): Promise<Invite[]> {
            const { role, data: { data, error } } = await readAs(userId, tripId, () => invites().select(INVITE_FIELDS).eq("trip_id", tripId).is("revoked_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }));
            // the owner's only: a member gets the same 404 as anyone else
            if (role !== "owner") throw notFound();
            if (error) throw dbError(error);
            return (data as InviteRow[]).map(inviteOut);
        },

        async revokeInvite(userId: string, tripId: string, inviteId: string): Promise<void> {
            await ownTrip(userId, tripId);
            if (!UUID.test(inviteId)) throw new ApiError(404, "no such invite link");
            const { data, error } = await invites().update({ revoked_at: new Date().toISOString() }).eq("trip_id", tripId).eq("id", inviteId).is("revoked_at", null).select("id");
            if (error) throw dbError(error);
            if (!data?.length) throw new ApiError(404, "no such invite link");
        },

        // what an open invite link leads to, for the page that asks whether to join. matches only on the hash of a
        // secret, like an agent token
        async inviteTrip(hash: string): Promise<{ tripId: string; ownerId: string; title: string; destination: string; startDate: string }> {
            const { data, error } = await invites().select("trip_id, expires_at, revoked_at").eq("token_hash", hash).maybeSingle();
            if (error) throw dbError(error);
            const inv = data as { trip_id: string; expires_at: string; revoked_at: string | null } | null;
            if (!inv || inv.revoked_at || new Date(inv.expires_at) <= new Date()) throw new ApiError(404, "this invite link has expired or was turned off; ask for a new one");
            const { data: trip, error: e2 } = await trips().select("id, user_id, title, intake").eq("id", inv.trip_id).maybeSingle();
            if (e2) throw dbError(e2);
            if (!trip) throw new ApiError(404, "the trip behind this invite link was deleted");
            const t = trip as { id: string; user_id: string; title: string; intake: Intake };
            return { tripId: t.id, ownerId: t.user_id, title: t.title, destination: t.intake?.destination ?? "", startDate: t.intake?.startDate ?? "" };
        },

        // joins the trip behind an invite link as a viewer, and puts the new member on its list of people.
        // returns the trip's id. a guest must create an account first, so a shared trip is never tied to one browser
        async acceptInvite(user: { id: string; name?: string | null; email?: string | null; anonymous?: boolean }, hash: string): Promise<string> {
            const trip = await this.inviteTrip(hash);
            if (trip.ownerId === user.id) return trip.tripId;
            if (user.anonymous) throw new ApiError(403, "create an account or sign in first, so the shared trip stays with you on every device");
            const { count, error: counting } = await members().select("user_id", { count: "exact", head: true }).eq("trip_id", trip.tripId);
            if (counting) throw dbError(counting);
            const { data: already } = await members().select("user_id").eq("trip_id", trip.tripId).eq("user_id", user.id).maybeSingle();
            if (!already && (count ?? 0) >= MAX_MEMBERS) throw new ApiError(409, `this trip is shared with ${MAX_MEMBERS} people already`);
            const { error } = await members().upsert({ trip_id: trip.tripId, user_id: user.id, role: "viewer" }, { onConflict: "trip_id,user_id", ignoreDuplicates: true });
            if (error) throw dbError(error);
            const { error: e2 } = await people().upsert({ trip_id: trip.tripId, user_id: user.id, name: personName(user) }, { onConflict: "trip_id,user_id", ignoreDuplicates: true });
            if (e2) throw dbError(e2);
            if (!already) await record(trip.tripId, user, "member_joined", "joined the trip through an invite link");
            return trip.tripId;
        },

        // the trip's members with their email, for its owner and its members
        async listMembers(userId: string, tripId: string): Promise<Member[]> {
            const { data: { data, error } } = await readAs(userId, tripId, () => members().select("user_id, role, created_at").eq("trip_id", tripId).order("created_at", { ascending: true }));
            if (error) throw dbError(error);
            const rows = data as { user_id: string; role: "viewer"; created_at: string }[];
            const users = await Promise.all(rows.map((r) => db.auth.admin.getUserById(r.user_id).then(({ data: u }) => u.user)));
            return rows.map((r, i) => ({ userId: r.user_id, role: r.role, joinedAt: r.created_at, email: users[i]?.email ?? null, name: nameOf(users[i]) }));
        },

        // the owner removes a member, or a member leaves. their place on the list of people stays (expenses may name
        // them) but is no longer tied to their account
        async removeMember(actor: Actor, tripId: string, memberId: string): Promise<void> {
            const { id: userId } = actorOf(actor);
            const role = await access(userId, tripId);
            if (role !== "owner" && memberId !== userId) throw new ApiError(403, "only the trip's owner can remove someone else");
            if (!UUID.test(memberId)) throw new ApiError(404, "no such member");
            const { data, error } = await members().delete().eq("trip_id", tripId).eq("user_id", memberId).select("user_id");
            if (error) throw dbError(error);
            if (!data?.length) throw new ApiError(404, "no such member");
            const { data: person, error: e2 } = await people().update({ user_id: null }).eq("trip_id", tripId).eq("user_id", memberId).select("name");
            if (e2) throw dbError(e2);
            const name = (person as { name: string }[] | null)?.[0]?.name ?? "a member";
            await record(tripId, actor, memberId === userId ? "member_left" : "member_removed", memberId === userId ? "left the trip" : `removed ${name} from the trip`);
        },

        // ---- an agent's planning work in progress, kept on the trip between tool calls ----

        async getWork(userId: string, id: string): Promise<unknown> {
            if (!UUID.test(id)) throw notFound();
            const { data, error } = await trips().select("work").eq("user_id", userId).eq("id", id).maybeSingle();
            if (error) throw dbError(error);
            if (!data) throw notFound();
            return (data as { work: unknown }).work ?? null;
        },

        // the work is the agent's scratch space: saving it does not change the plan or its version, so it never
        // conflicts with the website's saves. null clears it
        async saveWork(userId: string, id: string, work: unknown): Promise<void> {
            if (!UUID.test(id)) throw notFound();
            if (work !== null && JSON.stringify(work).length > MAX_TRIP_BYTES) throw new ApiError(413, "the planning work for this trip is too large");
            const { data, error } = await trips().update({ work }).eq("user_id", userId).eq("id", id).select("id");
            if (error) throw dbError(error);
            if (!data?.length) throw notFound();
        },

        // ---- agent tokens: only their hash is stored ----

        async listTokens(userId: string): Promise<AgentToken[]> {
            const { data, error } = await tokens().select(TOKEN_FIELDS).eq("user_id", userId).is("revoked_at", null).order("created_at", { ascending: false });
            if (error) throw dbError(error);
            return (data as TokenRow[]).map(tokenOut);
        },

        // clientId: the agent app that got it by signing in (OAuth). connecting that app again replaces the token it
        // had, so reconnecting never piles up tokens
        async createToken(userId: string, name: string, hash: string, prefix: string, clientId?: string): Promise<AgentToken> {
            if (clientId) {
                const { error: replacing } = await tokens().update({ revoked_at: new Date().toISOString() }).eq("user_id", userId).eq("client_id", clientId).is("revoked_at", null);
                if (replacing) throw dbError(replacing);
            }
            const { count, error: counting } = await tokens().select("id", { count: "exact", head: true }).eq("user_id", userId).is("revoked_at", null);
            if (counting) throw dbError(counting);
            if ((count ?? 0) >= MAX_TOKENS) throw new ApiError(409, `you already have ${MAX_TOKENS} agent tokens; revoke one on your profile first`);
            const { data, error } = await tokens()
                .insert({ user_id: userId, name, token_hash: hash, prefix, ...(clientId ? { client_id: clientId } : {}) })
                .select(TOKEN_FIELDS)
                .single();
            if (error) throw dbError(error);
            return tokenOut(data as TokenRow);
        },

        async revokeToken(userId: string, id: string): Promise<void> {
            if (!UUID.test(id)) throw notFound();
            const { data, error } = await tokens().update({ revoked_at: new Date().toISOString() }).eq("user_id", userId).eq("id", id).is("revoked_at", null).select("id");
            if (error) throw dbError(error);
            if (!data?.length) throw new ApiError(404, "no such token");
        },

        // the user a token belongs to, or null for an unknown or revoked one. the one query not filtered by a
        // user: finding out who is asking is its purpose, and it matches only on the hash of a secret
        async tokenUser(hash: string): Promise<string | null> {
            const { data, error } = await tokens().select("id, user_id").eq("token_hash", hash).is("revoked_at", null).maybeSingle();
            if (error) throw dbError(error);
            if (!data) return null;
            const row = data as { id: string; user_id: string };
            // when it was last used, for the /connect page; a failure here must not block the request
            void tokens().update({ last_used_at: new Date().toISOString() }).eq("id", row.id).then(({ error: e }) => e && console.error("supabase:", e.code, e.message));
            return row.user_id;
        },

        // ---- connecting an agent by signing in (OAuth, lib/oauth.ts) ----

        // an agent app registering itself. clients are not anyone's: an app registers before anyone signs in
        async registerClient(name: string, redirectUris: string[]): Promise<OAuthClient> {
            const { data, error } = await oauthClients().insert({ name, redirect_uris: redirectUris }).select("id, name, redirect_uris").single();
            if (error) throw dbError(error);
            return clientOut(data as ClientRow);
        },

        async oauthClient(id: string): Promise<OAuthClient | null> {
            if (!UUID.test(id)) return null;
            const { data, error } = await oauthClients().select("id, name, redirect_uris").eq("id", id).maybeSingle();
            if (error) throw dbError(error);
            return data ? clientOut(data as ClientRow) : null;
        },

        // a one-time code for the user's consent, kept by its hash
        async createCode(userId: string, code: { hash: string; clientId: string; redirectUri: string; challenge: string; expiresAt: Date }): Promise<void> {
            const { error } = await oauthCodes().insert({
                code_hash: code.hash,
                client_id: code.clientId,
                user_id: userId,
                redirect_uri: code.redirectUri,
                code_challenge: code.challenge,
                expires_at: code.expiresAt.toISOString(),
            });
            if (error) throw dbError(error);
        },

        // uses up a code: one statement marks it used only if it is unused and unexpired, so two requests racing
        // with the same code cannot both get a token. null for an unknown, used or expired code
        async useCode(hash: string): Promise<OAuthCode | null> {
            const now = new Date().toISOString();
            const { data, error } = await oauthCodes()
                .update({ used_at: now })
                .eq("code_hash", hash)
                .is("used_at", null)
                .gt("expires_at", now)
                .select("client_id, user_id, redirect_uri, code_challenge");
            if (error) throw dbError(error);
            const row = (data as { client_id: string; user_id: string; redirect_uri: string; code_challenge: string }[] | null)?.[0];
            // old codes are of no use to anyone; clear them now and then, without holding up the request
            void oauthCodes().delete().lt("expires_at", new Date(Date.now() - 86_400_000).toISOString()).then(({ error: e }) => e && console.error("supabase:", e.code, e.message));
            return row ? { clientId: row.client_id, userId: row.user_id, redirectUri: row.redirect_uri, challenge: row.code_challenge } : null;
        },

        // the name and email behind an agent token, so what the user's agent does is credited to them by name
        async agentUser(userId: string): Promise<{ id: string; name: string | null; email: string | null }> {
            const { data } = await db.auth.admin.getUserById(userId);
            return { id: userId, name: nameOf(data.user), email: data.user?.email ?? null };
        },

        // a "Report a problem" form, from a signed-in visitor (userId) or, if none, from nobody known. write only:
        // reports are read in the supabase dashboard, and no one but the secret key can read them (migration 0008)
        async saveReport(userId: string | null, report: BugReport): Promise<{ id: string }> {
            const { data, error } = await reports()
                .insert({
                    user_id: userId,
                    what_happened: report.whatHappened,
                    expected: report.expected || null,
                    contact_email: report.contactEmail || null,
                    page: report.page,
                    trip_id: report.tripId ?? null,
                    user_agent: report.userAgent || null,
                    reported_at: report.reportedAt ?? null,
                })
                .select("id")
                .single();
            if (error) throw dbError(error);
            return { id: (data as { id: string }).id };
        },
    };
}

// ---- problem reports --------------------------------------------------------------------------------------

// what the form sends; the server adds the user and its own time. the page is its path alone: a query or hash can
// carry an invite token or a sign-in, so neither is kept
export const BugReportSchema = z.object({
    whatHappened: z.string().trim().min(1).max(4000),
    expected: z.string().trim().max(2000).optional(),
    contactEmail: z.union([z.literal(""), z.string().trim().max(320).pipe(z.email())]).optional(),
    page: z
        .string()
        .max(2000)
        .regex(/^\/[^?#]*$/, "the page must be a path"),
    tripId: z.string().regex(UUID).nullable().optional(),
    userAgent: z.string().max(1000).optional(),
    reportedAt: z.iso.datetime({ offset: true }).optional(),
});

export type BugReport = z.infer<typeof BugReportSchema>;

// ---- history ----------------------------------------------------------------------------------------------

// who is acting: a user id, or the signed-in user with their name and email for the history
export type Actor = string | { id: string; name?: string | null; email?: string | null };

const actorOf = (a: Actor) => (typeof a === "string" ? { id: a, label: "someone" } : { id: a.id, label: (a.name?.trim() || a.email || "a guest").slice(0, 80) });

export type Action =
    | "expense_added"
    | "expense_changed"
    | "expense_deleted"
    | "receipt_added"
    | "receipt_removed"
    | "person_added"
    | "person_renamed"
    | "person_removed"
    | "member_joined"
    | "member_left"
    | "member_removed"
    | "payment_recorded"
    | "payment_confirmed"
    | "payment_removed";

export interface ActivityEntry {
    id: string;
    actorId: string | null;
    // the name they went by at the time
    actor: string;
    action: Action;
    summary: string;
    at: string;
}

export const MAX_ACTIVITY = 300;

// an expense in a few words, for the history: "42.50 USD for transport (CharlieCards) on 2027-01-17"
const describe = (e: Expense) => `${e.amount.toFixed(2)} ${e.currency} for ${e.category}${e.note ? ` (${e.note})` : ""}${e.day ? ` on ${e.day}` : ""}`;
// what an edit changed, field by field: "amount 9.50 → 11.00 USD, note added"
function changes(a: Expense, b: Expense): string {
    const out: string[] = [];
    if (a.amount !== b.amount || a.currency !== b.currency) out.push(`amount ${a.amount.toFixed(2)} ${a.currency} → ${b.amount.toFixed(2)} ${b.currency}`);
    if (a.category !== b.category) out.push(`${a.category} → ${b.category}`);
    if (a.day !== b.day) out.push(b.day ? `day → ${b.day}` : "no day");
    if (a.note !== b.note) out.push(b.note ? (a.note ? `note → "${b.note}"` : `note "${b.note}" added`) : "note removed");
    if (a.paidBy !== b.paidBy) out.push("who paid");
    if ((a.sharedWith ?? []).join() !== (b.sharedWith ?? []).join()) out.push("who shares it");
    return out.join(", ");
}

const snapshot = (e: Expense) => ({ amount: e.amount, currency: e.currency, category: e.category, note: e.note, day: e.day, paidBy: e.paidBy, sharedWith: e.sharedWith });

// ---- people and sharing -----------------------------------------------------------------------------------

export const MAX_PEOPLE = 50;
export const MAX_MEMBERS = 30;
export const MAX_INVITES = 10;

export const PersonNameSchema = z.string().trim().min(1).max(60);

export interface Invite {
    id: string;
    createdAt: string;
    expiresAt: string;
}

export interface Member {
    userId: string;
    role: "viewer";
    joinedAt: string;
    email: string | null;
    name: string | null;
}

interface InviteRow {
    id: string;
    created_at: string;
    expires_at: string;
}

const INVITE_FIELDS = "id, created_at, expires_at";
const inviteOut = (r: InviteRow): Invite => ({ id: r.id, createdAt: r.created_at, expiresAt: r.expires_at });

// the name an account goes by: the one they gave, or the part of their email before the @
function nameOf(u: { email?: string | null; user_metadata?: Record<string, unknown> } | null | undefined): string | null {
    const given = u?.user_metadata?.name ?? u?.user_metadata?.full_name;
    if (typeof given === "string" && given.trim()) return given.trim().slice(0, 60);
    return u?.email ? u.email.split("@")[0].slice(0, 60) : null;
}

const personName = (u: { name?: string | null; email?: string | null }) => (u.name?.trim() || u.email?.split("@")[0] || "Trip owner").slice(0, 60);

// ---- agent tokens -----------------------------------------------------------------------------------------

export const MAX_TOKENS = 10;

export interface AgentToken {
    id: string;
    name: string;
    prefix: string;
    createdAt: string;
    lastUsedAt: string | null;
}

interface TokenRow {
    id: string;
    name: string;
    prefix: string;
    created_at: string;
    last_used_at: string | null;
}

const TOKEN_FIELDS = "id, name, prefix, created_at, last_used_at";

const tokenOut = (r: TokenRow): AgentToken => ({ id: r.id, name: r.name, prefix: r.prefix, createdAt: r.created_at, lastUsedAt: r.last_used_at });

// ---- OAuth clients and codes ------------------------------------------------------------------------------

export interface OAuthClient {
    id: string;
    name: string;
    redirectUris: string[];
}

export interface OAuthCode {
    clientId: string;
    userId: string;
    redirectUri: string;
    challenge: string;
}

interface ClientRow {
    id: string;
    name: string;
    redirect_uris: string[];
}

const clientOut = (r: ClientRow): OAuthClient => ({ id: r.id, name: r.name, redirectUris: r.redirect_uris });

export type Store = ReturnType<typeof createStore>;

let store: Store | undefined;

export function tripStore(): Store {
    store ??= createStore(supabaseAdmin());
    return store;
}
