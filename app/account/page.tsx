import type { Metadata } from "next";
import AccountPanel from "@/components/AccountPanel";
import ApiKeySettings from "@/components/ApiKeySettings";

export const metadata: Metadata = { title: "Account · Voyagent" };

export default function AccountPage() {
    return (
        <section>
            <h1>Account</h1>
            <AccountPanel />
            <ApiKeySettings />
        </section>
    );
}
