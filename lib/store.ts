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
    // a table or column was never created: point at the fix
    if (error.code === "42P01" || error.code === "PGRST205" || error.code === "42703" || error.code === "PGRST204") {
        return new ApiError(503, "the database is not up to date; run the files in supabase/migrations, in order, in the Supabase SQL Editor");
    }
    console.error("supabase:", error.code, error.message);
    return new ApiError(500, "the database could not save or load the trip");
}

const notFound = () => new ApiError(404, "no such trip");

const saved = (row: { id: string; version: number; updated_at: string }): SavedVersion => ({ id: row.id, version: row.version, updatedAt: row.updated_at });

export function createStore(db: SupabaseClient) {
    const trips = () => db.from("trips");
    const tokens = () => db.from("agent_tokens");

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

        // just the version and time of the last save, for an open page checking whether the trip changed elsewhere
        async version(userId: string, id: string): Promise<SavedVersion> {
            if (!UUID.test(id)) throw notFound();
            const { data, error } = await trips().select("id, version, updated_at").eq("user_id", userId).eq("id", id).maybeSingle();
            if (error) throw dbError(error);
            if (!data) throw notFound();
            return saved(data as { id: string; version: number; updated_at: string });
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

        // a guest's trips, and what they spent, moved to the account they signed in to (lib/carry.ts checks
        // that the caller was that guest). returns how many trips moved
        async moveTrips(fromUserId: string, toUserId: string): Promise<number> {
            const { data, error } = await trips().update({ user_id: toUserId }).eq("user_id", fromUserId).select("id");
            if (error) throw dbError(error);
            const { error: spent } = await db.from("expenses").update({ user_id: toUserId }).eq("user_id", fromUserId);
            if (spent) throw dbError(spent);
            return data?.length ?? 0;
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

        async createToken(userId: string, name: string, hash: string, prefix: string): Promise<AgentToken> {
            const { count, error: counting } = await tokens().select("id", { count: "exact", head: true }).eq("user_id", userId).is("revoked_at", null);
            if (counting) throw dbError(counting);
            if ((count ?? 0) >= MAX_TOKENS) throw new ApiError(409, `you already have ${MAX_TOKENS} agent tokens; revoke one first`);
            const { data, error } = await tokens().insert({ user_id: userId, name, token_hash: hash, prefix }).select(TOKEN_FIELDS).single();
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
    };
}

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

export type Store = ReturnType<typeof createStore>;

let store: Store | undefined;

export function tripStore(): Store {
    store ??= createStore(supabaseAdmin());
    return store;
}
