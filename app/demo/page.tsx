import type { Metadata } from "next";
import { notFound } from "next/navigation";
import DemoSwitch from "@/components/DemoSwitch";
import { devBuild } from "@/lib/devClock";

export const metadata: Metadata = { title: "Demo", robots: { index: false } };

// not linked from anywhere: the switch for the class demo (DEMO.md). a 404 in production
export default function DemoPage() {
    if (!devBuild) notFound();
    return <DemoSwitch />;
}
