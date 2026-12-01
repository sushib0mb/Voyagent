import { Suspense } from "react";
import TripTabs from "@/components/TripTabs";

// the trip's pages share one row of tabs above their own heads, so switching between Plan and Expenses never moves
// the tabs, whatever each page shows next to its name
export default function TripLayout({ children, params }: LayoutProps<"/trips/[id]">) {
    return (
        <>
            <div className="trip-tabs-row">
                {/* the trip's id is only known at request time */}
                <Suspense fallback={<span className="trip-tabs-placeholder" />}>{params.then(({ id }) => <TripTabs id={id} />)}</Suspense>
            </div>
            {children}
        </>
    );
}
