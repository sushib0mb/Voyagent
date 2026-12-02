import Link from "next/link";
import HeroCarousel from "@/components/HeroCarousel";
import Reveal from "@/components/Reveal";

// what the pipeline does, one line a step: the part a chatbot itinerary does not have
const STEPS = [
    { head: "Before you go", body: "You get each day laid out with the train or bus between stops and a meal near where you'll be. A checklist shows what to book by when and what to pack." },
    { head: "On the day", body: "The Today view shows where to be next and when to leave. If you fall behind, Voyagent rebuilds the rest of the day from where you are." },
    { head: "Sharing costs", body: "Everyone on the trip logs what they spend. Voyagent works out who owes whom and the fewest payments to settle it." },
];

const PAGES = [
    { href: "/trips/new", label: "Start a trip", note: "Tell it where, when and what you like" },
    { href: "/trips", label: "My trips", note: "Your plans and the ones friends shared with you" },
    { href: "/account#connect", label: "Connect your agent", note: "Plan and edit trips from Claude or another AI assistant" },
    { href: "/account", label: "Profile", note: "Sign-in and account settings" },
] as const;

// landing: a photo opening with the pitch, the three steps, and the way into each part of the app
export default function Home() {
    return (
        <section className="landing">
            <HeroCarousel />

            <Reveal>
            <div className="landing-steps" id="how">
                <h2 data-reveal>One plan, from booking to settling up</h2>
                <ol>
                    {STEPS.map((s, i) => (
                        <li key={s.head} data-reveal style={{ ["--i" as string]: i + 1 }}>
                            <h3>{s.head}</h3>
                            <p>{s.body}</p>
                        </li>
                    ))}
                </ol>
            </div>

            <nav className="landing-index" aria-label="where to go">
                <ul>
                    {PAGES.map((p, i) => (
                        <li key={p.href} data-reveal style={{ ["--i" as string]: i }}>
                            <Link href={p.href}>
                                <span className="landing-index-label">{p.label}</span>
                                <span className="landing-index-note">{p.note}</span>
                                <svg className="landing-index-arrow" viewBox="0 0 24 24" aria-hidden="true">
                                    <path d="M3 12h17M14 5.5l6.5 6.5-6.5 6.5" fill="none" stroke="currentColor" strokeWidth="2" />
                                </svg>
                            </Link>
                        </li>
                    ))}
                </ul>
            </nav>

            </Reveal>

            <p className="landing-foot">
                Voyagent, a CS598 final project. Photos from <a href="https://unsplash.com">Unsplash</a>. Map data ©{" "}
                <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors. Transit routes from{" "}
                <a href="https://transitous.org">Transitous</a>.
            </p>
        </section>
    );
}
