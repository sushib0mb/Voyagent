"use client";

import { useEffect, useState } from "react";
import { forgetKey, saveKey, savedKey } from "@/lib/browserKey";

// the optional "your Anthropic API key" setting. the saved key is never shown again, only its last characters
export default function ApiKeySettings() {
    // the last characters of the saved key, or null
    const [ending, setEnding] = useState<string | null>(null);
    const [value, setValue] = useState("");
    const [error, setError] = useState<string | null>(null);
    const show = () => setEnding(savedKey()?.slice(-4) ?? null);

    // the stored key is only readable in the browser, so it is picked up after the first render
    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(show, []);

    function save() {
        const key = value.trim();
        if (!/^[\x21-\x7e]{1,300}$/.test(key)) return setError("that does not look like an API key");
        if (!saveKey(key)) return setError("this browser would not store the key (private window or blocked storage)");
        setError(null);
        setValue("");
        show();
    }

    return (
        <>
            <h2>Your Anthropic API key</h2>
            <p>
                Optional. When set, your plans run on your own key and your own bill. It is stored only in this browser, sent to this site with
                each plan request, used for that run, and never saved or logged on the server. Signing out removes it.
            </p>
            {ending && (
                <p>
                    A key ending in <code>{ending}</code> is saved in this browser.{" "}
                    <button
                        type="button"
                        onClick={() => {
                            forgetKey();
                            show();
                        }}
                    >
                        remove key
                    </button>
                </p>
            )}
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    if (value.trim()) save();
                }}
            >
                <label>
                    {ending ? "replace with" : "API key"}{" "}
                    <input type="password" autoComplete="off" size={48} placeholder="sk-ant-..." value={value} onChange={(e) => setValue(e.target.value)} />
                </label>{" "}
                <button type="submit">save key</button>
            </form>
            {error && (
                <p role="alert" style={{ color: "#b42318" }}>
                    {error}
                </p>
            )}
        </>
    );
}
