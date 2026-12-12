"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import AccountNav from "@/components/AccountNav";
import Logo from "@/components/Logo";
import ReportProblem from "@/components/ReportProblem";
import { devBuild, devToolsOn, onDemo } from "@/lib/clock";

// the masthead: a solid ink bar with the wordmark and the main pages, the open one underlined. it is the one dark
// band in the app, so it never reads as the ruled heads of the pages below it
export function NavBar({ path }: { path: string }) {
    // the Dev link: in development, or in a browser in demo mode
    const tools = useSyncExternalStore(onDemo, devToolsOn, () => devBuild);
    // someone opening an invite sees only the mark: signing in and the shared trip come first, the rest of the app later
    if (path.startsWith("/join"))
        return (
            <nav className="site-nav" aria-label="main">
                <span className="wordmark">
                    <Logo className="wordmark-mark" />
                </span>
            </nav>
        );
    const links = [
        // a new trip is started from My trips (or the landing), so the form counts as part of it
        { href: "/trips", label: "My trips", on: path === "/trips" || path.startsWith("/trips/") },
        ...(tools ? [{ href: "/dev", label: "Dev", on: path === "/dev" }] : []),
    ];
    return (
        // on the landing the bar floats over the photo instead of sitting above it
        <nav className={`site-nav${path === "/" ? " site-nav--over" : ""}`} aria-label="main">
            {/* the mark alone; the name itself is set on the landing page */}
            <Link href="/" className="wordmark" aria-label="Voyagent home">
                <Logo className="wordmark-mark" />
            </Link>
            {links.map((l) => (
                <Link key={l.href} href={l.href} className={l.on ? "is-on" : undefined} aria-current={l.on ? "page" : undefined}>
                    {l.label}
                </Link>
            ))}
            {/* on every page, trips included, so a visitor can always say what went wrong */}
            <ReportProblem />
            <AccountNav />
        </nav>
    );
}

// the current page is only known at request time, so this renders inside a Suspense boundary in the layout, with
// the same bar minus the underline as its fallback
export default function SiteNav() {
    return <NavBar path={usePathname()} />;
}
