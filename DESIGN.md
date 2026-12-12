---
name: Voyagent
description: A checked city-trip plan, set like a railway timetable book.
colors:
  paper: "#ffffff"
  ink: "#111111"
  ink-2: "#4a4a48"
  rule: "#cfcfcc"
  band: "#f3f3f1"
  exception-red: "#c8102e"
  link-blue: "#0a4fa3"
  mark: "#ffe58a"
  day-1: "#0072B2"
  day-2: "#D55E00"
  day-3: "#009E73"
  day-4: "#CC79A7"
  day-5: "#B8860B"
  day-6: "#56B4E9"
  day-7: "#7A3E9D"
typography:
  display:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "44px"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 75"
  headline:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "36px"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 75"
  day-numeral:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "42px"
    fontWeight: 300
    lineHeight: 1
    fontVariation: "'wdth' 75"
  title:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 75"
  time:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.1
    fontFeature: "'tnum'"
    fontVariation: "'wdth' 75"
  body:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "'tnum'"
  label:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 700
    letterSpacing: "0.06em"
  small:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.35
  mono:
    fontFamily: "ui-monospace, Cascadia Mono, Consolas, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
rounded:
  none: "0px"
spacing:
  gutter: "28px"
  gutter-phone: "16px"
  column-gap: "28px"
  day-gap: "40px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "0 30px"
    height: "48px"
  button-plain:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "5px 12px"
  button-plain-hover:
    backgroundColor: "{colors.band}"
  button-remove:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    typography: "{typography.small}"
    rounded: "{rounded.none}"
    padding: "2px 8px"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "7px 10px"
    height: "40px"
  index-cell:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "4px 10px"
  index-cell-on:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  timetable-head:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    padding: "6px 8px"
  timetable-row-current:
    backgroundColor: "{colors.mark}"
    textColor: "{colors.ink}"
---

# Design System: Voyagent

## Overview

**Creative North Star: "The Kursbuch"**

Voyagent is set like a railway timetable book. Each day of a trip is a ruled table of arrivals, stops, stays, rides, lines and departures, and every result of the check is a footnote mark keyed to a note under that table. The check is part of the timetable, not a warning box placed on top of it. That matches the product's promise: a plan that has been checked, which says plainly what it could not check.

The page is white paper, near-black ink and grey hairlines, with a heavy 3px rule under every head. Density is high and reads at a glance, as a timetable should: condensed tabular figures, left-aligned columns, alternate grey row bands. Colour is rationed. Red marks exceptions, blue marks links, a highlighter yellow marks the row in hand, and the seven day colours belong to the routes on the map and their swatches. There is no corner radius and no shadow anywhere in the app's own chrome.

The world rejects the card-stack itinerary with photo thumbnails and a generic blue.

**Key Characteristics:**
- Ruled tables with a heavy rule under heads and hairlines between rows
- One family (Archivo), condensed for figures and heads, normal width for reading
- Footnote marks (a, b, c per day; *, †, ‡ for the whole trip) instead of alert boxes
- Boxed, ruled selectors in the manner of a timetable book's tabs
- Square everything; the only circle is a map stop marker
- Light only (`color-scheme: light`)

## Colors

Paper and ink, with three working accents that each have one job, plus a data sequence reserved for days.

### Primary
- **Timetable Ink** (ink): text, every structural rule, the primary button fill and the selected cell of any index. It is the colour of action as well as of reading.

### Secondary
- **Exception Red** (exception-red): footnote marks, error notes, over-budget and failed-check figures, the remove control on hover, and the text caret. It never decorates.
- **Link Blue** (link-blue): links only, underlined 1px and 3px below the baseline, thickening to 2px on hover.

### Tertiary
- **Highlighter Yellow** (mark): the timetable row in focus and its ride detail, and text selection. It sits outside the red and blue pair on purpose: it says "this one, now" and nothing else.

### Data
- **Day Sequence** (day-1 to day-7): an Okabe-Ito based set, ordered so neighbouring days contrast most. A day's colour paints its route and markers on the map and the short swatch bar beside its heading in the timetable, and nothing else. Transit line badges carry the operator's own colour with black or white text chosen for contrast.

### Neutral
- **Paper** (paper): the ground of every page and control.
- **Second Ink** (ink-2): secondary text, end-of-day rows, departure times, hints, meal labels, footers.
- **Hairline** (rule): row rules, the trip sub-nav rule, quiet borders.
- **Band** (band): alternate timetable rows, hover fill on plain buttons and index cells, the planner log.

### Named Rules
**The One Red Rule.** Red means a problem: something the check found, an error, or a stop about to be removed. Apart from the text caret, a red element that points to no problem is wrong.

**The Data Colour Rule.** Day colours and line colours are data. They appear on routes, markers, swatches and line badges, never on buttons, rules or text.

## Typography

**Display Font:** Archivo, condensed (wdth 75) (with system-ui, sans-serif)
**Body Font:** Archivo, normal width (with system-ui, sans-serif)
**Label/Mono Font:** Archivo for labels; ui-monospace, Cascadia Mono, Consolas only for code and tokens

**Character:** one variable family on its width axis. Condensed for anything set like a timetable figure or head, normal width for the sentences people read. Figures are tabular everywhere.

### Hierarchy
- **Display** (800, 44px, 1.05; 34px on phones): page headings.
- **Headline** (800, 36px, 1.05; 28px on phones): a day's date over its timetable.
- **Day numeral** (300, 42px, 1): the day number beside the headline, light against the heavy date.
- **Title** (800, 26px, 1.05): the trip name in its head and the wordmark (22px on phones); h3 and form group legends at 22px.
- **Time** (700, 22px, 1.1; 16px on phones): arrival times in the first column. Departure times use 400 in Second Ink.
- **Body** (400, 15px, 1.45): running text, timetable cells, inputs. Paragraphs cap at 72ch except summary and totals lines.
- **Label** (700, 13px, 0.06em, uppercase): timetable column heads and form field labels. Meal labels use the same treatment at 12px, 400, Second Ink.
- **Small** (400, 13px to 14px, 1.35): notes, hints, footers, ride detail.

### Named Rules
**The Width Axis Rule.** Headings, times, table heads, the day index, the wordmark and large inputs are condensed (wdth 75). Body text is never condensed.

**The Tabular Rule.** All figures are tabular so times and minutes align down a column.

## Layout

Pages sit inside a 28px side gutter (16px at 640px and below). Pages other than the trip read at a 960px measure; the trip uses the full width.

The trip page is a head line (name, dates, status pushed to the far end) over a heavy rule, a one-line summary, then a two-column grid: the timetable at two fractions on the left and the map at one fraction (at least 340px) on the right, 28px apart. The map is sticky 12px from the top and stands about the viewport's height. Above the timetable sit the change request (one field and its action), the totals line between two ink rules, trip-wide notes, and the day index. Days stack with 40px between them.

At 960px and below the grid becomes one column, the map moves above the timetable at 380px tall, and the summary wraps in full (above that width it is one truncated line). At 640px and below the timetable drops the Stay and Leave columns, cell padding tightens to 3px, ride and line cells wrap, the remove control becomes a small underlined text link, the wordmark takes its own line, and the form's primary button goes full width.

The form is a single 960px column of ruled groups: rows auto-fit at 130px minimum with 16px by 18px gaps, a lead row with a large destination field, groups separated by an ink hairline, and a foot over a heavy rule holding the budget and the primary action.

## Elevation & Depth

Flat. The app adds no shadows. Depth and grouping come from rules: a 3px ink rule under the masthead, trip head, table heads, form top and form foot; 1px ink rules around boxed controls and the totals line; 1px hairlines between rows. The map overlay panels sit on the map as paper boxes with a 1px ink border.

### Named Rules
**The Rule Not Shadow Rule.** If something needs separating, draw a rule. Heavy rule under a head, hairline between items.

## Shapes

Square corners throughout (rounded.none): buttons, inputs, steppers, index cells, segmented choices, line badges, map panels and the map frame. The one circle in the system is the map stop marker, which carries the stop number in white on the day colour with a white ring; meal markers invert to a ringed white disc, the hotel is ink, airports are smaller and grey. The day swatch is a short 22px by 8px bar, echoed at 14px by 5px in the map's day selector.

## Components

### Buttons
Ruled boxes, never pills.
- **Shape:** square (0px).
- **Primary:** ink fill, paper text, 17px bold, 48px tall, 30px side padding. Hover darkens slightly; disabled is a mid grey fill.
- **Plain:** paper with a 1px ink border, 5px by 12px; hover fills with Band; disabled drops to Second Ink text and a hairline border.
- **Remove:** 13px Second Ink text in a hairline box on a transparent ground; hover turns text and border red. On phones it becomes a borderless underlined 12px text link.
- **Focus:** a 2px ink outline, 2px offset, for every focusable element.

### Index and segmented choice
The day index is a row of boxed cells sharing ink borders: the date at 18px bold condensed with the short weekday at 12px in Second Ink. Hover fills with Band; the current day inverts to ink with paper text. The form's segmented choice (pace, getting around) and the map's style and day selectors use the same boxed, inverting cell.

### Inputs / Fields
- **Style:** 1px ink border, square, paper ground, 40px minimum height, 7px by 10px padding. Labels sit above in the Label style; hints sit below in Small, Second Ink.
- **Focus:** a 2px ink outline inset by 2px.
- **Variants:** the large destination field (52px, 24px bold condensed); a numeric stepper boxed in ink with drawn plus and minus glyphs; short numeric and three-letter code fields.

### Navigation
The masthead is the condensed wordmark (26px, 800) followed by plain ink links, over a 3px ink rule; links underline on hover; the account area sits at the far end. The trip's sub-nav is a row of blue links over a hairline.

### Timetable (signature)
One table per day under a head of light day numeral, heavy date and day swatch, with the day's one-line reason in Second Ink below. Columns: Arrive, Stop, Stay, Ride in, Line, Leave, and an unlabelled remove column. Heads use the Label style over a 3px ink rule; rows are 7px by 8px with hairlines and Band on alternate rows. The origin and terminus rows (hotel, airport) are set in Second Ink. A stop name is a button; choosing it highlights the row in Highlighter Yellow and opens the ride stop by stop underneath, on the same yellow. A stop's footnote marks sit inside its button so they wrap with the last word; its accessible name therefore includes the mark ("Langone Park a"), and clicking the mark focuses that step too. Under the table: the footnotes, then a Small footer with the stop count and spend.

### Footnotes
Marks are red, bold, at 0.75em as superscripts. Notes are a list in a 22px mark column and a text column at 14px; error notes are red throughout. Day notes use letters; trip-wide notes use *, †, ‡, §, ¶ so they never clash.

### Line badge
A small boxed code (13px bold, min 24px wide) in the operator's colour, with black or white text by contrast, inside a faint dark border.

### Totals line
The trip's estimate, the breakdown and the check result on one line between two ink rules; any figure in trouble turns red and carries its mark.

## Do's and Don'ts

### Do:
- **Do** report every check result as a footnote mark on the thing it concerns, with the note under its table.
- **Do** set times, heads and figures in the condensed cut (wdth 75) with tabular figures, and body text at normal width.
- **Do** separate with rules: 3px ink under heads, 1px hairline (rule) between rows.
- **Do** box selectors as ruled cells and invert the chosen one to ink on paper.
- **Do** use Highlighter Yellow (mark) only for the row or step in focus and for text selection.
- **Do** keep every focusable element on a 2px ink outline.

### Don't:
- **Don't** use corner radius on any UI box; the circle belongs to map stop markers alone.
- **Don't** add shadows to the app's own surfaces.
- **Don't** use red for anything but problems and the remove hover (the caret aside), or blue for anything that is not a link.
- **Don't** put day or line colours on chrome, text or buttons.
- **Don't** build an itinerary as a stack of cards with photo thumbnails.
- **Don't** condense body text.
