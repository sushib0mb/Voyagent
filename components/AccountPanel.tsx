"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Unfold from "@/components/Unfold";
import { startOver, useAccount } from "@/components/useAccount";
import { MAX_NAME, passwordProblem } from "@/lib/account";
import { claimCarry, pendingCarry, prepareCarry } from "@/lib/guestCarry";
import {
    changeEmail,
    googleEnabled,
    savingAvailable,
    sendPasswordReset,
    setName,
    setPassword,
    signInWithGoogle,
    signInWithPassword,
    signUpWithPassword,
    watchRecovery,
} from "@/lib/supabase/browser";

type Mode = "signin" | "signup" | "reset";

// the account page's content: sign in or create an account (with a name) using a password or Google, reset a
// forgotten password; once signed in, change the name, email or password. signing out is in the site's menu
// (components/AccountNav.tsx). a guest's trips can come along (lib/guestCarry.ts)
// back: where to go once signed in (and where google and the confirmation email lead back to); the invite page
// passes /join, so someone invited to a trip never wanders into the rest of the app first
// onWaiting: told when the panel is waiting for a new account's email to be confirmed, so the page can hide the rest
export default function AccountPanel({ back, onWaiting }: { back?: string; onWaiting?: (waiting: boolean) => void } = {}) {
    const [account] = useAccount();
    const [mode, setMode] = useState<Mode>(back ? "signup" : "signin");
    // set once an account is made and supabase wants the email confirmed before the first sign-in
    const [confirmSent, setConfirmSent] = useState<string | null>(null);
    // the new account's email and password, kept in memory only, so this tab can sign in by itself once the link is
    // opened (here, in another tab, or on a phone) instead of asking for the password again
    const pendingLogin = useRef<{ email: string; password: string } | null>(null);
    // arrived from a password-reset link: the user is signed in and must choose a new password
    const [recovering, setRecovering] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    // which of the signed-in user's details is being changed
    const [editing, setEditing] = useState<"name" | "email" | "password" | null>(null);
    // the google button only shows once supabase says google sign-in is on (or could not say), never a dead one
    const [google, setGoogle] = useState(false);

    useEffect(() => {
        if (!savingAvailable) return;
        let live = true;
        void googleEnabled().then((on) => live && setGoogle(on !== false));
        return () => {
            live = false;
        };
    }, []);

    useEffect(() => {
        if (!savingAvailable) return;
        return watchRecovery(setRecovering);
    }, []);

    // a failed google sign-in or a used reset link comes back here with the reason in the address
    useEffect(() => {
        const params = new URLSearchParams(window.location.hash.slice(1) || window.location.search.slice(1));
        const reason = params.get("error_description");
        // the address is only readable in the browser, so it is picked up after the first render
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (reason) setError(`signing in did not work: ${reason}`);
    }, []);

    const waiting = !!confirmSent && account?.kind !== "member";
    useEffect(() => onWaiting?.(waiting), [waiting, onWaiting]);

    // while waiting for the confirmation: try the new account's sign-in when the visitor comes back to this tab and
    // every 20 seconds while it is in front, for 15 minutes. until the link is opened supabase answers "confirm your
    // email first"; the first success signs in and opens the trips. sparing, because sign-ins are rate limited per address
    useEffect(() => {
        if (!confirmSent || !pendingLogin.current) return;
        const login = pendingLogin.current;
        const until = Date.now() + 15 * 60_000;
        let trying = false;
        let done = false;
        const attempt = async () => {
            if (done || trying || document.visibilityState !== "visible" || Date.now() > until) return;
            trying = true;
            try {
                await signInWithPassword(login.email, login.password);
                done = true;
                pendingLogin.current = null;
                // a brand-new account made from this guest: its trips come along without asking
                const carry = pendingCarry();
                if (carry) await claimCarry(carry.pass).catch(() => undefined);
                startOver(back ?? "/trips");
            } catch {
                // not confirmed yet (or a brief failure): the next try will tell
            } finally {
                trying = false;
            }
        };
        const timer = window.setInterval(attempt, 20_000);
        const onBack = () => void attempt();
        document.addEventListener("visibilitychange", onBack);
        window.addEventListener("focus", onBack);
        return () => {
            done = true;
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", onBack);
            window.removeEventListener("focus", onBack);
        };
    }, [confirmSent, back]);

    function act(work: () => Promise<string | void>) {
        setBusy(true);
        setError(null);
        setMessage(null);
        work()
            .then((m) => setMessage(m ?? null))
            .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
            .finally(() => setBusy(false));
    }

    const isGuest = account?.kind === "guest" || account?.kind === "pending";

    // signing in replaces this browser's guest; keep a way to bring its trips along (the offer shows after)
    const keepGuestTrips = async () => {
        if (isGuest) await prepareCarry();
    };

    const signIn = (email: string, password: string) =>
        act(async () => {
            await keepGuestTrips();
            await signInWithPassword(email, password);
            // a full page load, so the pages start over as the new user
            startOver(back ?? "/trips");
        });

    const signUp = (email: string, password: string, name?: string) =>
        act(async () => {
            await keepGuestTrips();
            const result = await signUpWithPassword(email, password, name, back);
            if (result === "confirm") {
                pendingLogin.current = { email, password };
                setMode("signin");
                setConfirmSent(email);
                return;
            }
            // a brand-new account made from this guest: its trips come along without asking
            const carry = pendingCarry();
            if (carry) await claimCarry(carry.pass).catch(() => undefined);
            startOver(back ?? "/trips");
        });

    const withGoogle = () =>
        act(async () => {
            await keepGuestTrips();
            await signInWithGoogle(back);
        });

    const reset = (email: string) =>
        act(async () => {
            await sendPasswordReset(email);
            return `if ${email} has an account, we sent it a link to choose a new password`;
        });

    const newPassword = (password: string) =>
        act(async () => {
            await setPassword(password);
            return "your new password is saved";
        });

    const saveName = (name: string) =>
        act(async () => {
            await setName(name);
            setEditing(null);
            return "your name is saved";
        });

    const saveEmail = (email: string) =>
        act(async () => {
            await changeEmail(email);
            setEditing(null);
            return `we sent a confirmation link to ${email}; your email changes once you open it`;
        });

    const savePassword = (password: string) =>
        act(async () => {
            await setPassword(password);
            setEditing(null);
            return "your new password is saved";
        });

    const toggle = (what: "name" | "email" | "password") => {
        setEditing((e) => (e === what ? null : what));
        setError(null);
        setMessage(null);
    };

    if (!savingAvailable) return <p>Accounts are not set up on this server (Supabase is not configured).</p>;
    if (!account) return <p>Loading your account...</p>;

    // after creating an account that still has to be confirmed: nothing else until they have checked their email
    if (confirmSent && account.kind !== "member")
        return (
            <div className="check-email" role="status">
                <h3>Check your email</h3>
                <p>
                    We sent a confirmation link to <strong>{confirmSent}</strong>. Open it to confirm your email before you sign in; signing in
                    first will not work. It can take a minute, and it may land in spam.
                </p>
                <p className="muted">
                    {back === "/join"
                        ? "Once you open it, this page signs you in by itself and opens the shared trip; there is no need to sign in again."
                        : "Once you open it, this page signs you in by itself; there is no need to sign in again."}
                </p>
                <p>
                    <button
                        type="button"
                        className="link"
                        onClick={() => {
                            pendingLogin.current = null;
                            setConfirmSent(null);
                            setMode("signin");
                        }}
                    >
                        I have confirmed it: sign in
                    </button>
                </p>
            </div>
        );

    return (
        <>
            {error && (
                <p role="alert" className="alert">
                    {error}
                </p>
            )}
            {message && <p role="status">{message}</p>}

            {account.kind === "member" ? (
                <>
                    {recovering && (
                        <>
                            <h3>Choose a new password</h3>
                            <PasswordForm key="recover" button="Save new password" busy={busy} onSubmit={(_, p) => newPassword(p)} noEmail />
                        </>
                    )}
                    <p>
                        <Link href="/trips">Your trips</Link> are saved to this account.
                    </p>
                    <dl className="account-details">
                        <div className="account-row">
                            <dt>Name</dt>
                            <dd>{account.name ?? <span className="muted">not set</span>}</dd>
                            <button type="button" className="link" aria-expanded={editing === "name"} onClick={() => toggle("name")}>
                                {editing === "name" ? "cancel" : "change"}
                            </button>
                        </div>
                        <Unfold open={editing === "name"}>
                            <NameForm key={account.name ?? ""} initial={account.name ?? ""} busy={busy} onSubmit={saveName} />
                        </Unfold>
                        <div className="account-row">
                            <dt>Email</dt>
                            <dd>{account.email}</dd>
                            <button type="button" className="link" aria-expanded={editing === "email"} onClick={() => toggle("email")}>
                                {editing === "email" ? "cancel" : "change"}
                            </button>
                        </div>
                        <Unfold open={editing === "email"}>
                            <EmailOnlyForm busy={busy} onSubmit={saveEmail} label="new email" button="Send confirmation link" />
                        </Unfold>
                        <div className="account-row">
                            <dt>Password</dt>
                            <dd>••••••••</dd>
                            <button type="button" className="link" aria-expanded={editing === "password"} onClick={() => toggle("password")}>
                                {editing === "password" ? "cancel" : "change"}
                            </button>
                        </div>
                        <Unfold open={editing === "password" && !recovering}>
                            <PasswordForm key="change" button="Save password" busy={busy} onSubmit={(_, p) => savePassword(p)} noEmail />
                        </Unfold>
                    </dl>
                </>
            ) : (
                <>
                    {!back && (
                        <p>
                            {isGuest
                                ? "You are using Voyagent as a guest: your trips live only in this browser. Create an account or sign in to keep them and open them anywhere; you can bring them along."
                                : "Sign in, or create an account, to keep your trips and open them on any device."}
                        </p>
                    )}

                    {google && (
                        <>
                            <p>
                                <button type="button" className="google-btn" disabled={busy} onClick={withGoogle}>
                                    Continue with Google
                                </button>
                            </p>

                            <p className="auth-or">or with email</p>
                        </>
                    )}

                    <p role="tablist" aria-label="how to sign in" className="auth-tabs">
                        <ModeTab mode="signin" current={mode} onPick={setMode}>
                            Sign in
                        </ModeTab>{" "}
                        <ModeTab mode="signup" current={mode} onPick={setMode}>
                            Create account
                        </ModeTab>
                    </p>

                    {mode === "signin" && (
                        <>
                            <PasswordForm key="signin" button="Sign in" busy={busy} onSubmit={signIn} existing />
                            <p>
                                <button type="button" className="link" onClick={() => setMode("reset")}>
                                    Forgot your password?
                                </button>
                            </p>
                        </>
                    )}
                    {mode === "signup" && <PasswordForm key="signup" button="Create account" busy={busy} onSubmit={signUp} withName />}
                    {mode === "reset" && (
                        <>
                            <h3>Reset your password</h3>
                            <p>We will email you a link that signs you in to choose a new password.</p>
                            <EmailOnlyForm busy={busy} onSubmit={reset} />
                            <p>
                                <button type="button" className="link" onClick={() => setMode("signin")}>
                                    back to sign in
                                </button>
                            </p>
                        </>
                    )}
                </>
            )}
        </>
    );
}

function ModeTab({ mode, current, onPick, children }: { mode: Mode; current: Mode; onPick: (m: Mode) => void; children: string }) {
    const selected = mode === current || (mode === "signin" && current === "reset");
    return (
        <button type="button" role="tab" aria-selected={selected} className={selected ? "tab tab--on" : "tab"} onClick={() => onPick(mode)}>
            {children}
        </button>
    );
}

// email and password; a new password is typed twice. noEmail: for a user who is already signed in
function PasswordForm({
    button,
    busy,
    onSubmit,
    existing = false,
    noEmail = false,
    withName = false,
}: {
    button: string;
    busy: boolean;
    onSubmit: (email: string, password: string, name?: string) => void;
    existing?: boolean;
    noEmail?: boolean;
    // creating an account: ask what to call them
    withName?: boolean;
}) {
    const [name, setNameValue] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPasswordValue] = useState("");
    const [again, setAgain] = useState("");
    const [problem, setProblem] = useState<string | null>(null);
    return (
        <form
            className="auth-form"
            onSubmit={(e) => {
                e.preventDefault();
                const wrong = existing ? null : passwordProblem(password, again);
                setProblem(wrong);
                if (!wrong) onSubmit(email.trim(), password, withName ? name.trim() : undefined);
            }}
        >
            {withName && (
                <label>
                    name <input required autoComplete="name" maxLength={MAX_NAME} size={32} value={name} onChange={(e) => setNameValue(e.target.value)} placeholder="what people you travel with call you" />
                </label>
            )}
            {!noEmail && (
                <label>
                    email <input type="email" required autoComplete="email" size={32} value={email} onChange={(e) => setEmail(e.target.value)} />
                </label>
            )}
            <label>
                {existing ? "password" : "new password"}{" "}
                <input
                    type="password"
                    required
                    autoComplete={existing ? "current-password" : "new-password"}
                    minLength={existing ? undefined : 8}
                    size={32}
                    value={password}
                    onChange={(e) => setPasswordValue(e.target.value)}
                />
            </label>
            {!existing && (
                <label>
                    password again <input type="password" required autoComplete="new-password" size={32} value={again} onChange={(e) => setAgain(e.target.value)} />
                </label>
            )}
            {problem && (
                <p role="alert" className="alert">
                    {problem}
                </p>
            )}
            <button type="submit" disabled={busy}>
                {button}
            </button>
        </form>
    );
}

function EmailOnlyForm({ busy, onSubmit, label = "email", button = "Email me a reset link" }: { busy: boolean; onSubmit: (email: string) => void; label?: string; button?: string }) {
    const [email, setEmail] = useState("");
    return (
        <form
            className="auth-form"
            onSubmit={(e) => {
                e.preventDefault();
                if (email.trim()) onSubmit(email.trim());
            }}
        >
            <label>
                {label} <input type="email" required autoComplete="email" size={32} value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <button type="submit" disabled={busy}>
                {button}
            </button>
        </form>
    );
}

function NameForm({ initial, busy, onSubmit }: { initial: string; busy: boolean; onSubmit: (name: string) => void }) {
    const [name, setNameValue] = useState(initial);
    return (
        <form
            className="auth-form"
            onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) onSubmit(name.trim());
            }}
        >
            <label>
                name <input required autoComplete="name" maxLength={MAX_NAME} size={32} value={name} onChange={(e) => setNameValue(e.target.value)} />
            </label>
            <button type="submit" disabled={busy || !name.trim() || name.trim() === initial}>
                Save name
            </button>
        </form>
    );
}
