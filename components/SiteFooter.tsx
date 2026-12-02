"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Logo from "@/components/Logo";

// the foot of each page: the name, the main pages, the project's source and the credits the map, transit and
// photo services ask for. left off the trip's own pages and the invite page, which shows only the mark

const COLUMNS = [
    {
        title: "Plan",
        links: [
            { href: "/trips/new", label: "Start a trip" },
            { href: "/trips", label: "My trips" },
            { href: "/account#connect", label: "Connect your agent" },
        ],
    },
    {
        title: "Project",
        links: [
            { href: "/#how", label: "How it works" },
            { href: "https://github.com/sushib0mb/Voyagent", label: "Source on GitHub" },
            { href: "/account", label: "Account" },
        ],
    },
    {
        title: "Credits",
        links: [
            { href: "https://www.openstreetmap.org/copyright", label: "Map data © OpenStreetMap contributors" },
            { href: "https://transitous.org", label: "Transit routing by Transitous" },
            { href: "https://unsplash.com", label: "Photos from Unsplash" },
            { href: "https://www.anthropic.com", label: "Plans made with Claude" },
        ],
    },
];

export default function SiteFooter() {
    const path = usePathname();
    // none inside a trip (plan, prepare, today, wrap up, money, people); the new-trip form keeps it
    if (path.startsWith("/trips/") && path !== "/trips/new") return null;
    if (path.startsWith("/join")) return null;
    return (
        <footer className="site-footer">
            <div className="site-footer-top">
                <div className="site-footer-brand">
                    <Link href="/" className="site-footer-name">
                        <Logo className="site-footer-mark" />
                        Voyagent
                    </Link>
                    <p>Day-by-day trip plans, checked against real transit and opening hours.</p>
                </div>
                <nav className="site-footer-links" aria-label="footer">
                    {COLUMNS.map((c) => (
                        <div key={c.title}>
                            <h2>{c.title}</h2>
                            <ul>
                                {c.links.map((l) => (
                                    <li key={l.href}>{l.href.startsWith("/") ? <Link href={l.href}>{l.label}</Link> : <a href={l.href}>{l.label}</a>}</li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </nav>
            </div>
            <p className="site-footer-base">
                © 2026 Voyagent, a CS598 final project. Entry rules and local tips are general guidance, so check official sources
                before you travel.
            </p>
        </footer>
    );
}
