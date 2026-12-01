"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// the trip's own pages as boxed tabs, the open one inked, like the timetable's day index
export default function TripTabs({ id }: { id: string }) {
    const path = usePathname();
    const tabs = [
        { href: `/trips/${id}`, label: "Plan" },
        { href: `/trips/${id}/expenses`, label: "Expenses" },
        { href: `/trips/${id}/people`, label: "People" },
        { href: `/trips/${id}/history`, label: "History" },
    ];
    return (
        <nav className="trip-nav" aria-label="trip">
            {tabs.map((t) => (
                <Link key={t.href} href={t.href} className={path === t.href ? "is-on" : undefined} aria-current={path === t.href ? "page" : undefined}>
                    {t.label}
                </Link>
            ))}
        </nav>
    );
}
