import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ApiError } from "./auth";
import { supabaseAdmin } from "./supabase/server";
import type { Draft, Evaluation, Intake, Registry } from "./types";

// saved trips. this is the only module that talks to the database: it runs with the secret key, which
// bypasses row level security, so every query here filters by the user it is acting for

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
    adults: z.number().int().min(0).max(50),
    kids: z.number().int().min(0).max(50),
    budget: z.number().min(0),
    currency: z.string().max(10),
    getAround: z.enum(["transit", "car", "mix"]),
    maxWalkMin: z.number().min(0).max(240),
    carDailyRate: z.number().min(0),
    pace: z.enum(["relaxed", "normal", "packed"]),
    interests: z.string().max(2000),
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

// a whole plan with its route shapes is a few hundred kB; this leaves room and still stops abuse
export const MAX_TRIP_BYTES = 4_000_000;

export type TripInput = z.infer<typeof TripInputSchema>;

// ---- output -----------------------------------------------------------------------------------------------

export interface TripSummary {
    id: string;
    title: string;
    version: number;
    updatedAt: string;
    destination: string;
    startDate: string;
    nights: number;
}

export interface Trip {
    id: string;
    title: string;
    version: number;
    updatedAt: string;
    intake: Intake;
    draft: Draft;
    evaluation: Evaluation;
    registry: Registry;
}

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

const defaultTitle = (intake: Intake) => `${intake.destination.trim() || "Trip"}, ${intake.startDate}`;

// a database failure as an ApiError; the details go to the server log, not to the visitor
function dbError(error: PostgrestError): ApiError {
    // the tables were never created: point at the fix
    if (error.code === "42P01" || error.code === "PGRST205") {
        return new ApiError(503, "the trips table does not exist yet; run supabase/migrations/0001_trips_and_expenses.sql in the Supabase SQL Editor");
    }
    console.error("supabase:", error.code, error.message);
    return new ApiError(500, "the database could not save or load the trip");
}

const notFound = () => new ApiError(404, "no such trip");

const saved = (row: { id: string; version: number; updated_at: string }): SavedVersion => ({ id: row.id, version: row.version, updatedAt: row.updated_at });

export function createStore(db: SupabaseClient) {
    const trips = () => db.from("trips");

    return {
        async list(userId: string): Promise<TripSummary[]> {
            const { data, error } = await trips().select("id, title, version, updated_at, intake").eq("user_id", userId).order("updated_at", { ascending: false }).limit(100);
            if (error) throw dbError(error);
            return (data as Pick<TripRow, "id" | "title" | "version" | "updated_at" | "intake">[]).map((r) => ({
                id: r.id,
                title: r.title,
                version: r.version,
                updatedAt: r.updated_at,
                destination: r.intake?.destination ?? "",
                startDate: r.intake?.startDate ?? "",
                nights: r.intake?.nights ?? 0,
            }));
        },

        async get(userId: string, id: string): Promise<Trip> {
            if (!UUID.test(id)) throw notFound();
            const { data, error } = await trips().select("id, title, version, updated_at, intake, draft, evaluation, registry").eq("user_id", userId).eq("id", id).maybeSingle();
            if (error) throw dbError(error);
            if (!data) throw notFound();
            const r = data as TripRow;
            return { id: r.id, title: r.title, version: r.version, updatedAt: r.updated_at, intake: r.intake, draft: r.draft, evaluation: r.evaluation, registry: r.registry };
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

        async remove(userId: string, id: string): Promise<void> {
            if (!UUID.test(id)) throw notFound();
            const { data, error } = await trips().delete().eq("user_id", userId).eq("id", id).select("id");
            if (error) throw dbError(error);
            if (!data?.length) throw notFound();
        },
    };
}

export type Store = ReturnType<typeof createStore>;

let store: Store | undefined;

export function tripStore(): Store {
    store ??= createStore(supabaseAdmin());
    return store;
}
