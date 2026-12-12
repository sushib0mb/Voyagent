---
version: 1
slug: "components-tripview-tsx"
primary_target: "components/TripView.tsx"
related_targets: ["components/Itinerary.tsx","components/TripMap.tsx","components/TripForm.tsx","app/globals.css"]
---

# Trip view

Scope: the trip view (`/trips/[id]`, `components/TripView.tsx`, `Itinerary.tsx`, `TripMap.tsx`) as the lead surface; the trip form, trips list, landing, account, connect and dev pages inherit the same world. Mode: Operate.

Audience and job: a traveller at a laptop reviewing a multi-day city plan day by day, checking times, rides and problems, removing stops and asking for changes; graders in a short demo who must see that the plan was checked against real timetables.

Constraints: global CSS, no Tailwind; MapLibre map; standard web controls; content and behaviour unchanged.

## Direction contract

THESIS: The itinerary is a railway timetable. Each day is set in ruled columns (arrive, stop, stay, ride, line, leave) and every check result is a footnote mark keyed to a note under the table, so the check is part of the timetable, not a separate warning box. Refuses the card-stack itinerary with photo thumbnails and a generic blue.

OWN-WORLD: white ground, near-black ink, hairline grey rules, a heavy 3px rule under the masthead and table heads; one exception red for footnote marks, errors and closures; one link blue. Condensed grotesk for headings and figures (tabular), system grotesk for body. Transit lines as small boxed codes in their own line colours. Alternate grey row bands. No radius, no shadows.

STORY: the traveller sees the day's timetable, reads each stop and ride at a glance, sees marks where the check found a problem or an estimate, reads the footnote, and fixes it (remove, ask for a change) from the same row.

FIRST VIEWPORT: masthead with Voyagent and nav, heavy rule. Below, the day number and date as the large heading, a boxed day selector (15 to 20), then the timetable filling the left two thirds with the trip's footnotes beneath; the map as a right column with numbered stops. Primary action (ask for a change) sits above the timetable.

FORM: Kursbuch (railway timetable book), IMPECCABLE'S PICK from the first hand, chosen after two re-rolls; seed:fce2f728d2587fbc.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
