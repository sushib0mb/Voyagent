import type { Metadata } from "next";

// the trips list (a client page, so its title is set here). a plain title here would drop the site's template for
// every page below, so it is restated
export const metadata: Metadata = { title: { default: "My trips", template: "%s · Voyagent" } };

export default function Layout({ children }: { children: React.ReactNode }) {
    return children;
}
