import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// the server's supabase client. it holds the secret key, which bypasses row level security, so it must never
// reach the browser: the server-only import makes any client-side import a build error. code that uses it
// filters by the signed-in user itself (lib/store.ts)

let admin: SupabaseClient | undefined;

export function supabaseConfigured() {
    return !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
}

export function supabaseAdmin(): SupabaseClient {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("saving trips needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env");
    admin ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    return admin;
}

// a session for an account whose password this server holds: the class demo's account (lib/demoSeed.ts), signed in
// from /demo. it uses the public key, like a browser would, so the session is an ordinary one
export async function passwordSession(email: string, password: string): Promise<{ access_token: string; refresh_token: string }> {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error("accounts are not set up on this server (Supabase is not configured)");
    const anon = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await anon.auth.signInWithPassword({ email, password });
    if (error || !data.session) throw new Error(error?.message ?? "the demo account could not sign in");
    return { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
}
