import type { Metadata } from "next";
import AccountPanel from "@/components/AccountPanel";

export const metadata: Metadata = { title: "Account · Voyagent" };

export default function AccountPage() {
    return (
        <section>
            <h1>Account</h1>
            <AccountPanel />
        </section>
    );
}
