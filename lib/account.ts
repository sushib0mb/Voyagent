// who the visitor is, as the pages see it, and sign-in failures in plain words. no database and no network, so
// both are easy to test

export type Account =
    // no session yet: nothing has been saved or planned in this browser
    | { kind: "none" }
    // an anonymous user: the trips live only in this browser's session
    | { kind: "guest"; id: string }
    // a guest who asked to link an email and has not confirmed it yet
    | { kind: "pending"; id: string; email: string }
    | { kind: "member"; id: string; email: string };

// the fields of a supabase user this needs
export interface AuthUser {
    id: string;
    email?: string;
    new_email?: string;
    is_anonymous?: boolean;
}

export function accountOf(user: AuthUser | null | undefined): Account {
    if (!user) return { kind: "none" };
    if (!user.is_anonymous && user.email) return { kind: "member", id: user.id, email: user.email };
    if (user.new_email) return { kind: "pending", id: user.id, email: user.new_email };
    return { kind: "guest", id: user.id };
}

const MESSAGES: Record<string, string> = {
    email_exists: "that email already has an account; sign in to it instead",
    user_already_exists: "that email already has an account; sign in to it instead",
    otp_disabled: "there is no account with that email; to create one, save your guest account with it",
    otp_expired: "that code or link is wrong or has expired; ask for a new one",
    // the whole site's limit, not this visitor's: supabase's built-in sender allows only a few emails an hour
    over_email_send_rate_limit:
        "the site has sent as many emails as its email service allows for now (a few per hour); try again within the hour. If you already confirmed your email in this browser, you are signed in and do not need another email",
    over_request_rate_limit: "too many attempts; wait a minute and try again",
    email_address_invalid: "that email address was not accepted; use a real address",
    email_address_not_authorized:
        "this server's email service may not send to that address; the project owner needs to set up custom SMTP in Supabase",
    email_provider_disabled: "email sign-in is turned off on this server (Supabase, Authentication, Sign In / Providers, Email)",
    manual_linking_disabled: "linking an email is turned off on this server (Supabase, Authentication, Sign In / Providers, Allow manual linking)",
    anonymous_provider_disabled: "guest sign-in is turned off on this server (Supabase, Authentication, Sign In / Providers, Anonymous sign-ins)",
};

// supabase's auth errors carry a code; anything unknown keeps its own message
export function authMessage(error: { code?: string; message: string }): string {
    return (error.code && MESSAGES[error.code]) || error.message;
}
