import type { Metadata } from "next";
import DevGate from "@/components/DevGate";

export const metadata: Metadata = { title: "Dev tools" };

// sample plans and planner tools that never call claude: in development, or in a browser in demo mode
export default function DevPage() {
    return <DevGate />;
}
