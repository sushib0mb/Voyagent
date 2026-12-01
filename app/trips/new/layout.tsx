import type { Metadata } from "next";

// the new trip form (a client page, so its title is set here). pages below that name themselves replace it
export const metadata: Metadata = { title: "New trip" };

export default function Layout({ children }: { children: React.ReactNode }) {
    return children;
}
