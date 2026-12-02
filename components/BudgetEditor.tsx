"use client";

import { useState } from "react";

// the trip's budget as a number with a "change" link: typing a new one saves it at once, with no new plan. the
// caller does the saving (lib/money.ts withBudget, then the trip's usual save)
export default function BudgetEditor({ value, currency, onSave, disabled }: { value: number; currency: string; onSave: (budget: number) => void | Promise<void>; disabled?: boolean }) {
    const [draft, setDraft] = useState<string | null>(null);
    if (draft === null)
        return (
            <span className="budget-edit">
                {value.toLocaleString()} {currency}
                <button type="button" className="link" disabled={disabled} onClick={() => setDraft(String(value))} aria-label="change the budget">
                    change
                </button>
            </span>
        );
    const n = Number(draft);
    const ok = draft.trim() !== "" && Number.isFinite(n) && n >= 0;
    return (
        <form
            className="budget-edit"
            onSubmit={(e) => {
                e.preventDefault();
                if (!ok) return;
                setDraft(null);
                if (n !== value) void onSave(Math.round(n));
            }}
        >
            <input className="input input--short" type="number" min={0} step={10} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="budget" autoFocus />
            <span>{currency}</span>
            <button type="submit" className="btn-primary btn-small" disabled={!ok}>
                Save
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={() => setDraft(null)}>
                Cancel
            </button>
        </form>
    );
}
