import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// the browser's supabase client, with the public (anon / publishable) key only. it is used for one thing:
// signing the visitor in, anonymously, so the server can tell whose trips are whose. all trip reads and
// writes go through the app's own /api/trips routes with that sign-in's access token

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// without these the app still plans trips, it just cannot save them
export const savingAvailable = !!url && !!anonKey;

let client: SupabaseClient | undefined;

function supabaseBrowser(): SupabaseClient {
    if (!url || !anonKey) throw new Error("saving trips is not set up on this server");
    client ??= createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    return client;
}

// the visitor's access token, signing them in anonymously the first time. the session is kept in the
// browser's storage, so the same visitor keeps their trips across reloads on this device
export async function ensureSession(): Promise<string> {
    const auth = supabaseBrowser().auth;
    const { data } = await auth.getSession();
    if (data.session) return data.session.access_token;
    const { data: signedIn, error } = await auth.signInAnonymously();
    if (error || !signedIn.session) {
        const why = error?.message ?? "no session returned";
        // the most likely cause on a new project, said in words that point at the fix
        throw new Error(/anonymous/i.test(why) ? "anonymous sign-ins are turned off; enable them in Supabase under Authentication, Sign In / Providers" : `could not sign in: ${why}`);
    }
    return signedIn.session.access_token;
}

// fetch with the visitor's access token, for the /api/trips routes
export async function authedFetch(input: string, init: RequestInit = {}): Promise<Response> {
    const token = await ensureSession();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    return fetch(input, { ...init, headers });
}
