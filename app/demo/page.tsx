import type { Metadata } from "next";
import DemoSwitch from "@/components/DemoSwitch";

export const metadata: Metadata = { title: "Demo", robots: { index: false } };

// not linked from anywhere: the switch for the class demo (DEMO.md)
export default function DemoPage() {
    return <DemoSwitch />;
}
