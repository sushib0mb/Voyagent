import type { Metadata } from "next";
import { Suspense } from "react";
import ConnectAgent from "@/components/ConnectAgent";

export const metadata: Metadata = { title: "Connect an agent" };

// where an agent app (Claude, Cursor, ...) sends the user to connect it: sign in, then allow or refuse (lib/oauth.ts)
export default function AuthorizePage() {
    return (
        <section className="join">
            <header className="profile-head">
                <h1>Connect an agent</h1>
            </header>
            <Suspense fallback={<p className="muted join-message">Opening...</p>}>
                <ConnectAgent />
            </Suspense>
        </section>
    );
}
