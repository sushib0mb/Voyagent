import type { Metadata } from "next";
import SampleTrips from "@/components/SampleTrips";

export const metadata: Metadata = { title: "Try a sample trip · Voyagent" };

export default function TryPage() {
    return (
        <section>
            <h1>Try a sample trip</h1>
            <p>
                Pick a ready-made plan. Voyagent checks it against real transit, opening hours, flights and budget, and saves it as your trip, so
                you can explore the map, remove stops and see the checks react. Free: no AI model is called.
            </p>
            <SampleTrips />
        </section>
    );
}
