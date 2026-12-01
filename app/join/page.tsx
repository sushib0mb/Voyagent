import type { Metadata } from "next";
import JoinTrip from "@/components/JoinTrip";

export const metadata: Metadata = { title: "Join a trip" };

// an invite link: /join#inv_... asks whether to view the shared trip. the token is in the fragment, read in the
// browser, so it never reaches the server's logs
export default function JoinPage() {
    return (
        <section className="join">
            <header className="profile-head">
                <h1>A trip was shared with you</h1>
            </header>
            <JoinTrip />
        </section>
    );
}
