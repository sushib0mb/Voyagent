// before-trip help for the Prepare tab (lib/prepare.ts builds the checklist items from it): sights in the plan that
// usually need tickets booked ahead, entry rules and practical facts for the destination's country, and a packing
// list shaped by the season, the trip's length and what is in the plan. pure and free: hand-kept tables, no
// network and no Claude. the tables are general guidance, not live data, and the Prepare tab says so

import { addDays } from "./time";
import type { Draft, Registry } from "./types";

// a sight in the plan, as the checklist needs it (meals left out)
export interface PlanSight {
    id: string;
    name: string;
    // the trip day it is on, YYYY-MM-DD
    day: string;
    // the map's tag, e.g. "tourism=museum"
    kind: string;
}

// the sights in a plan with their days, restaurants left out, each place once (its first day)
export function planSights(draft: Pick<Draft, "days"> | null | undefined, registry: Registry | null | undefined): PlanSight[] {
    const seen = new Set<string>();
    const out: PlanSight[] = [];
    for (const day of draft?.days ?? [])
        for (const stop of day.stops ?? []) {
            const place = registry?.[stop.place_id];
            if (stop.meal || !place || seen.has(stop.place_id)) continue;
            if (/^amenity=(restaurant|cafe|fast_food|bar|pub|food_court)$/.test(place.kind)) continue;
            seen.add(stop.place_id);
            out.push({ id: stop.place_id, name: stop.name_en?.trim() || place.name, day: day.date, kind: place.kind });
        }
    return out;
}

// lower case, accents dropped, so "Musée d'Orsay" and "Sagrada Família" match plain patterns
export const fold = (s: string) =>
    s
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/[’`]/g, "'")
        .toLowerCase();

// ---------------------------------------------------------------------------------------------------------------
// booking ahead: well-known sights that sell out or need a timed ticket, and how many days ahead to book

interface BookRule {
    match: RegExp;
    days: number;
    why: string;
}

const BOOK_AHEAD: BookRule[] = [
    // United States
    { match: /isabella stewart gardner/, days: 7, why: "timed-entry tickets; weekends sell out" },
    { match: /boston tea party ship/, days: 3, why: "timed tours sell out in busy months" },
    { match: /fenway park/, days: 7, why: "tours and game tickets sell out" },
    { match: /statue of liberty/, days: 30, why: "ferry tickets with pedestal or crown access go weeks ahead" },
    { match: /9\/11 memorial|national september 11/, days: 3, why: "timed-entry tickets" },
    { match: /summit one vanderbilt/, days: 7, why: "timed tickets; sunset slots go first" },
    { match: /alcatraz/, days: 30, why: "ferry tickets sell out weeks ahead" },
    { match: /^(the )?white house$/, days: 30, why: "tours are requested at least 21 days ahead (through a member of Congress, or your embassy)" },
    // Europe
    { match: /louvre/, days: 14, why: "timed-entry tickets are required" },
    { match: /eiffel tower|tour eiffel/, days: 30, why: "summit tickets sell out; they go on sale about 60 days ahead" },
    { match: /sainte-chapelle/, days: 7, why: "timed tickets" },
    { match: /catacombs of paris|catacombes/, days: 14, why: "timed tickets sell out" },
    { match: /musee d'orsay/, days: 7, why: "timed tickets; skip the long line" },
    { match: /versailles/, days: 14, why: "timed tickets for the palace" },
    { match: /sagrada familia/, days: 21, why: "timed tickets often sell out" },
    { match: /park guell/, days: 7, why: "timed tickets for the monumental zone" },
    { match: /casa batllo|casa mila|la pedrera/, days: 7, why: "timed tickets" },
    { match: /alhambra/, days: 60, why: "tickets sell out months ahead; book as soon as your dates are set" },
    { match: /vatican museum|musei vaticani|sistine chapel/, days: 30, why: "timed tickets sell out" },
    { match: /colosseum|colosseo/, days: 30, why: "timed tickets sell out, the arena and underground first" },
    { match: /borghese/, days: 21, why: "reservations are required" },
    { match: /last supper|cenacolo|santa maria delle grazie/, days: 60, why: "tickets are released in batches and go within hours" },
    { match: /uffizi/, days: 14, why: "timed tickets; skip the long line" },
    { match: /galleria dell'accademia|accademia gallery/, days: 14, why: "timed tickets; skip the long line" },
    { match: /anne frank/, days: 42, why: "sold online only, released six weeks ahead" },
    { match: /van gogh museum/, days: 14, why: "timed tickets, sold online only" },
    { match: /rijksmuseum/, days: 3, why: "timed tickets" },
    { match: /neuschwanstein/, days: 14, why: "timed tours sell out" },
    { match: /reichstag/, days: 14, why: "free, but the dome needs registering ahead" },
    { match: /tower of london/, days: 3, why: "cheaper and quicker online" },
    { match: /westminster abbey/, days: 3, why: "timed tickets" },
    { match: /london eye/, days: 3, why: "timed tickets" },
    { match: /stonehenge/, days: 7, why: "timed tickets" },
    { match: /warner bros\.? studio tour|harry potter studio/, days: 30, why: "timed tickets sell out weeks ahead" },
    { match: /acropolis/, days: 7, why: "timed-entry slots" },
    { match: /edinburgh castle/, days: 7, why: "timed tickets" },
    // Asia, Middle East, elsewhere
    { match: /tokyo skytree/, days: 3, why: "timed tickets; sunset is busiest" },
    { match: /shibuya sky/, days: 21, why: "sunset slots sell out weeks ahead" },
    { match: /teamlab/, days: 14, why: "timed tickets sell out" },
    { match: /ghibli museum/, days: 30, why: "each month's tickets go on sale on the 10th of the month before and sell out fast" },
    { match: /pokemon cafe/, days: 31, why: "reservations open 31 days ahead" },
    { match: /katsura (imperial villa|rikyu)/, days: 30, why: "visits are by reservation" },
    { match: /secret garden|huwon/, days: 7, why: "guided tours with limited places" },
    { match: /disneyland|disneysea|disney world/, days: 30, why: "tickets are dated and sell out on busy days" },
    { match: /universal studios/, days: 14, why: "dated tickets and express passes sell out" },
    { match: /burj khalifa/, days: 7, why: "timed tickets; sunset slots go first" },
    { match: /taj mahal/, days: 2, why: "timed tickets online skip the ticket line" },
    { match: /machu picchu/, days: 90, why: "daily entries are capped and sell out months ahead" },
    { match: /sydney opera house/, days: 7, why: "tours and shows sell out" },
];

export interface Booking {
    sight: PlanSight;
    // YYYY-MM-DD
    bookBy: string;
    why: string;
}

// the plan's sights that are usually booked ahead, soonest deadline first. "book by" counts back from the day the
// sight is on (the trip's first day when it has none)
export function bookings(sights: PlanSight[], startDate: string): Booking[] {
    const out: Booking[] = [];
    for (const sight of sights) {
        const rule = BOOK_AHEAD.find((r) => r.match.test(fold(sight.name)));
        if (!rule) continue;
        const day = sight.day || startDate;
        if (!day) continue;
        out.push({ sight, bookBy: addDays(day, -rule.days), why: rule.why });
    }
    return out.sort((a, b) => a.bookBy.localeCompare(b.bookBy) || a.sight.name.localeCompare(b.sight.name));
}

// ---------------------------------------------------------------------------------------------------------------
// countries: entry rules and the practical facts a visitor asks about first

export interface Country {
    code: string;
    name: string;
    // "the United States", "Japan"
    the?: boolean;
    currency: string;
    // how people pay, when it is worth knowing
    paying?: string;
    plugs: string;
    tipping: string;
    emergency: string;
    // what most visitors need before they fly, in a sentence
    entry: string;
    // the one thing to do before flying, as a checkbox, when there is one
    entryTask?: string;
    // time zones (exact, or a prefix ending in "/"), for when the destination's name is not in the tables
    zones: string[];
    // names of the country, matched in the trip's destination
    names: string[];
    // a country's usual transit card when the city has none of its own
    transit?: string;
}

const SCHENGEN =
    "In the Schengen area many visitors (including from the US, Canada, the UK and Australia) stay visa-free for up to 90 days in any 180; the first entry records your fingerprints and photo at the border (EES). Check whether ETIAS applies to you before you go.";

const COUNTRIES: Country[] = [
    {
        code: "US",
        name: "United States",
        the: true,
        currency: "US dollar (USD)",
        paying: "cards and phone payments almost everywhere",
        plugs: "types A and B, 120 V",
        tipping: "18–20% at sit-down restaurants, about $1–2 a drink at bars, 15–20% for taxis",
        emergency: "911",
        entry: "Visitors from Visa Waiver countries need an approved ESTA before flying (apply at least 72 hours ahead); everyone else needs a visa.",
        entryTask: "ESTA or visa approved",
        zones: ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Phoenix", "America/Anchorage", "Pacific/Honolulu", "America/Detroit", "America/Boise", "America/Indiana/", "America/Kentucky/"],
        names: ["united states", "usa", "u.s.", "america"],
    },
    {
        code: "CA",
        name: "Canada",
        currency: "Canadian dollar (CAD)",
        paying: "cards and tap-to-pay almost everywhere",
        plugs: "types A and B, 120 V",
        tipping: "15–20% at restaurants and for taxis",
        emergency: "911",
        entry: "Visa-exempt visitors flying in need an eTA (US citizens do not); others need a visa.",
        entryTask: "eTA or visa approved (if you need one)",
        zones: ["America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg", "America/Halifax", "America/St_Johns", "America/Regina", "America/Montreal"],
        names: ["canada"],
    },
    {
        code: "MX",
        name: "Mexico",
        currency: "Mexican peso (MXN)",
        paying: "cards in cities; cash for markets, street food and small shops",
        plugs: "types A and B, 127 V",
        tipping: "10–15% at restaurants",
        emergency: "911",
        entry: "Many visitors (including from the US, Canada, the UK and the EU) enter visa-free as tourists; keep the entry record you get on arrival.",
        zones: ["America/Mexico_City", "America/Cancun", "America/Tijuana", "America/Monterrey", "America/Merida", "America/Mazatlan", "America/Chihuahua"],
        names: ["mexico"],
    },
    {
        code: "GB",
        name: "United Kingdom",
        the: true,
        currency: "pound sterling (GBP)",
        paying: "contactless almost everywhere; some places take no cash",
        plugs: "type G, 230 V",
        tipping: "10–12.5% at restaurants when service is not already on the bill; not expected at pubs",
        emergency: "999 or 112",
        entry: "Most visitors who need no visa (including from the US, Canada and the EU) need an Electronic Travel Authorisation (ETA) before travelling.",
        entryTask: "UK ETA or visa approved",
        zones: ["Europe/London"],
        names: ["united kingdom", "england", "scotland", "wales", "britain", "uk"],
    },
    {
        code: "IE",
        name: "Ireland",
        currency: "euro (EUR)",
        plugs: "type G, 230 V",
        tipping: "10–15% at restaurants for good service",
        emergency: "112 or 999",
        entry: "Ireland is outside Schengen. Many visitors (including from the US, Canada and the UK) need no visa for up to 90 days.",
        zones: ["Europe/Dublin"],
        names: ["ireland"],
    },
    {
        code: "FR",
        name: "France",
        currency: "euro (EUR)",
        plugs: "types C and E, 230 V",
        tipping: "service is included; round up or leave 5–10% for good service",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Paris"],
        names: ["france"],
    },
    {
        code: "ES",
        name: "Spain",
        currency: "euro (EUR)",
        plugs: "types C and F, 230 V",
        tipping: "not expected; round up or leave a few euros",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Madrid", "Atlantic/Canary"],
        names: ["spain"],
    },
    {
        code: "PT",
        name: "Portugal",
        currency: "euro (EUR)",
        plugs: "types C and F, 230 V",
        tipping: "5–10% for good service",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Lisbon", "Atlantic/Madeira", "Atlantic/Azores"],
        names: ["portugal"],
    },
    {
        code: "IT",
        name: "Italy",
        currency: "euro (EUR)",
        plugs: "types C, F and L, 230 V",
        tipping: "a cover charge (coperto) is often on the bill; tipping is not expected, round up if you like",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Rome"],
        names: ["italy"],
    },
    {
        code: "DE",
        name: "Germany",
        currency: "euro (EUR)",
        paying: "cards are common, but some cafés and small shops still take cash only",
        plugs: "types C and F, 230 V",
        tipping: "round up or add 5–10%, saying the total as you pay",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Berlin"],
        names: ["germany"],
        transit: "a day ticket, or the Deutschlandticket for a month of local transit nationwide",
    },
    {
        code: "NL",
        name: "Netherlands",
        the: true,
        currency: "euro (EUR)",
        paying: "cards everywhere; some places take no cash",
        plugs: "types C and F, 230 V",
        tipping: "5–10% for good service",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Amsterdam"],
        names: ["netherlands", "holland"],
        transit: "tap a contactless card or phone on trains, trams and buses (OVpay)",
    },
    {
        code: "BE",
        name: "Belgium",
        currency: "euro (EUR)",
        plugs: "types C and E, 230 V",
        tipping: "service is included; round up",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Brussels"],
        names: ["belgium"],
    },
    {
        code: "CH",
        name: "Switzerland",
        currency: "Swiss franc (CHF); euros are not legal tender",
        plugs: "types C and J, 230 V",
        tipping: "service is included; round up",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Zurich"],
        names: ["switzerland"],
        transit: "the SBB Mobile app, or a Swiss Travel Pass for trains, boats and city transit",
    },
    {
        code: "AT",
        name: "Austria",
        currency: "euro (EUR)",
        plugs: "types C and F, 230 V",
        tipping: "round up or add 5–10%",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Vienna"],
        names: ["austria"],
    },
    {
        code: "CZ",
        name: "Czech Republic",
        the: true,
        currency: "Czech koruna (CZK); euros only at some tourist places, at a poor rate",
        plugs: "types C and E, 230 V",
        tipping: "about 10% at restaurants",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Prague"],
        names: ["czech", "czechia"],
    },
    {
        code: "GR",
        name: "Greece",
        currency: "euro (EUR)",
        paying: "cards in cities; cash for small tavernas and islands",
        plugs: "types C and F, 230 V",
        tipping: "5–10% at restaurants",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Athens"],
        names: ["greece"],
    },
    {
        code: "DK",
        name: "Denmark",
        currency: "Danish krone (DKK)",
        paying: "cards and phones nearly everywhere",
        plugs: "types C, E, F and K, 230 V",
        tipping: "not expected; service is included",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Copenhagen"],
        names: ["denmark"],
    },
    {
        code: "SE",
        name: "Sweden",
        currency: "Swedish krona (SEK)",
        paying: "cards and phones everywhere; many places take no cash",
        plugs: "types C and F, 230 V",
        tipping: "not expected; round up for good service",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Stockholm"],
        names: ["sweden"],
    },
    {
        code: "NO",
        name: "Norway",
        currency: "Norwegian krone (NOK)",
        paying: "cards and phones everywhere",
        plugs: "types C and F, 230 V",
        tipping: "not expected; round up for good service",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Oslo"],
        names: ["norway"],
    },
    {
        code: "IS",
        name: "Iceland",
        currency: "Icelandic króna (ISK)",
        paying: "cards everywhere, even for tiny amounts",
        plugs: "types C and F, 230 V",
        tipping: "not expected",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Atlantic/Reykjavik"],
        names: ["iceland"],
    },
    {
        code: "PL",
        name: "Poland",
        currency: "Polish złoty (PLN)",
        plugs: "types C and E, 230 V",
        tipping: "about 10% at restaurants",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Warsaw"],
        names: ["poland"],
    },
    {
        code: "HU",
        name: "Hungary",
        currency: "Hungarian forint (HUF)",
        plugs: "types C and F, 230 V",
        tipping: "10–15% when no service charge is on the bill",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Budapest"],
        names: ["hungary"],
    },
    {
        code: "HR",
        name: "Croatia",
        currency: "euro (EUR)",
        plugs: "types C and F, 230 V",
        tipping: "about 10% at restaurants",
        emergency: "112",
        entry: SCHENGEN,
        zones: ["Europe/Zagreb"],
        names: ["croatia"],
    },
    {
        code: "TR",
        name: "Türkiye",
        currency: "Turkish lira (TRY)",
        plugs: "types C and F, 230 V",
        tipping: "5–10% at restaurants",
        emergency: "112",
        entry: "Many visitors (including from the US, the EU and the UK) enter visa-free for up to 90 days; others apply for an e-Visa online.",
        zones: ["Europe/Istanbul"],
        names: ["turkey", "turkiye"],
    },
    {
        code: "JP",
        name: "Japan",
        currency: "Japanese yen (JPY)",
        paying: "cards in cities, but carry cash for small restaurants, shrines and markets",
        plugs: "types A and B, 100 V",
        tipping: "not done; it can cause confusion",
        emergency: "110 for police, 119 for ambulance and fire",
        entry: "Many visitors (including from the US, Canada, the UK and the EU) enter visa-free for up to 90 days. Fill in Visit Japan Web before you land for quicker immigration and customs.",
        entryTask: "Visit Japan Web filled in",
        zones: ["Asia/Tokyo"],
        names: ["japan"],
        transit: "Suica or PASMO, added to your phone's wallet or bought at a station",
    },
    {
        code: "KR",
        name: "South Korea",
        currency: "South Korean won (KRW)",
        paying: "cards almost everywhere",
        plugs: "types C and F, 220 V",
        tipping: "not done",
        emergency: "112 for police, 119 for ambulance and fire",
        entry: "Visitors who need no visa may need a K-ETA before flying (some countries are exempt for now); check the official K-ETA site.",
        entryTask: "K-ETA approved, or confirmed not needed",
        zones: ["Asia/Seoul"],
        names: ["korea"],
        transit: "T-money, bought at a convenience store or station",
    },
    {
        code: "CN",
        name: "China",
        currency: "Chinese yuan (CNY)",
        paying: "phone payments (Alipay, WeChat Pay) almost everywhere; set one up with a foreign card before you go",
        plugs: "types A, C and I, 220 V",
        tipping: "not done",
        emergency: "110 for police, 120 for ambulance, 119 for fire",
        entry: "Many visitors need a visa; some passports get visa-free or 240-hour transit entry. Check before booking.",
        entryTask: "Visa, or visa-free entry confirmed",
        zones: ["Asia/Shanghai", "Asia/Urumqi"],
        names: ["china"],
        transit: "the metro QR code in Alipay or WeChat",
    },
    {
        code: "HK",
        name: "Hong Kong",
        currency: "Hong Kong dollar (HKD)",
        plugs: "type G, 220 V",
        tipping: "a 10% service charge is usually on the bill",
        emergency: "999",
        entry: "Many visitors enter visa-free, for 7 to 180 days depending on the passport.",
        zones: ["Asia/Hong_Kong"],
        names: ["hong kong"],
    },
    {
        code: "TW",
        name: "Taiwan",
        currency: "New Taiwan dollar (TWD)",
        paying: "cash for night markets and small shops",
        plugs: "types A and B, 110 V",
        tipping: "a 10% service charge is often on the bill; no tipping otherwise",
        emergency: "110 for police, 119 for ambulance and fire",
        entry: "Many visitors enter visa-free for up to 90 days; fill in the online arrival card before you land.",
        zones: ["Asia/Taipei"],
        names: ["taiwan"],
    },
    {
        code: "SG",
        name: "Singapore",
        currency: "Singapore dollar (SGD)",
        plugs: "type G, 230 V",
        tipping: "a service charge is on the bill; no tipping",
        emergency: "999 for police, 995 for ambulance and fire",
        entry: "Submit the SG Arrival Card online within 3 days before you arrive.",
        entryTask: "SG Arrival Card submitted",
        zones: ["Asia/Singapore"],
        names: ["singapore"],
        transit: "tap a contactless card or phone on trains and buses",
    },
    {
        code: "TH",
        name: "Thailand",
        currency: "Thai baht (THB)",
        paying: "cash for street food, markets and taxis; cards in malls and hotels",
        plugs: "types A, B, C and O, 220 V",
        tipping: "not expected; round up, or leave 20–50 baht at restaurants",
        emergency: "191 for police, 1669 for ambulance, 1155 for the tourist police (English)",
        entry: "Many visitors enter visa-free; everyone fills in the Thailand Digital Arrival Card (TDAC) online within 3 days before arriving.",
        entryTask: "Thailand Digital Arrival Card (TDAC) filled in",
        zones: ["Asia/Bangkok"],
        names: ["thailand"],
    },
    {
        code: "VN",
        name: "Vietnam",
        currency: "Vietnamese dong (VND)",
        paying: "cash for most things outside hotels and malls",
        plugs: "types A, C and F, 220 V",
        tipping: "not expected; small tips are welcome",
        emergency: "113 for police, 115 for ambulance, 114 for fire",
        entry: "Many visitors need an e-Visa, applied for online; some passports are visa-free for a shorter stay.",
        entryTask: "e-Visa approved, or visa-free entry confirmed",
        zones: ["Asia/Ho_Chi_Minh"],
        names: ["vietnam", "viet nam"],
    },
    {
        code: "ID",
        name: "Indonesia",
        currency: "Indonesian rupiah (IDR)",
        plugs: "types C and F, 230 V",
        tipping: "5–10% when no service charge is on the bill",
        emergency: "112",
        entry: "Many visitors buy a visa on arrival, or the e-VOA online before flying; Bali also charges a tourist levy.",
        entryTask: "e-VOA (or visa) and any tourist levy paid",
        zones: ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"],
        names: ["indonesia", "bali"],
    },
    {
        code: "MY",
        name: "Malaysia",
        currency: "Malaysian ringgit (MYR)",
        plugs: "type G, 240 V",
        tipping: "not expected",
        emergency: "999",
        entry: "Many visitors enter visa-free; fill in the Malaysia Digital Arrival Card (MDAC) within 3 days before arriving.",
        entryTask: "Malaysia Digital Arrival Card filled in",
        zones: ["Asia/Kuala_Lumpur", "Asia/Kuching"],
        names: ["malaysia"],
    },
    {
        code: "PH",
        name: "Philippines",
        the: true,
        currency: "Philippine peso (PHP)",
        plugs: "types A, B and C, 220 V",
        tipping: "about 10% when no service charge is on the bill",
        emergency: "911",
        entry: "Many visitors enter visa-free; register on eTravel within 72 hours before arriving.",
        entryTask: "eTravel registration done",
        zones: ["Asia/Manila"],
        names: ["philippines"],
    },
    {
        code: "IN",
        name: "India",
        currency: "Indian rupee (INR)",
        paying: "UPI phone payments and cash; cards in hotels and bigger shops",
        plugs: "types C, D and M, 230 V",
        tipping: "about 10% at restaurants",
        emergency: "112",
        entry: "Most visitors need a visa; many can get an e-Visa online before travel.",
        entryTask: "e-Visa or visa approved",
        zones: ["Asia/Kolkata", "Asia/Calcutta"],
        names: ["india"],
    },
    {
        code: "AE",
        name: "United Arab Emirates",
        the: true,
        currency: "UAE dirham (AED)",
        plugs: "type G, 230 V",
        tipping: "10–15% when no service charge is on the bill",
        emergency: "999 for police, 998 for ambulance",
        entry: "Many visitors get a free visa on arrival or enter visa-free; others apply before travel.",
        zones: ["Asia/Dubai"],
        names: ["united arab emirates", "uae", "emirates"],
        transit: "a Nol card for the metro, trams and buses",
    },
    {
        code: "AU",
        name: "Australia",
        currency: "Australian dollar (AUD)",
        paying: "tap-to-pay almost everywhere",
        plugs: "type I, 230 V",
        tipping: "not expected; about 10% for great service",
        emergency: "000",
        entry: "Everyone except New Zealand citizens needs a visa before flying: for many, an ETA or eVisitor applied for online.",
        entryTask: "ETA, eVisitor or visa approved",
        zones: ["Australia/"],
        names: ["australia"],
    },
    {
        code: "NZ",
        name: "New Zealand",
        currency: "New Zealand dollar (NZD)",
        plugs: "type I, 230 V",
        tipping: "not expected",
        emergency: "111",
        entry: "Visa-waiver visitors need an NZeTA before travel and pay the visitor levy with it.",
        entryTask: "NZeTA approved",
        zones: ["Pacific/Auckland"],
        names: ["new zealand"],
    },
    {
        code: "BR",
        name: "Brazil",
        currency: "Brazilian real (BRL)",
        paying: "cards and Pix phone payments widely",
        plugs: "types C and N, 127 or 220 V depending on the city",
        tipping: "a 10% service charge is usually on the bill",
        emergency: "190 for police, 192 for ambulance, 193 for fire",
        entry: "Visitors from the US, Canada and Australia need an e-Visa (since April 2025); many others enter visa-free.",
        entryTask: "e-Visa approved, or visa-free entry confirmed",
        zones: ["America/Sao_Paulo", "America/Bahia", "America/Fortaleza", "America/Recife", "America/Manaus", "America/Belem"],
        names: ["brazil", "brasil"],
    },
    {
        code: "AR",
        name: "Argentina",
        currency: "Argentine peso (ARS)",
        paying: "cards widely; foreign cards often get a better rate than cash exchange",
        plugs: "types C and I, 220 V",
        tipping: "about 10% at restaurants",
        emergency: "911",
        entry: "Many visitors enter visa-free for up to 90 days.",
        zones: ["America/Argentina/", "America/Buenos_Aires"],
        names: ["argentina"],
        transit: "a SUBE card for the subway and buses",
    },
    {
        code: "PE",
        name: "Peru",
        currency: "Peruvian sol (PEN)",
        paying: "cash for markets and small towns",
        plugs: "types A and C, 220 V",
        tipping: "about 10% at restaurants",
        emergency: "105 for police, 116 for fire",
        entry: "Many visitors enter visa-free for up to 90 days (183 for some).",
        zones: ["America/Lima"],
        names: ["peru"],
    },
    {
        code: "ZA",
        name: "South Africa",
        currency: "South African rand (ZAR)",
        plugs: "types M and N, 230 V",
        tipping: "10–15% at restaurants; small tips for car guards and petrol attendants",
        emergency: "10111 for police, 10177 for ambulance, 112 from a mobile",
        entry: "Many visitors enter visa-free for up to 90 days; your passport needs two blank pages.",
        zones: ["Africa/Johannesburg"],
        names: ["south africa"],
    },
    {
        code: "EG",
        name: "Egypt",
        currency: "Egyptian pound (EGP)",
        paying: "cash for most things; small notes for tips",
        plugs: "types C and F, 220 V",
        tipping: "expected (baksheesh): 10–15% at restaurants, small tips for help",
        emergency: "122 for police, 123 for ambulance",
        entry: "Most visitors need a visa: an e-Visa online, or a visa on arrival for some passports.",
        entryTask: "e-Visa approved (or visa on arrival confirmed)",
        zones: ["Africa/Cairo"],
        names: ["egypt"],
    },
    {
        code: "MA",
        name: "Morocco",
        currency: "Moroccan dirham (MAD); it cannot be bought abroad, so change or withdraw on arrival",
        paying: "cash in medinas and souks",
        plugs: "types C and E, 220 V",
        tipping: "about 10% at restaurants",
        emergency: "19 for police, 15 for ambulance",
        entry: "Many visitors (including from the US, Canada, the UK and the EU) enter visa-free for up to 90 days.",
        zones: ["Africa/Casablanca"],
        names: ["morocco"],
    },
];

const COUNTRY = new Map(COUNTRIES.map((c) => [c.code, c]));

export const countryName = (c: Country) => (c.the ? `the ${c.name}` : c.name);

// ---------------------------------------------------------------------------------------------------------------
// cities: their country, transit card and usual weather by month (averages, not a forecast)

export interface City {
    name: string;
    country: string;
    // other names matched in the destination
    also?: string[];
    transit?: string;
    // average daily high and low in °C, January to December
    high?: number[];
    low?: number[];
    // the wet months, January to December, as "1" (e.g. a monsoon or rainy season); "*" for showers all year
    wet?: string;
}

const CITIES: City[] = [
    { name: "Boston", country: "US", also: ["cambridge, ma"], transit: "a CharlieCard, or tap a contactless card or phone on the T", high: [2, 4, 8, 14, 20, 25, 28, 27, 23, 17, 11, 5], low: [-6, -5, -1, 5, 10, 15, 19, 18, 14, 8, 3, -3] },
    { name: "New York", country: "US", also: ["nyc", "manhattan", "brooklyn"], transit: "OMNY: tap a contactless card or phone at the subway and buses", high: [4, 6, 10, 17, 22, 27, 29, 29, 25, 18, 12, 6], low: [-3, -2, 2, 7, 12, 18, 21, 20, 16, 10, 5, 0] },
    { name: "Washington", country: "US", also: ["washington dc", "washington, d.c."], transit: "a SmarTrip card, also in your phone's wallet", high: [6, 8, 13, 19, 24, 29, 31, 30, 26, 20, 14, 8], low: [-2, -1, 3, 8, 14, 19, 22, 21, 17, 10, 5, 0] },
    { name: "Chicago", country: "US", transit: "a Ventra card or app, or tap a contactless card", high: [0, 2, 8, 15, 21, 27, 29, 28, 24, 17, 9, 2], low: [-8, -6, -1, 5, 10, 16, 19, 19, 14, 7, 1, -5] },
    { name: "San Francisco", country: "US", transit: "a Clipper card, also in your phone's wallet", high: [14, 16, 17, 18, 19, 21, 21, 22, 23, 21, 17, 14], low: [7, 8, 9, 10, 11, 12, 13, 14, 14, 12, 9, 7] },
    { name: "Los Angeles", country: "US", transit: "a TAP card or app", high: [20, 20, 21, 22, 23, 25, 28, 29, 28, 26, 23, 20], low: [9, 10, 11, 13, 15, 17, 18, 19, 18, 15, 11, 9] },
    { name: "Seattle", country: "US", transit: "an ORCA card, also in your phone's wallet", high: [8, 10, 12, 15, 19, 22, 26, 26, 22, 16, 11, 8], low: [2, 2, 4, 6, 9, 12, 14, 14, 12, 8, 4, 2], wet: "111000000111" },
    { name: "Miami", country: "US", high: [24, 25, 26, 28, 30, 31, 32, 32, 31, 29, 27, 25], low: [16, 17, 19, 21, 23, 25, 25, 25, 25, 23, 20, 17], wet: "000001111100" },
    { name: "Toronto", country: "CA", transit: "PRESTO, or tap a contactless card or phone", high: [-1, 0, 5, 12, 19, 24, 27, 26, 21, 14, 7, 2], low: [-7, -7, -3, 3, 9, 14, 17, 17, 13, 6, 1, -4] },
    { name: "Montreal", country: "CA", also: ["montréal"], transit: "an OPUS card, or tap a contactless card", high: [-5, -3, 3, 11, 19, 24, 26, 25, 20, 13, 5, -2], low: [-14, -12, -6, 1, 8, 13, 16, 15, 10, 4, -2, -10] },
    { name: "Vancouver", country: "CA", transit: "a Compass card, or tap a contactless card or phone", high: [7, 8, 10, 13, 17, 19, 22, 22, 19, 14, 9, 6], low: [1, 1, 3, 5, 9, 12, 13, 14, 11, 7, 3, 1], wet: "111000000111" },
    { name: "Mexico City", country: "MX", also: ["cdmx", "ciudad de mexico"], transit: "the integrated mobility card (Tarjeta de Movilidad Integrada)", high: [22, 24, 26, 27, 27, 25, 23, 24, 23, 23, 23, 22], low: [6, 7, 9, 11, 12, 13, 12, 12, 12, 10, 8, 6], wet: "000001111000" },
    { name: "London", country: "GB", transit: "tap a contactless card or phone (or an Oyster card); daily caps keep it cheap", high: [8, 9, 12, 15, 18, 21, 24, 23, 20, 16, 11, 8], low: [2, 2, 4, 6, 9, 12, 14, 14, 12, 9, 5, 3], wet: "*" },
    { name: "Edinburgh", country: "GB", transit: "tap a contactless card on buses and trams", high: [7, 7, 9, 12, 14, 17, 19, 19, 16, 13, 9, 7], low: [1, 1, 2, 4, 6, 9, 11, 11, 9, 6, 3, 1], wet: "*" },
    { name: "Dublin", country: "IE", transit: "a Leap card, or tap a contactless card on buses and Luas", high: [8, 9, 10, 12, 15, 18, 20, 19, 17, 14, 10, 8], low: [2, 2, 3, 4, 7, 10, 12, 12, 10, 7, 4, 3], wet: "*" },
    { name: "Paris", country: "FR", transit: "a Navigo Easy card or the Île-de-France Mobilités app", high: [7, 8, 12, 16, 20, 23, 25, 25, 21, 16, 10, 7], low: [3, 3, 5, 7, 11, 14, 16, 16, 13, 10, 6, 3] },
    { name: "Barcelona", country: "ES", transit: "a T-casual card (10 trips)", high: [14, 15, 17, 19, 22, 26, 29, 29, 26, 22, 17, 14], low: [5, 6, 8, 10, 14, 18, 21, 21, 18, 14, 9, 6] },
    { name: "Madrid", country: "ES", transit: "a Tarjeta Multi card, or tap a contactless card on the metro", high: [10, 12, 16, 18, 22, 28, 32, 31, 27, 20, 14, 10], low: [3, 3, 5, 8, 11, 16, 19, 19, 16, 11, 6, 3] },
    { name: "Lisbon", country: "PT", also: ["lisboa"], transit: "a Navegante card, topped up for single trips or a day", high: [15, 16, 19, 20, 22, 26, 28, 29, 27, 23, 18, 15], low: [8, 9, 11, 12, 14, 17, 18, 19, 18, 15, 11, 9] },
    { name: "Rome", country: "IT", also: ["roma"], transit: "tap a contactless card at metro gates and on buses", high: [12, 13, 16, 19, 23, 28, 31, 31, 27, 22, 17, 13], low: [3, 4, 6, 8, 12, 16, 18, 19, 16, 12, 7, 4] },
    { name: "Milan", country: "IT", also: ["milano"], transit: "tap a contactless card at metro gates", high: [6, 9, 14, 18, 23, 27, 30, 29, 24, 18, 11, 6], low: [-1, 0, 4, 8, 12, 16, 19, 18, 15, 10, 5, 0] },
    { name: "Florence", country: "IT", also: ["firenze"], high: [11, 13, 16, 20, 24, 29, 32, 32, 27, 21, 15, 11], low: [2, 3, 5, 8, 12, 15, 18, 18, 15, 11, 6, 3] },
    { name: "Venice", country: "IT", also: ["venezia"], transit: "a vaporetto pass for the water buses", high: [7, 9, 13, 17, 22, 26, 28, 28, 24, 18, 12, 8], low: [0, 1, 4, 8, 12, 16, 18, 18, 15, 10, 5, 1] },
    { name: "Amsterdam", country: "NL", transit: "tap a contactless card or phone (OVpay), or a GVB day ticket", high: [6, 7, 10, 14, 18, 20, 22, 22, 19, 15, 10, 7], low: [1, 1, 3, 5, 8, 11, 13, 13, 11, 8, 4, 2], wet: "*" },
    { name: "Berlin", country: "DE", transit: "a BVG day ticket, or the Deutschlandticket", high: [3, 5, 9, 15, 19, 22, 25, 24, 19, 14, 8, 4], low: [-2, -2, 1, 4, 8, 12, 14, 14, 10, 6, 2, -1] },
    { name: "Munich", country: "DE", also: ["munchen"], transit: "an MVV day ticket, or the Deutschlandticket", high: [2, 4, 9, 14, 19, 22, 24, 24, 19, 14, 7, 3], low: [-4, -3, 0, 4, 8, 12, 14, 13, 10, 5, 1, -3] },
    { name: "Vienna", country: "AT", also: ["wien"], transit: "a Wiener Linien day ticket or app", high: [3, 5, 10, 16, 21, 24, 26, 26, 21, 15, 8, 4], low: [-2, -1, 2, 6, 11, 14, 16, 16, 12, 7, 3, -1] },
    { name: "Prague", country: "CZ", also: ["praha"], transit: "the PID Lítačka app, or a 24-hour ticket", high: [1, 3, 8, 14, 19, 22, 24, 24, 19, 13, 6, 2], low: [-4, -3, 0, 4, 9, 12, 14, 14, 10, 5, 1, -2] },
    { name: "Budapest", country: "HU", transit: "the BudapestGO app, or tap a contactless card", high: [2, 5, 11, 17, 22, 26, 28, 28, 23, 16, 8, 3], low: [-3, -2, 2, 7, 11, 15, 17, 16, 12, 7, 3, -2] },
    { name: "Copenhagen", country: "DK", also: ["kobenhavn"], transit: "the DOT Tickets app, or a Rejsekort", high: [2, 2, 5, 11, 16, 19, 22, 21, 17, 12, 7, 4], low: [-1, -2, 0, 3, 8, 11, 14, 13, 10, 7, 3, 1] },
    { name: "Stockholm", country: "SE", transit: "the SL app, or tap a contactless card", high: [-1, -1, 3, 10, 16, 20, 23, 21, 16, 10, 4, 1], low: [-5, -6, -3, 1, 6, 11, 14, 13, 9, 5, 0, -3] },
    { name: "Athens", country: "GR", also: ["athina"], transit: "an ATH.ENA card, or tap a contactless card", high: [13, 14, 17, 20, 25, 30, 33, 33, 29, 24, 19, 15], low: [7, 7, 9, 12, 16, 20, 23, 23, 20, 16, 12, 9] },
    { name: "Istanbul", country: "TR", transit: "an Istanbulkart, from machines at stations", high: [9, 9, 11, 16, 21, 26, 28, 28, 25, 20, 15, 11], low: [4, 3, 5, 8, 13, 17, 20, 20, 17, 13, 9, 6] },
    { name: "Tokyo", country: "JP", high: [10, 10, 14, 19, 23, 26, 30, 31, 27, 22, 17, 12], low: [1, 2, 5, 10, 15, 19, 23, 24, 21, 15, 9, 4], wet: "000001001000" },
    { name: "Kyoto", country: "JP", transit: "ICOCA (Suica and PASMO work too)", high: [9, 10, 14, 20, 25, 28, 32, 34, 29, 23, 17, 12], low: [1, 1, 4, 9, 14, 19, 23, 24, 20, 13, 7, 3], wet: "000001100000" },
    { name: "Osaka", country: "JP", transit: "ICOCA (Suica and PASMO work too)", high: [9, 10, 14, 20, 25, 28, 32, 33, 29, 23, 17, 12], low: [3, 3, 6, 11, 16, 20, 24, 25, 22, 16, 10, 5], wet: "000001100000" },
    { name: "Seoul", country: "KR", high: [2, 5, 11, 18, 24, 28, 29, 30, 26, 20, 12, 4], low: [-6, -4, 1, 7, 13, 18, 22, 22, 17, 10, 3, -4], wet: "000000110000" },
    { name: "Beijing", country: "CN", high: [2, 5, 13, 21, 27, 31, 31, 30, 26, 19, 10, 3], low: [-9, -6, 0, 8, 14, 19, 22, 21, 15, 7, -1, -7], wet: "000000110000" },
    { name: "Shanghai", country: "CN", high: [8, 10, 14, 20, 25, 28, 32, 32, 28, 23, 17, 11], low: [1, 3, 6, 11, 17, 21, 25, 25, 21, 15, 9, 3], wet: "000001110000" },
    { name: "Hong Kong", country: "HK", transit: "an Octopus card, also in your phone's wallet", high: [19, 20, 22, 26, 29, 31, 32, 32, 31, 28, 25, 21], low: [15, 15, 18, 21, 24, 26, 27, 27, 26, 24, 20, 16], wet: "000011111000" },
    { name: "Taipei", country: "TW", transit: "an EasyCard, from any metro station or convenience store", high: [19, 20, 22, 26, 29, 32, 34, 34, 31, 28, 25, 21], low: [13, 14, 15, 19, 22, 25, 26, 26, 25, 22, 19, 15], wet: "000011111000" },
    { name: "Singapore", country: "SG", high: [30, 31, 32, 32, 32, 31, 31, 31, 31, 31, 31, 30], low: [24, 24, 25, 25, 26, 26, 25, 25, 25, 25, 24, 24], wet: "100000000011" },
    { name: "Bangkok", country: "TH", also: ["krung thep"], transit: "a Rabbit card for the BTS Skytrain; tap a contactless card on the MRT", high: [32, 33, 34, 35, 34, 33, 33, 33, 32, 32, 32, 31], low: [22, 24, 26, 27, 26, 26, 25, 25, 25, 25, 24, 22], wet: "000011111100" },
    { name: "Hanoi", country: "VN", high: [20, 21, 23, 28, 32, 33, 33, 32, 31, 29, 26, 22], low: [14, 16, 18, 22, 25, 26, 27, 26, 25, 23, 19, 16], wet: "000011111000" },
    { name: "Ho Chi Minh City", country: "VN", also: ["saigon"], high: [32, 33, 34, 35, 34, 33, 32, 32, 32, 31, 31, 31], low: [21, 22, 24, 25, 25, 25, 24, 24, 24, 24, 23, 22], wet: "000011111110" },
    { name: "Kuala Lumpur", country: "MY", transit: "a Touch 'n Go card, or tap a contactless card", high: [32, 33, 33, 33, 33, 33, 32, 32, 32, 32, 32, 32], low: [23, 23, 24, 24, 24, 24, 24, 24, 24, 24, 24, 23], wet: "001100000111" },
    { name: "Delhi", country: "IN", also: ["new delhi"], transit: "a Delhi Metro smart card, or the QR tickets in the DMRC app", high: [21, 24, 30, 36, 40, 39, 35, 34, 34, 33, 28, 23], low: [8, 10, 15, 21, 26, 28, 28, 27, 25, 19, 13, 8], wet: "000000111000" },
    { name: "Mumbai", country: "IN", high: [31, 32, 33, 33, 34, 32, 30, 30, 31, 33, 34, 32], low: [17, 18, 22, 24, 27, 27, 26, 25, 25, 24, 21, 19], wet: "000001111000" },
    { name: "Dubai", country: "AE", high: [24, 25, 29, 33, 38, 40, 41, 41, 39, 35, 30, 26], low: [14, 15, 18, 21, 25, 28, 30, 30, 27, 23, 19, 16] },
    { name: "Sydney", country: "AU", transit: "tap a contactless card or phone, or an Opal card", high: [26, 26, 25, 23, 20, 18, 17, 18, 20, 22, 24, 25], low: [19, 19, 18, 15, 12, 9, 8, 9, 11, 14, 16, 18] },
    { name: "Melbourne", country: "AU", transit: "a myki card, also on Android phones", high: [26, 26, 24, 20, 17, 14, 14, 15, 17, 20, 22, 24], low: [14, 15, 13, 11, 9, 7, 6, 7, 8, 9, 11, 13] },
    { name: "Auckland", country: "NZ", transit: "an AT HOP card, or tap a contactless card", high: [24, 24, 23, 21, 18, 16, 15, 15, 17, 18, 20, 22], low: [16, 16, 15, 13, 11, 9, 8, 8, 9, 11, 12, 14], wet: "000001110000" },
    { name: "Rio de Janeiro", country: "BR", also: ["rio"], high: [30, 31, 30, 28, 27, 26, 26, 26, 26, 27, 28, 29], low: [23, 24, 23, 22, 20, 19, 18, 19, 19, 20, 21, 22], wet: "110000000001" },
    { name: "Buenos Aires", country: "AR", high: [30, 29, 27, 23, 19, 16, 15, 17, 19, 22, 25, 28], low: [20, 19, 18, 14, 11, 8, 7, 9, 10, 13, 16, 18] },
    { name: "Cusco", country: "PE", also: ["cuzco"], high: [19, 19, 19, 20, 20, 20, 19, 20, 20, 21, 21, 20], low: [7, 7, 7, 5, 3, 1, 0, 2, 4, 6, 6, 7], wet: "111000000011" },
    { name: "Lima", country: "PE", high: [26, 27, 26, 24, 21, 19, 18, 17, 18, 19, 21, 24], low: [19, 20, 19, 17, 16, 15, 14, 14, 14, 15, 16, 18] },
    { name: "Cape Town", country: "ZA", high: [26, 27, 25, 23, 20, 18, 18, 18, 19, 21, 24, 25], low: [16, 16, 15, 13, 10, 8, 8, 8, 9, 11, 13, 15], wet: "000011110000" },
    { name: "Cairo", country: "EG", high: [19, 21, 24, 28, 32, 34, 35, 35, 33, 30, 25, 21], low: [9, 10, 12, 15, 18, 21, 23, 23, 21, 18, 14, 11] },
    { name: "Marrakesh", country: "MA", also: ["marrakech"], high: [18, 20, 23, 25, 29, 33, 37, 37, 32, 28, 22, 19], low: [6, 8, 10, 12, 15, 18, 21, 21, 19, 15, 11, 7] },
];

// the city and country a trip goes to: a known city named in the destination (the earliest named, for "Kyoto and
// Osaka"), else a country named in it, else the country of the plan's time zone (from the base's position)
export interface Where {
    city: City | null;
    country: Country | null;
}

const named = (text: string, name: string) => {
    const i = ` ${text} `.search(new RegExp(`[^a-z]${fold(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^a-z]`));
    return i < 0 ? -1 : i;
};

export function whereIs(destination: string, timezone: string): Where {
    const text = fold(destination);
    let best: { city: City; at: number } | null = null;
    for (const city of CITIES)
        for (const name of [city.name, ...(city.also ?? [])]) {
            const at = named(text, name);
            if (at >= 0 && (!best || at < best.at)) best = { city, at };
        }
    if (best) return { city: best.city, country: COUNTRY.get(best.city.country) ?? null };
    for (const country of COUNTRIES) if (country.names.some((n) => named(text, n) >= 0)) return { city: null, country };
    const zone = timezone.trim();
    if (zone) for (const country of COUNTRIES) if (country.zones.some((z) => (z.endsWith("/") ? zone.startsWith(z) : zone === z))) return { city: null, country };
    return { city: null, country: null };
}

// ---------------------------------------------------------------------------------------------------------------
// the season and the packing list

export type Feel = "freezing" | "cold" | "cool" | "mild" | "warm" | "hot";

export interface Weather {
    feel: Feel;
    // usual high and low for the month in °C, when the city is in the table
    high?: number;
    low?: number;
    wet: boolean;
    month: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function feelOf(high: number, low: number): Feel {
    if (high <= 3 || low <= -5) return "freezing";
    if (high <= 10) return "cold";
    if (high <= 17) return "cool";
    if (high <= 24) return "mild";
    if (high <= 30) return "warm";
    return "hot";
}

// the usual weather in the trip's first month: from the city's averages, else roughly from the latitude (the
// tropics are warm all year; elsewhere the season by hemisphere, colder further from the equator)
export function weatherFor(city: City | null, lat: number | null, startDate: string): Weather | null {
    if (!startDate) return null;
    const m = Number(startDate.slice(5, 7)) - 1;
    if (!(m >= 0 && m < 12)) return null;
    const month = MONTHS[m];
    if (city?.high && city.low) {
        const high = city.high[m];
        const low = city.low[m];
        return { feel: feelOf(high, low), high, low, wet: city.wet === "*" || city.wet?.[m] === "1", month };
    }
    if (lat == null || !Number.isFinite(lat)) return null;
    const a = Math.abs(lat);
    if (a < 23.5) return { feel: "hot", wet: false, month };
    // months from midwinter: 0 in January (north) or July (south), 6 at midsummer
    const since = (m - (lat >= 0 ? 0 : 6) + 12) % 12;
    const fromWinter = Math.min(since, 12 - since);
    const scale: Feel[] = a >= 50 ? ["freezing", "cold", "cold", "cool", "mild", "mild", "mild"] : a >= 40 ? ["cold", "cold", "cool", "mild", "warm", "warm", "warm"] : ["cool", "cool", "mild", "warm", "hot", "hot", "hot"];
    return { feel: scale[fromWinter], wet: false, month };
}

const fahrenheit = (c: number) => Math.round((c * 9) / 5 + 32);
export const degrees = (c: number) => `${c}°C (${fahrenheit(c)}°F)`;

export interface PackLine {
    id: string;
    text: string;
}

export interface PackingInput {
    weather: Weather | null;
    country: Country | null;
    // days on the trip
    days: number;
    sights: PlanSight[];
    interests: string;
    kids: number;
    getAround: string;
}

const FEEL_PACK: Record<Feel, PackLine[]> = {
    freezing: [
        { id: "coat", text: "A warm winter coat" },
        { id: "hat-gloves", text: "A hat, gloves and a scarf" },
        { id: "layers", text: "Warm layers (thermal or wool) for under your clothes" },
        { id: "boots", text: "Warm waterproof boots with grip, for snow and ice" },
    ],
    cold: [
        { id: "coat", text: "A warm coat" },
        { id: "hat-gloves", text: "A hat and gloves" },
        { id: "layers", text: "Sweaters to layer" },
    ],
    cool: [
        { id: "jacket", text: "A warm jacket" },
        { id: "layers", text: "Sweaters or fleece to layer" },
    ],
    mild: [
        { id: "jacket", text: "A light jacket or sweater for the evenings" },
    ],
    warm: [
        { id: "light-clothes", text: "Light clothes" },
        { id: "sun", text: "Sunscreen, sunglasses and a hat" },
        { id: "evening-layer", text: "A light layer for evenings and air-conditioning" },
    ],
    hot: [
        { id: "light-clothes", text: "Light, breathable clothes" },
        { id: "sun", text: "Sunscreen, sunglasses and a hat" },
        { id: "water", text: "A refillable water bottle" },
        { id: "evening-layer", text: "A light layer for cold air-conditioning" },
    ],
};

// places where shoes come off and shoulders and knees are covered
const TEMPLE_COUNTRIES = new Set(["TH", "JP", "IN", "VN", "ID", "MY", "KR", "CN", "TW"]);

// what to pack, shaped by the season, the trip's length and what is in the plan. each line has a stable id so a
// tick survives a rebuild of the plan
export function packingList(p: PackingInput): PackLine[] {
    const out: PackLine[] = [
        { id: "passport", text: "Passport (and a photo of it on your phone)" },
        { id: "money", text: p.country ? `Bank cards and a little local cash: ${p.country.currency.split(";")[0]}` : "Bank cards and a little local cash" },
        { id: "charger", text: "Phone, charger and a power bank" },
    ];
    if (p.country) out.push({ id: "adapter", text: `A plug adapter if your plugs differ (sockets there: ${p.country.plugs})` });
    out.push({ id: "medicine", text: "Medicines you take, in their packaging" });
    const days = Math.max(1, p.days);
    out.push(
        days > 7
            ? { id: "clothes", text: `Clothes for about a week, and a plan to do laundry (the trip is ${days} days)` }
            : { id: "clothes", text: `Clothes for ${days} ${days === 1 ? "day" : "days"}` },
    );
    if (p.weather) out.push(...FEEL_PACK[p.weather.feel]);
    if (p.weather?.wet) out.push({ id: "rain", text: "An umbrella or a rain jacket" });
    out.push({ id: "shoes", text: "Comfortable walking shoes you have already worn in" });
    out.push({ id: "daypack", text: "A small daypack for water and layers" });

    const interests = fold(p.interests);
    const kinds = p.sights.map((s) => s.kind);
    const names = p.sights.map((s) => fold(s.name));
    const worship = kinds.includes("amenity=place_of_worship") || /temple|church|mosque|shrine|cathedral/.test(interests) || names.some((n) => /\b(wat|temple|shrine|jingu|ji|mosque|cathedral|basilica)\b/.test(n));
    if (worship) {
        const temples = p.country && TEMPLE_COUNTRIES.has(p.country.code);
        out.push({ id: "cover-up", text: temples ? "Clothes covering shoulders and knees for temples" : "Clothes covering shoulders and knees for churches and other holy places" });
        if (temples) out.push({ id: "slip-on", text: "Shoes that slip off easily, and socks (shoes come off inside many temples)" });
    }
    if (/hik|trail|trek|mountain/.test(interests) || kinds.some((k) => /^natural=(peak|volcano)$/.test(k))) out.push({ id: "hiking", text: "Hiking shoes" });
    if (/beach|swim|snorkel|surf/.test(interests) || kinds.some((k) => /^(natural=beach|leisure=(water_park|beach_resort))$/.test(k)))
        out.push({ id: "swim", text: "A swimsuit and a quick-dry towel" });
    if (/fine dining|nightlife|theat|opera|concert|ballet/.test(interests) || kinds.some((k) => /^amenity=(theatre|concert_hall)$/.test(k)))
        out.push({ id: "smart", text: "One smarter outfit for an evening out" });
    if (/shop|market/.test(interests) || kinds.some((k) => /^(shop=|amenity=marketplace)/.test(k))) out.push({ id: "bag-space", text: "Room in your bag (or a foldable bag) for what you buy" });
    if (p.kids > 0) out.push({ id: "kids", text: "Snacks, a change of clothes and something to do on rides, for the kids" });
    if (p.getAround === "car") out.push({ id: "license", text: "Your driving license (and an International Driving Permit if it is needed)" });
    return out;
}

// the practical facts for the Prepare tab, one line each
export function practicalLines(w: Where): string[] {
    const c = w.country;
    if (!c) return [];
    const transit = w.city?.transit ?? c.transit;
    return [
        `Money: ${c.currency}${c.paying ? `; ${c.paying}` : ""}`,
        `Plugs: ${c.plugs}`,
        `Tipping: ${c.tipping}`,
        `Emergency: ${c.emergency}`,
        ...(transit ? [`Getting around: ${transit}`] : []),
    ];
}

export const countryByCode = (code: string) => COUNTRY.get(code) ?? null;
