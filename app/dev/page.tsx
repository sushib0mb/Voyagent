import { notFound } from "next/navigation";
import DevTools from "@/components/DevTools";

// development only: sample plans and planner tools that never call claude
export default function DevPage() {
    if (process.env.NODE_ENV !== "development") notFound();
    return <DevTools />;
}
