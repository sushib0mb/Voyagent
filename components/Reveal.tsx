"use client";

import { useEffect, useRef, type ReactNode } from "react";

// lets the landing's sections rise into place the first time they scroll into view. one observer for the whole page
// section: every element inside it marked data-reveal gets .is-in once seen. CSS: .reveal-scope in globals.css
// (shown at once with reduced motion or without script)

export default function Reveal({ children, className }: { children: ReactNode; className?: string }) {
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const root = box.current;
        if (!root) return;
        root.classList.add("is-armed");
        const watch = new IntersectionObserver(
            (entries) => {
                for (const e of entries) {
                    if (!e.isIntersecting) continue;
                    e.target.classList.add("is-in");
                    watch.unobserve(e.target);
                }
            },
            { rootMargin: "0px 0px -8% 0px", threshold: 0.15 },
        );
        root.querySelectorAll("[data-reveal]").forEach((el) => watch.observe(el));
        return () => watch.disconnect();
    }, []);
    return (
        <div ref={box} className={`reveal-scope${className ? ` ${className}` : ""}`}>
            {children}
        </div>
    );
}
