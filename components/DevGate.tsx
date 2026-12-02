"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import DevTools from "@/components/DevTools";
import { devBuild, devToolsOn, onDemo } from "@/lib/devClock";

// /dev: the developer tools in development, or in a browser in demo mode (/demo); a pointer to /demo otherwise
export default function DevGate() {
    const tools = useSyncExternalStore(onDemo, devToolsOn, () => devBuild);
    if (tools) return <DevTools />;
    return (
        <section className="trip-missing">
            <h1>Developer tools</h1>
            <p className="muted">
                They are on in development and in demo mode. <Link href="/demo">Turn on demo mode</Link>
            </p>
        </section>
    );
}
