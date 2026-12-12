import type { Metadata } from "next";
import { notFound } from "next/navigation";
import DevTools from "@/components/DevTools";
import { devBuild } from "@/lib/devClock";

export const metadata: Metadata = { title: "Dev tools" };

// sample plans and planner tools that never call claude: in development and on preview deployments, a 404 in production
export default function DevPage() {
    if (!devBuild) notFound();
    return <DevTools />;
}
