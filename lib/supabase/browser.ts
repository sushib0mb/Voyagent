import { createClient, type AuthError, type SupabaseClient } from "@supabase/supabase-js";
import { accountOf, authMessage, type Account } from "../account";
import { forgetKey } from "../browserKey";
import { followVersion } from "../liveTrip";

// the browser's supabase client, with the public (anon / publishable) key only. it is used for two things:
// signing the visitor in, so the server can tell whose trips are whose, and hearing when one of their trips
// changes (watchTrip). a visitor starts as an anonymous user
// and can create an account or sign in (password or google), then bring their guest trips along (lib/guestCarry.ts). all trip reads and
// writes go through the app's own /api/trips routes with that sign-in's access token

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// without these there are no accounts, so nothing can be saved or planned
export const savingAvailable = !!url && !!anonKey;

let client: SupabaseClient | undefined;

// set when the visitor arrives from a password-reset link
let recovering = false;
const recoveryListeners = new Set<(recovering: boolean) => void>();

// creating the client also picks up the session from google's or a reset link's redirect in the address bar
function supabaseBrowser(): SupabaseClient {
    if (!url || !anonKey) throw new Error("accounts are not set up on this server (Supabase is not configured)");
    if (!client) {
        client = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
        // registered at once: supabase announces a reset link just after it reads the address
        client.auth.onAuthStateChange((event) => {
            if (event !== "PASSWORD_RECOVERY") return;
            recovering = true;
            recoveryListeners.forEach((f) => f(true));
        });
    }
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

// calls back with the trip's version whenever it may have been saved elsewhere, e.g. by the user's agent over MCP
// (each version at most once). realtime pushes it, and a light version check backs it up (lib/liveTrip.ts).
// row level security lets only the trip's owner hear about it. returns the unsubscribe function
export function watchTrip(id: string, onVersion: (version: number) => void): () => void {
    return followVersion({
        onVersion,
        fetchVersion: async () => {
            const res = await authedFetch(`/api/trips/${encodeURIComponent(id)}?only=version`);
            if (!res.ok) return null;
            const body = (await res.json()) as { version?: unknown };
            return typeof body.version === "number" ? body.version : null;
        },
        listen: (report, onConnected) => listenToTrip(id, report, onConnected),
        isVisible: () => document.visibilityState === "visible",
        onWake: (wake) => {
            const onVisible = () => document.visibilityState === "visible" && wake();
            document.addEventListener("visibilitychange", onVisible);
            window.addEventListener("online", wake);
            return () => {
                document.removeEventListener("visibilitychange", onVisible);
                window.removeEventListener("online", wake);
            };
        },
    });
}

// the realtime push for one trip
function listenToTrip(id: string, report: (version: number) => void, onConnected: (connected: boolean) => void): () => void {
    const db = supabaseBrowser();
    let channel: ReturnType<SupabaseClient["channel"]> | undefined;
    let stopped = false;
    // the channel must join with the user's token, not the public key, or row level security hides every
    // change: so the token is in place before joining
    void ensureSession()
        .then((token) => db.realtime.setAuth(token))
        .then(() => {
            if (stopped) return;
            channel = db
                .channel(`trip-${id}`)
                .on("postgres_changes", { event: "UPDATE", schema: "public", table: "trips", filter: `id=eq.${id}` }, (change) => {
                    // a large row arrives without its big columns, but id and version are always there
                    const row = change.new as { id?: unknown; version?: unknown };
                    if (row.id === id && typeof row.version === "number") report(row.version);
                })
                .subscribe((status, err) => {
                    onConnected(status === "SUBSCRIBED");
                    // the page still works without the push (the version check covers it); say why it is off
                    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") console.warn(`live updates fall back to checking: ${status}${err ? ` ${err.message}` : ""}`);
                });
        })
        .catch(() => onConnected(false));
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

// where google and the emails lead back to (the profile, or the invite page); it must be in the project's allowed
// redirect urls
const returnTo = (path = "/account") => `${window.location.origin}${path}`;

// creates an account with an email and password. resolves to "signed-in", or to "confirm" when the project still
// asks new users to confirm their email first (Supabase, Authentication, Sign In / Providers, Email, Confirm email)
export async function signUpWithPassword(email: string, password: string, name?: string, back?: string): Promise<"signed-in" | "confirm"> {
    const { data, error } = await supabaseBrowser().auth.signUp({ email, password, options: { emailRedirectTo: returnTo(back), data: name ? { name } : undefined } });
    check(error);
    // with confirmation on, supabase hides whether the address was taken: an existing one comes back with no identities
    if (data.user && !data.session && data.user.identities?.length === 0) throw new Error(authMessage({ code: "user_already_exists", message: "" }));
    return data.session ? "signed-in" : "confirm";
}

export async function signInWithPassword(email: string, password: string) {
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email, password });
    check(error);
}

// leaves for google's sign-in page; it comes back to /account signed in
export async function signInWithGoogle(back?: string) {
    // asked first: with google turned off, supabase would show the visitor a bare error page instead
    const settings = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: anonKey ?? "" } })
        .then((r) => (r.ok ? (r.json() as Promise<{ external?: { google?: boolean } }>) : null))
        .catch(() => null);
    if (settings && !settings.external?.google) throw new Error(authMessage({ message: "provider is not enabled" }));
    const { error } = await supabaseBrowser().auth.signInWithOAuth({ provider: "google", options: { redirectTo: returnTo(back) } });
    check(error);
}

// the one email left: a link that signs the user in to choose a new password (watchRecovery)
export async function sendPasswordReset(email: string) {
    const { error } = await supabaseBrowser().auth.resetPasswordForEmail(email, { redirectTo: returnTo() });
    check(error);
}

// for a signed-in user: after a reset link, or to change it
export async function setPassword(password: string) {
    const { error } = await supabaseBrowser().auth.updateUser({ password });
    check(error);
    recovering = false;
    recoveryListeners.forEach((f) => f(false));
}

// the name the signed-in user goes by, kept with their account (shown to people they share trips with)
export async function setName(name: string) {
    const { error } = await supabaseBrowser().auth.updateUser({ data: { name } });
    check(error);
}

// a new email for the signed-in user. supabase sends a confirmation link (to the new address, and to the old one
// when the project asks for both); the email changes once it is opened
export async function changeEmail(email: string) {
    const { error } = await supabaseBrowser().auth.updateUser({ email }, { emailRedirectTo: returnTo() });
    check(error);
}

// calls back with whether the visitor arrived from a password-reset link and still has to pick a new password.
// returns the unsubscribe function
export function watchRecovery(onChange: (recovering: boolean) => void): () => void {
    supabaseBrowser();
    recoveryListeners.add(onChange);
    onChange(recovering);
    return () => void recoveryListeners.delete(onChange);
}

// signs out this device only, and removes the user's saved api key, which belongs to them, not the browser
export async function signOut() {
    const { error } = await supabaseBrowser().auth.signOut({ scope: "local" });
    check(error);
    forgetKey();
}
