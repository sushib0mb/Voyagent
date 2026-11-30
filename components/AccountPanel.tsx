"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { startOver, useAccount } from "@/components/useAccount";
import type { Account } from "@/lib/account";
import { prepareCarry } from "@/lib/guestCarry";
import { confirmLinkCode, linkEmail, refreshAccount, savingAvailable, sendSignInEmail, signInWithCode, signOut } from "@/lib/supabase/browser";

// the account page's content: save a guest account by linking an email, sign in to an existing account, or
// sign out. sign-in is by emailed link or code; there are no passwords
export default function AccountPanel() {
    const [account, setAccount] = useAccount();
    // the address a sign-in email went to, while its code is awaited
    const [signInEmail, setSignInEmail] = useState<string | null>(null);
    const [message, setMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    // a used or expired email link comes back here with the reason after the # in the address
    useEffect(() => {
        const reason = new URLSearchParams(window.location.hash.slice(1)).get("error_description");
        // the address is only readable in the browser, so it is picked up after the first render
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (reason) setError(`the email link did not work: ${reason}`);
    }, []);

    function act(work: () => Promise<string | void>) {
        setBusy(true);
        setError(null);
        setMessage(null);
        work()
            .then((m) => setMessage(m ?? null))
            .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
            .finally(() => setBusy(false));
    }

    const link = (email: string) =>
        act(async () => {
            const next = await linkEmail(email);
            setAccount(next);
            return next.kind === "member" ? "your email is linked" : `we sent a confirmation to ${email}`;
        });

    const sendSignIn = (email: string) =>
        act(async () => {
            // signing in replaces this browser's guest; keep a way to bring its trips along
            if (account && account.kind !== "member" && account.kind !== "none") await prepareCarry();
            await sendSignInEmail(email);
            setSignInEmail(email);
            return `we sent a sign-in email to ${email}`;
        });

    // a full page load, so the pages start over as the new user
    const enterCode = (confirm: () => Promise<void>) =>
        act(async () => {
            await confirm();
            startOver("/trips");
        });

    const leave = () =>
        act(async () => {
            await signOut();
            startOver("/");
        });

    const stillPending = (a: Account) => (a.kind === "member" ? "your email is confirmed" : "not confirmed yet; open the link in the email first");

    if (!savingAvailable) return <p>Accounts are not set up on this server (Supabase is not configured).</p>;
    if (!account) return <p>Loading your account...</p>;

    return (
        <>
            {error && (
                <p role="alert" style={{ color: "#b42318" }}>
                    {error}
                </p>
            )}
            {message && <p role="status">{message}</p>}

            {account.kind === "member" ? (
                <>
                    <p>
                        Signed in as <strong>{account.email}</strong>. <Link href="/trips">Your trips</Link> are saved to this account.
                    </p>
                    <button type="button" disabled={busy} onClick={leave}>
                        sign out
                    </button>
                </>
            ) : (
                <>
                    {account.kind === "pending" ? (
                        <>
                            <h2>Confirm your email</h2>
                            <p>
                                Open the link we sent to <strong>{account.email}</strong>, or type the code from that email. Until then you are
                                still a guest, and your trips stay in this browser.
                            </p>
                            <EmailForm key="confirm" type="text" label="code from the email" button="confirm" busy={busy} onSubmit={(code) => enterCode(() => confirmLinkCode(account.email, code))} />
                            <p>
                                <button type="button" disabled={busy} onClick={() => act(async () => stillPending(await refreshAccount()))}>
                                    I opened the link
                                </button>{" "}
                                <button type="button" disabled={busy} onClick={() => link(account.email)}>
                                    send it again
                                </button>
                            </p>
                            <h3>Use another address</h3>
                            <EmailForm key="change" type="email" label="email" button="send confirmation" busy={busy} onSubmit={link} />
                        </>
                    ) : (
                        <>
                            <h2>Save your account</h2>
                            <p>
                                You can use Voyagent without an account, but guest trips live only in this browser. Add your email to keep them and
                                open them on other devices.
                            </p>
                            <EmailForm key="link" type="email" label="email" button="send confirmation" busy={busy} onSubmit={link} />
                        </>
                    )}

                    <h2>Sign in</h2>
                    <p>
                        Already have an account? We will email you a sign-in link and code.
                        {account.kind !== "none" && " After signing in, you can bring along the trips you made here as a guest."}
                    </p>
                    <EmailForm key="signin" type="email" label="email" button="email me a sign-in link" busy={busy} onSubmit={sendSignIn} />
                    {signInEmail && (
                        <EmailForm key="signin-code" type="text" label="code from the email" button="sign in" busy={busy} onSubmit={(code) => enterCode(() => signInWithCode(signInEmail, code))} />
                    )}
                </>
            )}
        </>
    );
}

// one input and its button
function EmailForm({ type, label, button, busy, onSubmit }: { type: "email" | "text"; label: string; button: string; busy: boolean; onSubmit: (value: string) => void }) {
    const [value, setValue] = useState("");
    return (
        <form
            onSubmit={(e) => {
                e.preventDefault();
                if (value.trim()) onSubmit(value.trim());
            }}
        >
            <label>
                {label}{" "}
                <input type={type} required autoComplete={type === "email" ? "email" : "one-time-code"} size={32} value={value} onChange={(e) => setValue(e.target.value)} />
            </label>{" "}
            <button type="submit" disabled={busy}>
                {button}
            </button>
        </form>
    );
}
