// pure helpers, safe to import from client components

export function hhmmToMin(s: string) {
    const [h, m] = s.split(":").map(Number);
    return h * 60 + (m || 0);
}

export function minToHhmm(min: number) {
    // round first, rounding only the minutes part gave times like 10:60
    const total = Math.round(min);
    const day = Math.floor(total / 1440);
    const r = ((total % 1440) + 1440) % 1440;
    const s = `${String(Math.floor(r / 60)).padStart(2, "0")}:${String(r % 60).padStart(2, "0")}`;
    return day > 0 ? `${s}+${day}d` : s;
}

// a travel time with its unit: 45 min under an hour, then hours and minutes: 1h 15m, 2h
export function travelTime(min: number) {
    const m = Math.round(min);
    if (m < 60) return `${m} min`;
    return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

export function addDays(date: string, n: number) {
    const [y, m, d] = date.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// agencies publish timetables only a few weeks ahead, and how far varies (the mbta's has ended 25 and 12 days
// out), so later dates borrow the same weekday from the latest week inside this many days. the checker tries
// earlier weeks when a borrowed date turns out to have no data
export const TIMETABLE_HORIZON_DAYS = 14;

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

export function timetableDate(date: string, today: string, horizon = TIMETABLE_HORIZON_DAYS) {
    const ahead = daysBetween(today, date);
    if (ahead <= horizon) return date;
    return addDays(date, -7 * Math.ceil((ahead - horizon) / 7));
}
