# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Travelers planning a city trip of a few days, mostly at a desk on a laptop before they leave: they enter dates, flights, hotel, pace and interests, review the plan day by day on a map, and ask for changes. Mobile has to work but does not lead.

A second, equal audience: graders and classmates of a university final project (CS598), who see it in a short demo and judge what it adds beyond a plain chatbot.

## Product Purpose

Voyagent turns a trip request into a day-by-day plan that works in the real world: every leg routed with real transit timetables, opening hours, flights and the budget checked, and anything it cannot confirm said plainly. Success is a plan the traveler can follow without discovering on the day that a museum is closed, a ride takes twice as long, or the flight is missed.

## Positioning

A Claude agent chooses what is worth doing and where to eat; a deterministic scheduler arranges it into days; a checker verifies every leg against real timetables and repairs what fails. A chatbot itinerary sounds right; a Voyagent plan has been checked, and says what it could not check.

## Operating Context

- Pages: landing, try a sample, account, my trips, new trip form, trip view (summary, map, itinerary, ask for a change, remove a stop), expenses (placeholder), connect an outside agent (MCP), dev tools.
- A plan takes minutes to build (agent turns plus real transit lookups); the page streams a log while it works.
- Trips are saved per user (guest or email account) and autosave; an outside agent can edit a trip over MCP.
- Data sources: OpenStreetMap (Nominatim, OSRM), Transitous timetables, OpenFreeMap map tiles.

## Capabilities and Constraints

- Next.js 16 App Router, React 19, TypeScript, Supabase, MapLibre. No Tailwind; global CSS.
- Real Claude runs cost money; samples and the bench run without Claude.
- Each plan carries its check result: errors, warnings, and which times are estimates or borrowed from another week's timetable.
- Undecided: whether the itinerary later serves the traveler during the trip (mobile, live day view).

## Brand Commitments

- The name Voyagent is fixed. No logo, colors or fonts are decided.

## Evidence on Hand

- Real sample trips (Tokyo, Bangkok, Boston) in `lib/samples/`, checked against real transit.
- No users, testimonials, metrics or press exist; do not invent them.

## Product Principles

- Show the check, not just the plan: real times, sources and problems are part of the product, not fine print.
- Say what is unknown. An estimate is labelled as one; nothing unverified is presented as fact.
- The plan is planned: days are filled with things to do, not left as free time.
- Edits are cheap and local: changing one thing should not reshuffle the rest of the trip.
