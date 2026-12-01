import { addDays } from "./time";

// how a trip is named and dated on the page. trips saved before december 2026 were titled "Boston, 2027-01-15":
// the date is dropped from those, since the dates are shown beside the name, in a form people read

const OLD_DEFAULT = /,\s*\d{4}-\d{2}-\d{2}$/;

export function tripName(title: string): string {
    return title.replace(OLD_DEFAULT, "").trim() || title;
}

const day = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

// "Fri, Jan 15 → Wed, Jan 20", or "" before the trip has a first day
export function tripDates(startDate: string, nights: number): string {
    if (!startDate) return "";
    return nights > 0 ? `${day(startDate)} → ${day(addDays(startDate, nights))}` : day(startDate);
}
