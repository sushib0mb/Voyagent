"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { addExpense, deleteExpense, deleteReceipt, listExpenses, shrinkPhoto, updateExpense, uploadReceipt, type ExpenseFields } from "@/components/moneyClient";
import { checkPlan, failureText, revisePlan, statusText, type Plan } from "@/components/planClient";
import { useSavedTrips } from "@/components/useSavedTrips";
import { CATEGORIES, fitBudget, leaveOut, recap, spending, type Category, type Expense, type Spending } from "@/lib/money";

// a trip's money: what was spent (with receipt photos), how it compares with the plan, a free re-plan of the
// rest of the trip when it is heading over budget, and a recap once the trip is over. nothing here calls Claude

const LABELS: Record<Category, string> = { food: "Food", transport: "Transport", activity: "Sights", lodging: "Lodging", shopping: "Shopping", other: "Other" };

const blank = (currency: string): ExpenseFields => ({ amount: 0, currency, category: "food", note: null, day: null, placeId: null });

function fmt(n: number, currency: string, cents = false) {
    const digits = cents ? 2 : 0;
    return `${n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currency}`;
}

const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

export default function Expenses({ id }: { id: string }) {
    const saved = useSavedTrips();
    const { open } = saved;
    const [plan, setPlan] = useState<Plan | null>(null);
    const [expenses, setExpenses] = useState<Expense[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);
    // what is running, shown beside the form; empty when nothing is
    const [busy, setBusy] = useState("");
    // the form: a new expense, or the one being edited
    const [form, setForm] = useState<ExpenseFields | null>(null);
    const [editing, setEditing] = useState<string | null>(null);
    const [photo, setPhoto] = useState<File | null>(null);
    // the places ticked to leave out; null until the traveler changes the suggestion
    const [picked, setPicked] = useState<Set<string> | null>(null);

    useEffect(() => {
        if (!saved.available) return;
        let live = true;
        Promise.all([open(id), listExpenses(id)])
            .then(([trip, list]) => {
                if (!live) return;
                setPlan({ intake: trip.intake, draft: trip.draft, evaluation: trip.evaluation, registry: trip.registry });
                setExpenses(list);
            })
            .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
        return () => {
            live = false;
        };
    }, [id, open, saved.available]);

    const money = useMemo(() => (plan && expenses ? spending(plan.intake, plan.evaluation, expenses) : null), [plan, expenses]);
    const fit = useMemo(() => (plan && money ? fitBudget(plan.draft, plan.evaluation, plan.registry, money) : null), [plan, money]);

    if (!saved.available) return <p>Expenses need Supabase, which is not configured on this server.</p>;
    if (error && !plan)
        return (
            <p className="alert">
                Could not open this trip&apos;s expenses: {error}. <Link href="/trips">Back to my trips</Link>
            </p>
        );
    if (!plan || !expenses || !money) return <p className="muted">Loading expenses...</p>;

    const currency = money.currency;
    const f = form ?? blank(currency);
    const set = <K extends keyof ExpenseFields>(k: K, v: ExpenseFields[K]) => setForm({ ...f, [k]: v });
    const chosen = picked ?? new Set(fit?.suggested ?? []);
    const chosenSaves = fit ? fit.options.filter((o) => chosen.has(o.placeId)).reduce((a, o) => a + o.cost, 0) : 0;
    const toggle = (placeId: string) => {
        const next = new Set(chosen);
        if (!next.delete(placeId)) next.add(placeId);
        setPicked(next);
    };
    const stopsOn = f.day ? (plan.evaluation.days.find((d) => d.date === f.day)?.stops ?? []) : [];

    async function run(what: () => Promise<void>, doing = "saving...") {
        setBusy(doing);
        setError(null);
        try {
            await what();
        } catch (e) {
            setError(failureText(e));
        } finally {
            setBusy("");
        }
    }

    const replace = (e: Expense) => setExpenses((list) => (list ?? []).map((x) => (x.id === e.id ? e : x)));

    function submit(ev: FormEvent) {
        ev.preventDefault();
        void run(async () => {
            let saved = editing ? await updateExpense(id, editing, f) : await addExpense(id, f);
            setExpenses((list) => (editing ? (list ?? []).map((x) => (x.id === saved.id ? saved : x)) : [...(list ?? []), saved]));
            if (photo) {
                saved = await uploadReceipt(id, saved.id, await shrinkPhoto(photo));
                replace(saved);
            }
            setForm(null);
            setEditing(null);
            setPhoto(null);
            setNote(null);
        });
    }

    function edit(e: Expense) {
        setEditing(e.id);
        setForm({ amount: e.amount, currency: e.currency, category: e.category, note: e.note, day: e.day, placeId: e.placeId });
        setPhoto(null);
    }

    // leaves out the ticked places and builds the rest of the trip again, then saves it over the trip
    function replan() {
        if (!fit || !plan || !chosen.size) return;
        const names = fit.options.filter((o) => chosen.has(o.placeId)).map((o) => o.name);
        void run(async () => {
            const without = leaveOut(plan.draft, plan.evaluation, fit.from, [...chosen]);
            const next = "state" in without ? await revisePlan(plan, without.state) : { ...(await checkPlan(plan.intake, without.draft, plan.registry)), adjustments: [] };
            const { adjustments, ...built } = next;
            const result = await saved.save(built);
            if (!result) throw new Error(`the new plan was not saved: ${statusText(saved.status)}`);
            setPlan(built);
            setPicked(null);
            const after = spending(built.intake, built.evaluation, expenses ?? []);
            setNote(
                `Left out ${names.join(", ")}. The trip is now projected at ${fmt(after.projected, currency)}` +
                    (after.over > 0 ? `, still ${fmt(after.over, currency)} over.` : ", within the budget.") +
                    (adjustments.length ? ` ${adjustments.join(" ")}` : ""),
            );
        }, "re-planning the rest of the trip with real transit times, which can take a minute or two...");
    }

    const placeName = (pid: string | null) => (pid ? (plan.registry[pid]?.name ?? pid) : null);

    return (
        <div className="expenses">
            {money.phase === "after" ? <Recap money={money} expenses={expenses} /> : <Summary money={money} />}

            {fit && (
                <section className="expenses-fit" aria-label="stay within the budget">
                    <h2>Stay within the budget</h2>
                    <p>
                        At this rate the trip ends <b>{fmt(money.over, currency)} over</b>.{" "}
                        {fit.options.length === 0
                            ? "No paid sights are left in the plan to leave out."
                            : fit.suggested.length
                              ? `Tick what to leave out from ${dayLabel(fit.from)} on; the optional sights that cover it are ticked already.`
                              : `Every paid sight from ${dayLabel(fit.from)} on is a must-see; tick any you can do without.`}
                    </p>
                    {fit.options.length > 0 && (
                        <ul className="expenses-options">
                            {fit.options.map((o) => (
                                <li key={o.placeId}>
                                    <label>
                                        <input type="checkbox" checked={chosen.has(o.placeId)} onChange={() => toggle(o.placeId)} disabled={!!busy} /> {o.name}{" "}
                                        <span className="muted">
                                            {dayLabel(o.date)}, {fmt(o.cost, currency)}
                                            {o.must ? ", a must-see" : ""}
                                        </span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                    )}
                    {fit.options.length > 0 && (
                        <p>
                            Saves <b>{fmt(chosenSaves, currency)}</b>
                            {chosenSaves >= money.over ? ", enough to end within the budget." : `; still ${fmt(money.over - chosenSaves, currency)} over.`}
                        </p>
                    )}
                    {fit.meals.count > 0 && chosenSaves < money.over && (
                        <p className="muted">
                            The {fit.meals.count} meals ahead are planned at {fmt(fit.meals.cost, currency)} in all (estimates). Eating for {fmt(Math.ceil((money.over - chosenSaves) / fit.meals.count), currency)} less per meal would close the gap.
                        </p>
                    )}
                    {fit.options.length > 0 && (
                        <>
                            <p className="muted">The days are arranged again with real transit times. Free: no AI is used. Days already past stay as they are.</p>
                            <button type="button" className="btn-primary" disabled={!!busy || chosen.size === 0} onClick={replan}>
                                Re-plan the rest of the trip
                            </button>
                            {busy && <p className="muted">{busy}</p>}
                            {error && <p className="alert">{error}</p>}
                        </>
                    )}
                </section>
            )}
            {note && (
                <p role="status" className="expenses-note">
                    {note}
                </p>
            )}

            <section aria-label="expenses">
                <h2>Expenses</h2>
                <form className="expenses-form" onSubmit={submit}>
                    <label className="field">
                        <span className="field-label">Amount</span>
                        <span className="money">
                            <input className="input input--short" type="number" min={0} step="0.01" required value={f.amount || ""} onChange={(e) => set("amount", Number(e.target.value))} aria-label="amount" />
                            <input className="input input--code" value={f.currency} maxLength={3} onChange={(e) => set("currency", e.target.value.toUpperCase())} aria-label="currency" />
                        </span>
                    </label>
                    <label className="field">
                        <span className="field-label">What for</span>
                        <select className="input" value={f.category} onChange={(e) => set("category", e.target.value as Category)}>
                            {CATEGORIES.map((c) => (
                                <option key={c} value={c}>
                                    {LABELS[c]}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="field">
                        <span className="field-label">Day</span>
                        <select className="input" value={f.day ?? ""} onChange={(e) => setForm({ ...f, day: e.target.value || null, placeId: null })}>
                            <option value="">No day</option>
                            {plan.evaluation.days.map((d) => (
                                <option key={d.date} value={d.date}>
                                    {dayLabel(d.date)}
                                </option>
                            ))}
                        </select>
                    </label>
                    {stopsOn.length > 0 && (
                        <label className="field">
                            <span className="field-label">Where</span>
                            <select className="input" value={f.placeId ?? ""} onChange={(e) => set("placeId", e.target.value || null)}>
                                <option value="">Somewhere else</option>
                                {stopsOn.map((s) => (
                                    <option key={`${s.index}-${s.placeId}`} value={s.placeId}>
                                        {s.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <label className="field field--wide">
                        <span className="field-label">Note</span>
                        <input className="input" maxLength={500} value={f.note ?? ""} onChange={(e) => set("note", e.target.value || null)} placeholder="e.g. museum tickets for two" />
                    </label>
                    <label className="field">
                        <span className="field-label">Receipt photo</span>
                        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
                    </label>
                    <div className="expenses-form-foot">
                        <button type="submit" className="btn-primary" disabled={!!busy || !(f.amount > 0) || !/^[A-Z]{3}$/.test(f.currency)}>
                            {editing ? "Save changes" : "Add expense"}
                        </button>
                        {editing && (
                            <button type="button" className="link" onClick={() => (setEditing(null), setForm(null), setPhoto(null))}>
                                cancel
                            </button>
                        )}
                        {busy && <span className="muted">{busy}</span>}
                        {error && <span className="alert">{error}</span>}
                    </div>
                </form>

                {expenses.length === 0 ? (
                    <p className="muted">Nothing spent yet. Add what you pay as you go, and the plan is checked against it.</p>
                ) : (
                    <table className="token-table expenses-table">
                        <thead>
                            <tr>
                                <th>Day</th>
                                <th>What</th>
                                <th className="num">Amount</th>
                                <th>Receipt</th>
                                <th />
                            </tr>
                        </thead>
                        <tbody>
                            {[...expenses]
                                .sort((a, b) => (a.day ?? "").localeCompare(b.day ?? "") || a.spentAt.localeCompare(b.spentAt))
                                .map((e) => (
                                    <tr key={e.id}>
                                        <td>{e.day ? dayLabel(e.day) : <span className="muted">no day</span>}</td>
                                        <td>
                                            {LABELS[e.category]}
                                            {(e.note || e.placeId) && <span className="muted"> · {[placeName(e.placeId), e.note].filter(Boolean).join(", ")}</span>}
                                        </td>
                                        <td className="num">{fmt(e.amount, e.currency, true)}</td>
                                        <td>
                                            {e.receiptUrl ? (
                                                <span className="expenses-receipt">
                                                    <a href={e.receiptUrl} target="_blank" rel="noreferrer">
                                                        {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link, not a static asset */}
                                                        <img src={e.receiptUrl} alt={`receipt for ${LABELS[e.category].toLowerCase()}, ${fmt(e.amount, e.currency, true)}`} />
                                                    </a>
                                                    <button type="button" className="remove" disabled={!!busy} onClick={() => run(async () => replace(await deleteReceipt(id, e.id)))}>
                                                        remove photo
                                                    </button>
                                                </span>
                                            ) : (
                                                <label className="expenses-upload">
                                                    add photo
                                                    <input
                                                        type="file"
                                                        className="visually-hidden"
                                                        accept="image/jpeg,image/png,image/webp"
                                                        disabled={!!busy}
                                                        onChange={(ev) => {
                                                            const file = ev.target.files?.[0];
                                                            if (file) void run(async () => replace(await uploadReceipt(id, e.id, await shrinkPhoto(file))));
                                                        }}
                                                    />
                                                </label>
                                            )}
                                        </td>
                                        <td className="expenses-actions">
                                            <button type="button" className="link" onClick={() => edit(e)}>
                                                edit
                                            </button>
                                            <button
                                                type="button"
                                                className="remove"
                                                disabled={!!busy}
                                                onClick={() =>
                                                    run(async () => {
                                                        await deleteExpense(id, e.id);
                                                        setExpenses((list) => (list ?? []).filter((x) => x.id !== e.id));
                                                    })
                                                }
                                            >
                                                delete
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                        </tbody>
                    </table>
                )}
            </section>
        </div>
    );
}

// spending against the plan, per category and per day, while the trip is ahead or under way
function Summary({ money }: { money: Spending }) {
    const c = money.currency;
    return (
        <section aria-label="spending against the plan">
            <h2>Spending vs. plan</h2>
            <p className="expenses-headline">
                <b>{fmt(money.spentBudget, c)}</b> spent of the {fmt(money.budget, c)} budget
                {money.phase === "before" ? " before the trip" : ""}. If the rest goes as planned, the trip costs{" "}
                <b className={money.over > 0 ? "alert" : undefined}>{fmt(money.projected, c)}</b>
                {money.over > 0 ? `, ${fmt(money.over, c)} over.` : "."}
            </p>
            <CategoryTable money={money} />
            <DayTable money={money} />
            <Footnotes money={money} />
        </section>
    );
}

function Recap({ money, expenses }: { money: Spending; expenses: Expense[] }) {
    const r = recap(money, expenses);
    const c = money.currency;
    return (
        <section aria-label="trip recap">
            <h2>Trip recap</h2>
            <dl className="expenses-recap">
                <div>
                    <dt>Spent</dt>
                    <dd>{fmt(r.spentBudget, c)}</dd>
                </div>
                <div>
                    <dt>Against the budget</dt>
                    <dd className={r.vsBudget > 0 ? "alert" : undefined}>{r.budget > 0 ? (r.vsBudget > 0 ? `${fmt(r.vsBudget, c)} over` : `${fmt(-r.vsBudget, c)} under`) : "no budget set"}</dd>
                </div>
                <div>
                    <dt>Against the plan</dt>
                    <dd>{r.vsPlan > 0 ? `${fmt(r.vsPlan, c)} more` : `${fmt(-r.vsPlan, c)} less`} than planned</dd>
                </div>
                <div>
                    <dt>Per day</dt>
                    <dd>{fmt(r.perDay, c)}</dd>
                </div>
                {r.topDay && (
                    <div>
                        <dt>Costliest day</dt>
                        <dd>
                            {dayLabel(r.topDay.date)}, {fmt(r.topDay.spent, c)}
                        </dd>
                    </div>
                )}
                {r.lodging > 0 && (
                    <div>
                        <dt>Lodging (outside the budget)</dt>
                        <dd>{fmt(r.lodging, c)}</dd>
                    </div>
                )}
            </dl>
            {r.biggest.length > 0 && (
                <p>
                    Biggest expenses: {r.biggest.map((e) => `${e.note ?? LABELS[e.category]} (${fmt(e.amount, e.currency)})`).join(", ")}.
                </p>
            )}
            {r.overPlan.length > 0 && (
                <p>Went over the plan on {r.overPlan.map((o) => `${LABELS[o.category].toLowerCase()} (${fmt(o.spent, c)} for ${fmt(o.planned, c)} planned)`).join(", ")}.</p>
            )}
            <p className="muted">
                {r.count} expenses, {r.receipts} with a receipt photo.
            </p>
            <CategoryTable money={money} />
            <DayTable money={money} />
            <Footnotes money={money} />
        </section>
    );
}

function CategoryTable({ money }: { money: Spending }) {
    const c = money.currency;
    const rows = CATEGORIES.filter((k) => money.planned[k] > 0 || money.spent[k] > 0);
    if (!rows.length) return null;
    return (
        <table className="token-table expenses-table">
            <thead>
                <tr>
                    <th>Category</th>
                    <th className="num">Planned</th>
                    <th className="num">Spent</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((k) => (
                    <tr key={k}>
                        <td>
                            {LABELS[k]}
                            {k === "lodging" && <span className="muted"> (not in the budget)</span>}
                        </td>
                        <td className="num">{k === "lodging" ? "" : fmt(money.planned[k], c)}</td>
                        <td className={`num${k !== "lodging" && money.spent[k] > money.planned[k] ? " alert" : ""}`}>{fmt(money.spent[k], c)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

function DayTable({ money }: { money: Spending }) {
    const c = money.currency;
    return (
        <table className="token-table expenses-table">
            <thead>
                <tr>
                    <th>Day</th>
                    <th className="num">Planned</th>
                    <th className="num">Spent</th>
                </tr>
            </thead>
            <tbody>
                {money.days.map((d) => (
                    <tr key={d.date} className={d.date === money.today ? "is-today" : undefined}>
                        <td>
                            {dayLabel(d.date)}
                            {d.date === money.today && <span className="muted"> (today)</span>}
                        </td>
                        <td className="num">{fmt(d.planned, c)}</td>
                        <td className={`num${d.spent > d.planned ? " alert" : ""}`}>{d.date > money.today ? "" : fmt(d.spent, c)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

function Footnotes({ money }: { money: Spending }) {
    const c = money.currency;
    return (
        <p className="muted expenses-foot">
            The budget covers sights, meals and getting around; flights and lodging are outside it.
            {money.undated > 0 && ` ${fmt(money.undated, c)} was spent on no trip day.`}
            {money.otherCurrency.length > 0 && ` ${money.otherCurrency.length} expense${money.otherCurrency.length > 1 ? "s" : ""} in another currency ${money.otherCurrency.length > 1 ? "are" : "is"} listed but not added up.`}
        </p>
    );
}
