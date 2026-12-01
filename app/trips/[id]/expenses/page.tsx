import { Suspense } from "react";
import Expenses from "@/components/Expenses";
import TripTabs from "@/components/TripTabs";

// a trip's money: expenses with receipt photos, spending against the plan, re-planning the rest of the trip to
// stay within the budget, and a recap once the trip is over
export default function ExpensesPage({ params }: PageProps<"/trips/[id]/expenses">) {
    return (
        <section className="trip">
            <header className="trip-head">
                <h1>Expenses</h1>
                {/* the trip's id is only known at request time */}
                <Suspense fallback={null}>{params.then(({ id }) => <TripTabs id={id} />)}</Suspense>
            </header>
            <Suspense fallback={<p className="muted">Loading expenses...</p>}>{params.then(({ id }) => <Expenses id={id} />)}</Suspense>
        </section>
    );
}
