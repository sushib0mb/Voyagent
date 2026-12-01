import type { Metadata } from "next";
import { Suspense } from "react";
import Expenses from "@/components/Expenses";

export const metadata: Metadata = { title: "Expenses" };

// a trip's money: expenses with receipt photos, spending against the plan, re-planning the rest of the trip to
// stay within the budget, and a recap once the trip is over
export default function ExpensesPage({ params }: PageProps<"/trips/[id]/expenses">) {
    return (
        <section className="trip" aria-label="expenses">
            <Suspense fallback={<p className="muted">Loading expenses...</p>}>{params.then(({ id }) => <Expenses id={id} />)}</Suspense>
        </section>
    );
}
