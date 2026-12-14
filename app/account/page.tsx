import type { Metadata } from "next";
import ProfileSections from "@/components/ProfileSections";

export const metadata: Metadata = { title: "Profile" };

// the profile: who you are signed in as, the agents you have connected over MCP, and your own API key. each part
// is a titled section with the title in a left column, set like the trip form. which sections show depends on
// whether the visitor is signed in (components/ProfileSections.tsx)
export default function AccountPage() {
    return (
        <section className="profile">
            <header className="profile-head">
                <h1>Profile</h1>
            </header>
            <ProfileSections />
        </section>
    );
}
