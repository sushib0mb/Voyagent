import JoinTrip from "@/components/JoinTrip";

// an invite link: /join#inv_... asks whether to view the shared trip. the token is in the fragment, read in the
// browser, so it never reaches the server's logs
export default function JoinPage() {
    return (
        <section className="join">
            <h1>A trip was shared with you</h1>
            <JoinTrip />
        </section>
    );
}
