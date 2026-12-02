import type { Metadata } from "next";
import { Suspense } from "react";
import Prepare from "@/components/Prepare";

export const metadata: Metadata = { title: "Prepare" };

// getting ready for a trip: the checklist of what is settled and what is still open
export default function PreparePage({ params }: PageProps<"/trips/[id]/prepare">) {
    return (
        <section className="trip" aria-label="prepare">
            <Suspense fallback={<p className="muted">Loading the checklist...</p>}>{params.then(({ id }) => <Prepare id={id} />)}</Suspense>
        </section>
    );
}
