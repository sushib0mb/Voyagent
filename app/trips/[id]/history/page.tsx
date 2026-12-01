import type { Metadata } from "next";
import { Suspense } from "react";
import History from "@/components/History";

export const metadata: Metadata = { title: "History" };

// who added, changed or deleted what on a trip
export default function HistoryPage({ params }: PageProps<"/trips/[id]/history">) {
    return (
        <section className="trip" aria-label="history">
            <Suspense fallback={<p className="muted">Loading history...</p>}>{params.then(({ id }) => <History id={id} />)}</Suspense>
        </section>
    );
}
