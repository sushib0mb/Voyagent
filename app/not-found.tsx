import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found" };

// any address that is not a page. a server component with plain links: next sends it with every route
export default function NotFound() {
    return (
        <section className="not-found">
            <h1>Page not found</h1>
            <p className="muted">There is nothing at this address. It may have been mistyped, or the page has moved.</p>
            <p className="not-found-links">
                <Link href="/trips" className="btn-primary">
                    My trips
                </Link>
                <Link href="/">Home</Link>
            </p>
        </section>
    );
}
