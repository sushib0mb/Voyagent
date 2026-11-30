import { createClient, type AuthError, type SupabaseClient } from "@supabase/supabase-js";
import { accountOf, authMessage, type Account } from "../account";
import { forgetKey } from "../browserKey";

// the browser's supabase client, with the public (anon / publishable) key only. it is used for two things:
// signing the visitor in, so the server can tell whose trips are whose, and hearing when one of their trips
// changes (watchTrip). a visitor starts as an anonymous user
// and can link an email to keep the same user, and so the same trips, on other devices. all trip reads and
// writes go through the app's own /api/trips routes with that sign-in's access token

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// without these there are no accounts, so nothing can be saved or planned
export const savingAvailable = !!url && !!anonKey;

let client: SupabaseClient | undefined;

// creating the client also picks up the session from an emailed sign-in link in the address bar
function supabaseBrowser(): SupabaseClient {
    if (!url || !anonKey) throw new Error("accounts are not set up on this server (Supabase is not configured)");
    client ??= createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    return client;
}

// shared, so parts of a page asking at the same moment never create two anonymous users
let signingIn: Promise<string> | undefined;

// the visitor's access token, signing them in anonymously the first time. the session is kept in the
// browser's storage, so the same visitor keeps their trips across reloads on this device
export async function ensureSession(): Promise<string> {
    const auth = supabaseBrowser().auth;
    const { data } = await auth.getSession();
    if (data.session) return data.session.access_token;
    signingIn ??= auth
        .signInAnonymously()
        .then(({ data, error }) => {
            if (error || !data.session) throw new Error(error ? authMessage(error) : "could not sign in: no session returned");
            return data.session.access_token;
        })
        .finally(() => (signingIn = undefined));
    return signingIn;
}

// fetch with the visitor's access token, for the app's own api routes
export async function authedFetch(input: string, init: RequestInit = {}): Promise<Response> {
    const token = await ensureSession();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    return fetch(input, { ...init, headers });
}

// calls back with the trip's new version whenever it is saved anywhere, e.g. by the user's agent over MCP.
// row level security lets only the trip's owner hear about it. returns the unsubscribe function
export function watchTrip(id: string, onVersion: (version: number) => void): () => void {
    const db = supabaseBrowser();
    let channel: ReturnType<SupabaseClient["channel"]> | undefined;
    let stopped = false;
    // the realtime connection must carry the user's token, or row level security hides every change
    void ensureSession().then((token) => {
        if (stopped) return;
        void db.realtime.setAuth(token);
        channel = db
            .channel(`trip-${id}`)
            // all of the user's trips, picked out here: a server-side id filter delivered nothing in testing,
            // and large rows arrive without their big columns, but id and version are always there
            .on("postgres_changes", { event: "UPDATE", schema: "public", table: "trips" }, (change) => {
                const row = change.new as { id?: unknown; version?: unknown };
                if (row.id === id && typeof row.version === "number") onVersion(row.version);
            })
            .subscribe((status, err) => {
                // the page still works without live updates; say why they are off
                if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") console.warn(`live updates are off for this trip: ${status}${err ? ` ${err.message}` : ""}`);
            });
    });
    return () => {
        stopped = true;
        if (channel) void db.removeChannel(channel);
    };
}

// ---- accounts ---------------------------------------------------------------------------------------------

// calls back with the current account now and on every change, including changes made in another tab. it only
// reads the session; it never creates one. returns the unsubscribe function
export function watchAccount(onChange: (account: Account) => void): () => void {
    const { data } = supabaseBrowser().auth.onAuthStateChange((_event, session) => onChange(accountOf(session?.user)));
    return () => data.subscription.unsubscribe();
}

function check(error: AuthError | null) {
    if (error) throw new Error(authMessage(error));
}

// where the links in supabase's emails lead back to; it must be in the project's allowed redirect urls
const returnTo = () => `${window.location.origin}/account`;

// asks to link an email to the current (anonymous) user. supabase emails a confirmation; once it is used, the
// same user is permanent. resolves to the account as it stands: "pending", or "member" when the project does not
// require confirmation
export async function linkEmail(email: string): Promise<Account> {
    await ensureSession();
    const { data, error } = await supabaseBrowser().auth.updateUser({ email }, { emailRedirectTo: returnTo() });
    check(error);
    return accountOf(data.user);
}

// confirms a linked email with the code from the email, for when the link cannot be opened in this browser
export async function confirmLinkCode(email: string, token: string) {
    const { error } = await supabaseBrowser().auth.verifyOtp({ email, token, type: "email_change" });
    check(error);
}

// picks up a confirmation made elsewhere, e.g. a link opened on a phone
export async function refreshAccount(): Promise<Account> {
    const { data, error } = await supabaseBrowser().auth.refreshSession();
    check(error);
    return accountOf(data.user);
}

// emails a returning user a sign-in link and code. it never creates an account
export async function sendSignInEmail(email: string) {
    const { error } = await supabaseBrowser().auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: returnTo() } });
    check(error);
}

export async function signInWithCode(email: string, token: string) {
    const { error } = await supabaseBrowser().auth.verifyOtp({ email, token, type: "email" });
    check(error);
}

// signs out this device only, and removes the user's saved api key, which belongs to them, not the browser
export async function signOut() {
    const { error } = await supabaseBrowser().auth.signOut({ scope: "local" });
    check(error);
    forgetKey();
}
