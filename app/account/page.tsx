import type { Metadata } from "next";
import AccountPanel from "@/components/AccountPanel";
import AgentTokens from "@/components/AgentTokens";
import ApiKeySettings from "@/components/ApiKeySettings";
import { TravelerSummary } from "@/components/TravelerProfile";

export const metadata: Metadata = { title: "Profile" };

// the profile: who you are signed in as, the agents you have connected over MCP, and your own API key. each part
// is a titled section with the title in a left column, set like the trip form
export default function AccountPage() {
    return (
        <section className="profile">
            <header className="profile-head">
                <h1>Profile</h1>
            </header>

            <section className="profile-section" id="account" aria-labelledby="profile-account">
                <h2 id="profile-account">Account</h2>
                <div className="profile-body">
                    <AccountPanel />
                </div>
            </section>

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
                        Your own AI agent can plan and change your trips through Voyagent&apos;s MCP server. The agent decides what is worth doing and
                        runs on your own subscription or key; Voyagent arranges the days, checks them against real transit, opening hours and your
                        budget, and saves the trip here, where you see its changes as they happen.
                    </p>
                    <AgentTokens />
                </div>
            </section>

            <section className="profile-section" id="api-key" aria-labelledby="profile-key">
                <h2 id="profile-key">Your API key</h2>
                <div className="profile-body">
                    <ApiKeySettings />
                </div>
            </section>
        </section>
    );
}
