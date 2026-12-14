"use client";

import { useState } from "react";
import AccountPanel from "@/components/AccountPanel";
import AgentTokens from "@/components/AgentTokens";
import ApiKeySettings from "@/components/ApiKeySettings";
import { TravelerSummary } from "@/components/TravelerProfile";
import { useAccount } from "@/components/useAccount";

// the profile page's sections, by who is looking. a member sees everything. a guest or someone signed out sees the
// sign-in, a short word on what an account adds (connecting an agent over MCP), and the API key, which works for
// guests too. while a new account waits for its email to be confirmed, only the "check your email" panel shows
export default function ProfileSections() {
    const [account] = useAccount();
    const [waiting, setWaiting] = useState(false);
    const member = account?.kind === "member";

    return (
        <>
            <section className="profile-section" id="account" aria-labelledby="profile-account">
                <h2 id="profile-account">Account</h2>
                <div className="profile-body">
                    <AccountPanel onWaiting={setWaiting} />
                </div>
            </section>

            {member && (
                <>
                    <section className="profile-section" id="knows" aria-labelledby="profile-knows">
                        <h2 id="profile-knows">What Voyagent knows about you</h2>
                        <div className="profile-body">
                            <TravelerSummary />
                        </div>
                    </section>

                    <section className="profile-section" id="connect" aria-labelledby="profile-connect">
                        <h2 id="profile-connect">Connect your agent</h2>
                        <div className="profile-body">
                            <p>
                                Your own AI agent can plan and change your trips through Voyagent&apos;s MCP server. The agent decides what is worth doing
                                and runs on your own subscription or key; Voyagent arranges the days, checks them against real transit, opening hours and
                                your budget, and saves the trip here, where you see its changes as they happen.
                            </p>
                            <AgentTokens />
                        </div>
                    </section>
                </>
            )}

            {account && !member && !waiting && (
                <section className="profile-section" id="connect" aria-labelledby="profile-agent">
                    <h2 id="profile-agent">Use it from your AI assistant</h2>
                    <div className="profile-body">
                        <p>
                            Sign in to use Voyagent from Claude or another AI assistant through our MCP server. Your assistant plans and edits your trips on
                            its own subscription, so you need no API key.
                        </p>
                    </div>
                </section>
            )}

            {account && !waiting && (
                <section className="profile-section" id="api-key" aria-labelledby="profile-key">
                    <h2 id="profile-key">Your API key</h2>
                    <div className="profile-body">
                        <ApiKeySettings />
                    </div>
                </section>
            )}
        </>
    );
}
