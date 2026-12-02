import type { Metadata } from "next";
import { Suspense } from "react";
import History from "@/components/History";
import People from "@/components/People";

export const metadata: Metadata = { title: "People" };

// who is on a trip and who it is shared with, then who did what on it
export default function PeoplePage({ params }: PageProps<"/trips/[id]/people">) {
    return (
        <section className="trip" aria-label="people">
            <Suspense fallback={<p className="muted">Loading people...</p>}>{params.then(({ id }) => <People id={id} />)}</Suspense>
            <section id="history" className="people-history" aria-label="history">
                <h2>History</h2>
                <Suspense fallback={<p className="muted">Loading history...</p>}>{params.then(({ id }) => <History id={id} />)}</Suspense>
            </section>
        </section>
    );
}
