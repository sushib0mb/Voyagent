import { Suspense } from "react";
import TripTabs from "@/components/TripTabs";

// placeholder: expense tracking against the plan's budget is a planned feature
export default function ExpensesPage({ params }: PageProps<"/trips/[id]/expenses">) {
    return (
        <section className="trip">
            <header className="trip-head">
                <h1>Expenses</h1>
                {/* the trip's id is only known at request time */}
                <Suspense fallback={null}>{params.then(({ id }) => <TripTabs id={id} />)}</Suspense>
            </header>
            <p>Coming soon: track spending against the plan, and re-plan the rest of the trip when you go over budget.</p>
        </section>
    );
}
