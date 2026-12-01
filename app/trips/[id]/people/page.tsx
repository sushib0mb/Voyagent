import type { Metadata } from "next";
import { Suspense } from "react";
import People from "@/components/People";

export const metadata: Metadata = { title: "People" };

// who is on a trip and who it is shared with
export default function PeoplePage({ params }: PageProps<"/trips/[id]/people">) {
    return (
        <section className="trip" aria-label="people">
            <Suspense fallback={<p className="muted">Loading people...</p>}>{params.then(({ id }) => <People id={id} />)}</Suspense>
        </section>
    );
}
