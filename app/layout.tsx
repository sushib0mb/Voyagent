import type { Metadata } from "next";
import { Archivo } from "next/font/google";
import { Suspense } from "react";
import SiteNav, { NavBar } from "@/components/SiteNav";
import GuestTripsOffer from "@/components/GuestTripsOffer";
import PendingInvite from "@/components/PendingInvite";
import SessionSwitch from "@/components/SessionSwitch";
import DevBar from "@/components/DevBar";
import "./globals.css";

// one family for the whole app: its width axis gives the timetable its condensed figures and headings, while
// body text stays at normal width. served from the app itself, not from google at runtime
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });

export const metadata: Metadata = {
    // each page names itself; the site name follows
    title: { template: "%s · Voyagent", default: "Voyagent" },
    description: "an agentic travel companion that plans trips with real places, transit and opening hours",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
    return (
        <html lang="en" className={archivo.variable}>
            <body>
                <Suspense fallback={<NavBar path="" />}>
                    <SiteNav />
                </Suspense>
                <SessionSwitch />
                {/* reads the address (which trip is open), only known at request time */}
                <Suspense fallback={null}>
                    <DevBar />
                </Suspense>
                <main className="page">
                    {/* both read the address (they stay off the invite page), which is only known at request time */}
                    <Suspense fallback={null}>
                        <GuestTripsOffer />
                        <PendingInvite />
                    </Suspense>
                    {children}
                </main>
            </body>
        </html>
    );
}
