import Link from "next/link";
import { Suspense } from "react";

// trip pages share a sub-nav. the id is only known at request time, so it is read inside a Suspense boundary
// and the rest of the layout stays in the static shell
export default function TripLayout({ children, params }: LayoutProps<"/trips/[id]">) {
    return (
        <>
            <Suspense fallback={<nav className="trip-nav">Trip</nav>}>
                {params.then(({ id }) => (
                    <nav className="trip-nav">
                        <Link href={`/trips/${id}`}>Plan</Link>
                        <Link href={`/trips/${id}/expenses`}>Expenses</Link>
                    </nav>
                ))}
            </Suspense>
            {children}
        </>
    );
}
