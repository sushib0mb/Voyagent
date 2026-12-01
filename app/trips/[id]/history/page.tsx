import { Suspense } from "react";
import History from "@/components/History";

// who added, changed or deleted what on a trip
export default function HistoryPage({ params }: PageProps<"/trips/[id]/history">) {
    return (
        <section className="trip">
            <header className="trip-head">
                <h1>History</h1>
            </header>
            <Suspense fallback={<p className="muted">Loading history...</p>}>{params.then(({ id }) => <History id={id} />)}</Suspense>
        </section>
    );
}
