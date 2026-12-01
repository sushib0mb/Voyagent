import Link from "next/link";
import HeroCarousel from "@/components/HeroCarousel";
import Reveal from "@/components/Reveal";

// what the pipeline does, one line a step: the part a chatbot itinerary does not have
const STEPS = [
    { head: "Pick", body: "Tell it your dates, flights, hotel and what you like. A Claude agent finds real places worth the time." },
    { head: "Arrange", body: "A scheduler fits them into days around your hotel, flights and meals, in an order that makes sense on a map." },
    { head: "Check", body: "Every leg is routed on real transit and tested against opening hours and your budget. What fails is fixed or flagged." },
];

const PAGES = [
    { href: "/trips/new", label: "Start a trip", note: "Plan from your dates, flights and hotel" },
    { href: "/trips", label: "My trips", note: "Every plan you have made, saved as you go" },
    { href: "/account#connect", label: "Connect your agent", note: "Plan from Claude or any MCP client" },
    { href: "/account", label: "Profile", note: "Sign in, agent tokens and your own API key" },
] as const;

// landing: a photo opening with the pitch, the three steps, and the way into each part of the app
export default function Home() {
    return (
        <section className="landing">
            <HeroCarousel />

            <Reveal>
            <div className="landing-steps" id="how">
                <h2 data-reveal>Not a chatbot&rsquo;s guess. A plan that has been checked.</h2>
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
                <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors.
            </p>
        </section>
    );
}
