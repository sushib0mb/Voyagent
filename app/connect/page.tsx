import type { Metadata } from "next";
import AgentTokens from "@/components/AgentTokens";

export const metadata: Metadata = { title: "Connect your agent · Voyagent" };

// connecting the user's own agent (Claude Desktop, Claude Code, Codex) to the planner over MCP
export default function ConnectPage() {
    return (
        <section>
            <h1>Connect your agent</h1>
            <p>
                Your own AI agent can plan and change your trips through Voyagent&apos;s MCP server. The agent decides what is worth doing and
                runs on your own subscription or key; Voyagent arranges the days, checks them against real transit, opening hours and your
                budget, and saves the trip here, where you see its changes as they happen.
            </p>
            <AgentTokens />
        </section>
    );
}
