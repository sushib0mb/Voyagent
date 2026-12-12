"use client";

import { useCallback, useEffect, useState } from "react";
import { failureText, readJson } from "@/components/planClient";
import { authedFetch, savingAvailable } from "@/lib/supabase/browser";

// the Connect page's token list: create a token for an agent (shown once, with ready-to-paste setup for common
// agents), see when each was last used, and revoke them

interface AgentToken {
    id: string;
    name: string;
    prefix: string;
    createdAt: string;
    lastUsedAt: string | null;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");

export default function AgentTokens() {
    const [tokens, setTokens] = useState<AgentToken[] | null>(null);
    const [name, setName] = useState("");
    const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [origin, setOrigin] = useState("");

    const load = useCallback(async () => {
        try {
            const res = await authedFetch("/api/agent-tokens");
            setTokens((await readJson<{ tokens: AgentToken[] }>(res)).tokens);
        } catch (e) {
            setError(failureText(e));
        }
    }, []);

    useEffect(() => {
        // the site's own address is only known in the browser
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setOrigin(window.location.origin);
        if (savingAvailable) void load();
    }, [load]);

    async function create() {
        setBusy(true);
        setError(null);
        try {
            const res = await authedFetch("/api/agent-tokens", { method: "POST", body: JSON.stringify({ name: name.trim() }) });
            const t = await readJson<AgentToken & { token: string }>(res);
            setCreated({ name: t.name, token: t.token });
            setName("");
            await load();
        } catch (e) {
            setError(failureText(e));
        } finally {
            setBusy(false);
        }
    }

    async function revoke(id: string) {
        setError(null);
        try {
            const res = await authedFetch(`/api/agent-tokens/${id}`, { method: "DELETE" });
            if (!res.ok) await readJson(res);
            if (created && tokens?.find((t) => t.id === id)?.prefix === created.token.slice(0, 10)) setCreated(null);
            await load();
        } catch (e) {
            setError(failureText(e));
        }
    }

    if (!savingAvailable) return <p>Accounts are not set up on this server, so agents cannot connect.</p>;

    const url = `${origin}/api/mcp`;
    // claude connects from anthropic's servers, which can't reach a server on this computer
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(origin);
    const connectedList = (
        <>
            {tokens === null ? (
                !error && <p>loading tokens…</p>
            ) : tokens.length === 0 ? (
                <p>Nothing connected yet.</p>
            ) : (
                <table className="token-table">
                    <thead>
                        <tr>
                            <th>name</th>
                            <th>token</th>
                            <th>created</th>
                            <th>last used</th>
                            <th />
                        </tr>
                    </thead>
                    <tbody>
                        {tokens.map((t) => (
                            <tr key={t.id}>
                                <td>{t.name}</td>
                                <td>
                                    <code>{t.prefix}…</code>
                                </td>
                                <td>{when(t.createdAt)}</td>
                                <td>{when(t.lastUsedAt)}</td>
                                <td>
                                    <button type="button" onClick={() => void revoke(t.id)}>
                                        revoke
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </>
    );
    return (
        <>
            <h3>Connect Claude</h3>
            <p>Add Voyagent to Claude once. After that, ask for trips in any chat and Claude uses Voyagent by itself.</p>
            <ol className="connect-steps">
                <li>
                    In Claude, click <strong>Plugins</strong> in the sidebar on the left.
                </li>
                <li>
                    Open the <strong>Add</strong> menu and choose <strong>Add custom connector</strong>.
                </li>
                <li>
                    Paste this address, click <strong>Continue</strong>, then <strong>Add</strong>:
                    <pre>{url}</pre>
                </li>
                <li>
                    Click <strong>Connect</strong>. A Voyagent page opens: sign in and click <strong>Allow</strong>.
                </li>
                <li>
                    Back in Claude, try: <em>&ldquo;Plan me four days in Tokyo in March, I like museums and food.&rdquo;</em>
                </li>
            </ol>
            {local && (
                <p className="muted">
                    This is a development server on your computer, which Claude can&apos;t reach. Use the deployed site&apos;s address, or connect Claude
                    Code below.
                </p>
            )}
            <p className="muted">On a Team or Enterprise plan, an owner adds it under Organization settings → Connectors, and you click Connect.</p>

            <h3>Other AI apps</h3>
            <ul>
                <li>
                    <strong>Claude Code</strong>: run <code>{`claude mcp add --transport http voyagent ${url}`}</code>, then type <code>/mcp</code> in
                    Claude Code and choose Authenticate.
                </li>
                <li>
                    <strong>ChatGPT, Cursor, VS Code, Codex and others</strong>: add a remote MCP server with the same address. They open the same
                    Voyagent sign-in page the first time.
                </li>
            </ul>

            <h3>Connected agents</h3>
            <p>Each app you connect, by signing in or with a token, shows here. Revoke one to disconnect it.</p>
            {error && (
                <p role="alert" className="alert">
                    {error}
                </p>
            )}
            {connectedList}

            <details className="token-advanced">
                <summary>Use a token instead</summary>
                <p>For an app that cannot sign in, or a script. A token lets an agent read and change your trips. Give each agent its own.</p>
                <form
                    className="inline-form"
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (name.trim()) void create();
                    }}
                >
                    <label>
                        new token name
                        <input value={name} maxLength={60} placeholder="e.g. Claude Desktop on my laptop" onChange={(e) => setName(e.target.value)} />
                    </label>
                    <button type="submit" disabled={busy || !name.trim()}>
                        Create token
                    </button>
                </form>
                {created && (
                    <div className="token-created">
                        <p>
                            Token for <strong>{created.name}</strong>. Copy it now: it will not be shown again.
                        </p>
                        <pre>{created.token}</pre>
                        <h3>Claude Code</h3>
                        <pre>{`claude mcp add --transport http voyagent ${url} --header "Authorization: Bearer ${created.token}"`}</pre>
                        <h3>Claude Desktop</h3>
                        <p>
                            In Settings → Developer → Edit Config, add this to <code>claude_desktop_config.json</code> (needs Node.js), then restart Claude
                            Desktop:
                        </p>
                        <pre>
                            {JSON.stringify(
                                {
                                    mcpServers: {
                                        voyagent: {
                                            command: "npx",
                                            args: ["-y", "mcp-remote", url, "--header", "Authorization:${VOYAGENT_AUTH}"],
                                            env: { VOYAGENT_AUTH: `Bearer ${created.token}` },
                                        },
                                    },
                                },
                                null,
                                2,
                            )}
                        </pre>
                        <h3>Codex</h3>
                        <p>
                            In <code>~/.codex/config.toml</code>, and set the <code>VOYAGENT_TOKEN</code> environment variable to the token:
                        </p>
                        <pre>{`[mcp_servers.voyagent]\nurl = "${url}"\nbearer_token_env_var = "VOYAGENT_TOKEN"`}</pre>
                        <h3>Other agents</h3>
                        <p>
                            Any MCP client that supports Streamable HTTP: server URL <code>{url}</code>, header <code>Authorization: Bearer &lt;token&gt;</code>.
                        </p>
                    </div>
                )}
            </details>
        </>
    );
}
