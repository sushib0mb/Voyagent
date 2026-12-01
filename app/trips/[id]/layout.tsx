import { Suspense } from "react";
import TripPageHead from "@/components/TripPageHead";

// every page of a trip shares one head: the trip's name and dates over its tabs, so switching between Plan and
// Expenses never moves them
export default function TripLayout({ children, params }: LayoutProps<"/trips/[id]">) {
    return (
        <>
            {/* the trip's id is only known at request time */}
            <Suspense fallback={<div className="trip-header trip-header--waiting" />}>{params.then(({ id }) => <TripPageHead id={id} />)}</Suspense>
            {children}
        </>
    );
}
