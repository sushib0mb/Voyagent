import Link from "next/link";

// landing: what the app does and where to start
export default function Home() {
    return (
        <section>
            <h1>Voyagent</h1>
            <p>
                Voyagent plans a trip for you with an AI agent that picks real places, then checks the plan against the world: a scheduler
                arranges the picks into days, and every day is tested against real transit timetables, opening hours, your flights and your
                budget. When something does not fit, it says so and reschedules, and you can ask for changes in plain words.
            </p>
            <p>
                <Link href="/trips/new">Start a trip</Link> · <Link href="/try">Try a sample trip</Link> · <Link href="/trips">See my trips</Link>
            </p>
        </section>
    );
}
