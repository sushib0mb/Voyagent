import { redirect } from "next/navigation";

// connecting your own agent now lives on the profile page; old links and bookmarks land there
export default function ConnectPage() {
    redirect("/account#connect");
}
