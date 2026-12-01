import type { Metadata } from "next";
import { Suspense } from "react";
import TripView from "@/components/TripView";

export const metadata: Metadata = { title: "Trip" };

// one saved trip, loaded in the browser through /api/trips/[id] so it survives a reload
export default function TripPage({ params }: PageProps<"/trips/[id]">) {
    return (
        <Suspense fallback={<p>Loading trip...</p>}>
            {params.then(({ id }) => (
                // a fresh view per trip, so nothing from the previous trip carries over
                <TripView key={id} id={id} />
            ))}
        </Suspense>
    );
}
