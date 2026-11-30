import type { Metadata } from "next";
import Link from "next/link";
import AccountNav from "@/components/AccountNav";
import GuestTripsOffer from "@/components/GuestTripsOffer";
import "./globals.css";

export const metadata: Metadata = {
    title: "Voyagent",
    description: "an agentic travel companion that plans trips with real places, transit and opening hours",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
    return (
        <html lang="en">
            <body>
                <nav className="site-nav">
                    <Link href="/">
                        <strong>Voyagent</strong>
                    </Link>
                    <Link href="/trips">My trips</Link>
                    <Link href="/trips/new">New trip</Link>
                    <Link href="/try">Try a sample</Link>
                    <Link href="/connect">Connect agent</Link>
                    {process.env.NODE_ENV === "development" && <Link href="/dev">Dev</Link>}
                    <AccountNav />
                </nav>
                <main>
                    <GuestTripsOffer />
                    {children}
                </main>
            </body>
        </html>
    );
}
