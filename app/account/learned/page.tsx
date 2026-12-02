import type { Metadata } from "next";
import Link from "next/link";
import { TravelerDetails } from "@/components/TravelerProfile";

export const metadata: Metadata = { title: "What Voyagent knows about you" };

// everything behind the Profile page's short "What Voyagent knows about you": the lines the planner reads, what the
// traveler said in their own words, the counts per kind of place and the places already visited
export default function LearnedPage() {
    return (
        <section className="profile">
            <header className="profile-head">
                <Link href="/account#knows" className="profile-back">
                    <span aria-hidden="true">←</span> Profile
                </Link>
                <h1>What Voyagent knows about you</h1>
            </header>
            <TravelerDetails />
        </section>
    );
}
