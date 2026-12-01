import { Suspense } from "react";
import People from "@/components/People";

// who is on a trip and who it is shared with
export default function PeoplePage({ params }: PageProps<"/trips/[id]/people">) {
    return (
        <section className="trip">
            <header className="trip-head">
                <h1>People</h1>
            </header>
            <Suspense fallback={<p className="muted">Loading people...</p>}>{params.then(({ id }) => <People id={id} />)}</Suspense>
        </section>
    );
}
