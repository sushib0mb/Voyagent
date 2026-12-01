import Link from "next/link";

// what a trip's tabs show for a trip that does not exist or is not shared with the user (the server answers 404
// for both). the shared head above steps aside on the same 404 (TripPageHead)
export const MISSING = "missing";

export const isMissing = (e: unknown) => (e as { status?: number } | null)?.status === 404;

export default function TripMissing() {
    return (
        <div className="trip-missing">
            <h1>Trip not found</h1>
            <p className="muted">This trip does not exist, or it was not shared with you.</p>
            <p>
                <Link href="/trips" className="btn-primary">
                    My trips
                </Link>
            </p>
        </div>
    );
}
