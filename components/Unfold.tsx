"use client";

import { useEffect, useState, type ReactNode } from "react";

// panels that animate out as well as in. CSS: .unfold and .is-leaving in app/globals.css (off with reduced motion)

export const LEAVE_MS = 240;

// whether something that opens and closes should still be in the page: it stays for the length of its closing
// animation after `open` turns false, with `leaving` set meanwhile
export function useLeaving(open: boolean): { mounted: boolean; leaving: boolean } {
    const [was, setWas] = useState(open);
    const [leaving, setLeaving] = useState(false);
    // a change of `open` seen while rendering: leaving starts here, so nothing disappears for a frame
    if (open !== was) {
        setWas(open);
        setLeaving(!open);
    }
    useEffect(() => {
        if (!leaving) return;
        const t = setTimeout(() => setLeaving(false), LEAVE_MS);
        return () => clearTimeout(t);
    }, [leaving]);
    return { mounted: open || leaving, leaving: !open && leaving };
}

// a panel that unfolds to its height when it opens and folds away when it closes, so what is below slides instead
// of jumping. the children are always passed; `open` decides
export default function Unfold({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
    const { mounted, leaving } = useLeaving(open);
    if (!mounted) return null;
    return (
        <div className={`unfold${leaving ? " is-closing" : ""}${className ? ` ${className}` : ""}`} aria-hidden={leaving || undefined}>
            <div>{children}</div>
        </div>
    );
}
