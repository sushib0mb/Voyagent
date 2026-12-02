"use client";

import { useState } from "react";
import { CATEGORIES, type Category } from "@/lib/money";

// spending by category as a donut, with a legend that carries every value (so no slice is told apart by color
// alone) and a readout in the middle for the slice under the pointer. colors follow the category, in a fixed order,
// never its size. the table beside it has the exact figures

const COLORS: Record<Category, string> = { flights: "var(--cat-7)", lodging: "var(--cat-3)", transport: "var(--cat-1)", activity: "var(--cat-2)", food: "var(--cat-6)", shopping: "var(--cat-4)", other: "var(--cat-5)" };

// the middle of the ring fits about this many characters
const short = (label: string) => (label.length > 14 ? `${label.slice(0, 13)}…` : label);

const R = 70;
const STROKE = 26;
const C = 2 * Math.PI * R;
// the surface gap between slices, in px along the ring
const GAP = 2;

export default function CategoryPie({ values, currency, labels, title }: { values: Record<Category, number>; currency: string; labels: Record<Category, string>; title: string }) {
    const [hover, setHover] = useState<Category | null>(null);
    const parts = CATEGORIES.filter((c) => values[c] > 0).map((c) => ({ c, v: values[c] }));
    const total = parts.reduce((a, p) => a + p.v, 0);
    if (!total) return null;
    const fmt = (n: number) => `${Math.round(n).toLocaleString()} ${currency}`;
    const pct = (n: number) => `${Math.round((n / total) * 100)}%`;

    // each slice starts where the ones before it end
    const slices = parts.map((p, i) => ({ ...p, len: (p.v / total) * C, start: (parts.slice(0, i).reduce((a, q) => a + q.v, 0) / total) * C }));
    const shown = hover ? parts.find((p) => p.c === hover) : null;

    return (
        <figure className="category-pie">
            <svg viewBox="0 0 180 180" role="img" aria-label={`${title}: ${parts.map((p) => `${labels[p.c]} ${fmt(p.v)}`).join(", ")}`}>
                <circle cx="90" cy="90" r={R} fill="none" stroke="var(--band)" strokeWidth={STROKE} />
                {slices.map((s) => (
                    <circle
                        key={s.c}
                        className={`pie-slice${hover && hover !== s.c ? " is-dim" : ""}`}
                        cx="90"
                        cy="90"
                        r={R}
                        fill="none"
                        stroke={COLORS[s.c]}
                        strokeWidth={STROKE}
                        // one slice needs no gap; otherwise each leaves a sliver of surface before the next
                        strokeDasharray={`${Math.max(0.5, s.len - (slices.length > 1 ? GAP : 0))} ${C}`}
                        strokeDashoffset={-s.start}
                        transform="rotate(-90 90 90)"
                        onPointerEnter={() => setHover(s.c)}
                        onPointerLeave={() => setHover(null)}
                    >
                        <title>{`${labels[s.c]}: ${fmt(s.v)} (${pct(s.v)})`}</title>
                    </circle>
                ))}
                <text x="90" y="86" textAnchor="middle" className="pie-figure">
                    {fmt(shown ? shown.v : total)}
                </text>
                <text x="90" y="106" textAnchor="middle" className="pie-caption">
                    {shown ? `${short(labels[shown.c])}, ${pct(shown.v)}` : "in all"}
                </text>
            </svg>
            <figcaption>
                <span className="pie-title">{title}</span>
                <ul className="pie-legend">
                    {parts.map((p) => (
                        <li key={p.c} className={hover === p.c ? "is-on" : undefined} onPointerEnter={() => setHover(p.c)} onPointerLeave={() => setHover(null)}>
                            <span className="pie-swatch" style={{ background: COLORS[p.c] }} aria-hidden />
                            <span>{labels[p.c]}</span>
                            <span className="pie-value">
                                {fmt(p.v)} <span className="muted">{pct(p.v)}</span>
                            </span>
                        </li>
                    ))}
                </ul>
            </figcaption>
        </figure>
    );
}
