// who the visitor is, as the pages see it, and sign-in failures in plain words. no database and no network, so
// both are easy to test

export type Account =
    // no session yet: nothing has been saved or planned in this browser
    | { kind: "none" }
    // an anonymous user: the trips live only in this browser's session
    | { kind: "guest"; id: string }
    // a guest who asked to link an email under the old email sign-in and never confirmed it; treated as a guest
    | { kind: "pending"; id: string; email: string }
    | { kind: "member"; id: string; email: string; name: string | null };

// the fields of a supabase user this needs
export interface AuthUser {
    id: string;
    email?: string;
    new_email?: string;
    is_anonymous?: boolean;
    // the name given at sign-up or on the profile; google fills it in too
    user_metadata?: Record<string, unknown>;
}

// the name a user goes by, when they gave one
export function nameOf(user: AuthUser | null | undefined): string | null {
    const name = user?.user_metadata?.name ?? user?.user_metadata?.full_name;
    return typeof name === "string" && name.trim() ? name.trim() : null;
}

export const MAX_NAME = 60;

export function accountOf(user: AuthUser | null | undefined): Account {
    if (!user) return { kind: "none" };
    if (!user.is_anonymous && user.email) return { kind: "member", id: user.id, email: user.email, name: nameOf(user) };
    if (user.new_email) return { kind: "pending", id: user.id, email: user.new_email };
    return { kind: "guest", id: user.id };
}

const MESSAGES: Record<string, string> = {
    email_exists: "that email already has an account; sign in to it instead (or reset its password)",
    user_already_exists: "that email already has an account; sign in to it instead (or reset its password)",
    invalid_credentials: "wrong email or password. If you made your account with Google or an emailed code, use Google or reset your password",
    email_not_confirmed: "confirm your email first: open the link we sent when you created the account",
    weak_password: "choose a longer password (at least 8 characters, not a common one)",
    same_password: "that is already your password",
    signup_disabled: "new accounts are turned off on this server",
    reauthentication_needed: "for safety, sign out and use \"forgot password\" to set a new one",
    otp_expired: "that link is wrong or has expired; ask for a new one",
    // the whole site's limit, not this visitor's: supabase's built-in sender allows only a few emails an hour
    over_email_send_rate_limit: "the site has sent as many emails as its email service allows for now (a few per hour); try again within the hour",
    over_request_rate_limit: "too many attempts; wait a minute and try again",
    email_address_invalid: "that email address was not accepted; use a real address",
    email_address_not_authorized:
        "this server's email service may not send to that address; the project owner needs to set up custom SMTP in Supabase",
    email_provider_disabled: "email sign-in is turned off on this server (Supabase, Authentication, Sign In / Providers, Email)",
    anonymous_provider_disabled: "guest sign-in is turned off on this server (Supabase, Authentication, Sign In / Providers, Anonymous sign-ins)",
};

// supabase's auth errors carry a code; anything unknown keeps its own message
export function authMessage(error: { code?: string; message: string }): string {
    if (/provider is not enabled/i.test(error.message)) return "Google sign-in is not turned on for this server yet (Supabase, Authentication, Sign In / Providers, Google)";
    return (error.code && MESSAGES[error.code]) || error.message;
}

// the browser's own check before asking supabase, which has the final say
export function passwordProblem(password: string, again?: string): string | null {
    if (password.length < 8) return "use at least 8 characters for your password";
    if (again !== undefined && password !== again) return "the two passwords are different";
    return null;
}
