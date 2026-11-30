// whose anthropic api key a plan run uses. a user may bring their own: it stays in their browser, arrives with
// each plan request in a header, is used for that run only, and is never stored, logged or sent back

export const KEY_HEADER = "x-anthropic-key";

// what the server is set up to do
export interface ServerKeys {
    // REQUIRE_USER_KEY is on: the owner's key is never spent on a visitor's run
    requireUserKey: boolean;
    // ANTHROPIC_API_KEY (or an auth token) is set
    hasServerKey: boolean;
}

// run with `userKey`, or with the server's own key when it is undefined; or refuse, with what to tell the user
export type KeyChoice = { ok: true; userKey?: string } | { ok: false; status: 403 | 503; reason: string };

export const NEEDS_OWN_KEY = "this server needs your own Anthropic API key to plan; add it on the Account page";
export const NO_KEY_AT_ALL = "no Claude API key: add yours on the Account page, or set ANTHROPIC_API_KEY on the server";

export function serverKeys(env: Record<string, string | undefined> = process.env): ServerKeys {
    const flag = env.REQUIRE_USER_KEY?.trim().toLowerCase();
    return {
        // anything but an explicit "off" turns it on, so a typo cannot quietly spend the owner's money
        requireUserKey: !!flag && !["false", "0", "no", "off"].includes(flag),
        hasServerKey: !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN),
    };
}

// the user's key from the request: null when none was sent, undefined when what was sent cannot be a key
// (spaces, control or non-ascii characters, or far too long)
export function readUserKey(req: Request): string | null | undefined {
    const value = req.headers.get(KEY_HEADER)?.trim();
    if (!value) return null;
    return /^[\x21-\x7e]{1,300}$/.test(value) ? value : undefined;
}

export function chooseKey(userKey: string | null, server: ServerKeys): KeyChoice {
    if (userKey) return { ok: true, userKey };
    // the policy is checked first: a required user key holds even when the server has a key of its own
    if (server.requireUserKey) return { ok: false, status: 403, reason: NEEDS_OWN_KEY };
    if (!server.hasServerKey) return { ok: false, status: 503, reason: NO_KEY_AT_ALL };
    return { ok: true };
}

// removes the key from any text on its way to the browser or a log, in case an error message quotes it
export function redact(text: string, key: string | undefined): string {
    return key ? text.split(key).join("[your API key]") : text;
}
