"use client";

import { useEffect, useState } from "react";
import AccountPanel from "@/components/AccountPanel";
import { failureText as failure, readJson } from "@/components/planClient";
import { useAccount } from "@/components/useAccount";
import { authedFetch } from "@/lib/supabase/browser";

const failureText = (e: unknown) => failure(e).replace(/^error: /, "");

// the consent page (/oauth/authorize, lib/oauth.ts): which app asks, a sign-in when needed, then Allow or Don't
// allow. the app's request is in the address; signing in with google or confirming an email replaces the address,
// so the request is kept in this browser for a few minutes and picked up again on the way back

const KEY = "voyagent.connect";
const KEEP_MS = 30 * 60_000;

function keep(query: string) {
    try {
        localStorage.setItem(KEY, JSON.stringify({ query, at: Date.now() }));
    } catch {
        // private mode: the user starts connecting again from their app after signing in
    }
}

function kept(): string | null {
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { query?: string; at?: number } | null;
        return saved?.query && Date.now() - (saved.at ?? 0) < KEEP_MS ? saved.query : null;
    } catch {
        return null;
    }
}

function forget() {
    try {
        localStorage.removeItem(KEY);
    } catch {
        // nothing to forget
    }
}

interface Request {
    clientName: string;
    redirectHost: string;
}

export default function ConnectAgent() {
    const [account] = useAccount();
    const [query, setQuery] = useState<string | null>(null);
    const [request, setRequest] = useState<Request | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const fromLink = window.location.search.slice(1);
        const q = fromLink.includes("client_id=") ? fromLink : kept();
        // the address and local storage are only readable in the browser
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setQuery(q ?? "");
        if (!q) return;
        keep(q);
        fetch(`/api/oauth/authorize?${q}`)
            .then(async (res) => {
                const body = (await res.json().catch(() => null)) as (Request & { error?: string; error_description?: string; redirect?: string | null }) | null;
                // a server failure comes as an OAuth error, with the words in error_description
                if (!res.ok || !body) throw new Error(body?.error_description ?? body?.error ?? `the server answered ${res.status}`);
                return body;
            })
            .then((r) => {
                if (r.error) {
                    forget();
                    // the app asked for something unsupported: it hears why
                    if (r.redirect) window.location.assign(r.redirect);
                    else setError(r.error);
                    return;
                }
                setRequest(r);
            })
            .catch((e: unknown) => setError(failureText(e)));
    }, []);

    function answer(allow: boolean) {
        if (!query) return;
        setBusy(true);
        setError(null);
        authedFetch("/api/oauth/authorize", { method: "POST", body: JSON.stringify({ query, allow }) })
            .then((res) => readJson<{ redirect: string }>(res))
            .then(({ redirect }) => {
                forget();
                window.location.assign(redirect);
            })
            .catch((e: unknown) => {
                setError(failureText(e));
                setBusy(false);
            });
    }

    if (query === "")
        return <p className="alert join-message">This page opens from your AI app when you connect Voyagent to it. Start connecting again from the app.</p>;
    if (error) return <p className="alert join-message">{error}</p>;
    if (!request || !account) return <p className="muted join-message">Opening...</p>;

    return (
        <div className="join-body">
            <article className="join-trip">
                <div className="join-trip-body">
                    <span className="join-kicker">Wants to connect</span>
                    <h2>{request.clientName}</h2>
                    <p className="muted">sends you back to {request.redirectHost}</p>
                </div>
            </article>
            <div className="join-action">
                {account.kind !== "member" ? (
                    <>
                        <h2>Sign in to connect</h2>
                        <p className="muted">The agent works on the trips in your account, so it needs one. It takes a minute.</p>
                        <AccountPanel back="/oauth/authorize" />
                    </>
                ) : (
                    <>
                        <h2>Allow {request.clientName} to use Voyagent?</h2>
                        <p>
                            It will be able to see, plan and change the trips of <strong>{account.email}</strong>, and add and settle expenses. You can
                            disconnect it any time from your profile.
                        </p>
                        <p className="connect-buttons">
                            <button type="button" className="btn-primary" disabled={busy} onClick={() => answer(true)}>
                                {busy ? "Connecting..." : "Allow"}
                            </button>
                            <button type="button" disabled={busy} onClick={() => answer(false)}>
                                Don&apos;t allow
                            </button>
                        </p>
                    </>
                )}
            </div>
        </div>
    );
}
