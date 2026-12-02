"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import BudgetEditor from "@/components/BudgetEditor";
import CategoryPie from "@/components/CategoryPie";
import TripMissing, { isMissing, MISSING } from "@/components/TripMissing";
import Unfold from "@/components/Unfold";
import { listPeople } from "@/components/shareClient";
import { remember, remembered } from "@/components/tabCache";
import { addExpense, confirmPayment, deleteExpense, deleteReceipt, listExpenses, listPayments, recordPayment, shrinkPhoto, undoPayment, updateExpense, uploadReceipt, type ExpenseFields } from "@/components/moneyClient";
import { checkPlan, failureText, revisePlan, statusText, type Plan } from "@/components/planClient";
import { useAccount } from "@/components/useAccount";
import { useSavedTrips } from "@/components/useSavedTrips";
import { CATEGORIES, fitBudget, leaveOut, outsideBudget, recap, spending, withBudget, type Category, type Expense, type Spending } from "@/lib/money";
import { closing, closingText, SETTLE_ANCHOR, splitCsv, splitFileName } from "@/lib/closeTrip";
import { settle, type Person } from "@/lib/settle";
import type { Payment, Role } from "@/lib/store";
import { clockNow } from "@/lib/devClock";
import { paidPrefill, payerFor, readMoneyHash } from "@/lib/paid";

// a trip's money. from the top: what was spent against the budget (the budget can be changed here), an add button
// that opens the form, the optional "stay within the budget" re-plan, the days (each opens to its expenses, which
// can be added, edited and removed there), and spending by category. once the trip is over, a recap leads.
// nothing here calls Claude

const LABELS: Record<Category, string> = { transport: "Transport", activity: "Sights", food: "Food", lodging: "Lodging", shopping: "Shopping", other: "Other" };
const label = (c: Category) => LABELS[c] ?? "Other";

function fmt(n: number, currency: string, cents = false) {
    const digits = cents ? 2 : 0;
    return `${n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currency}`;
}

const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

// where the expense form is open: at the top, inside a day ("" is "no day"), or editing one expense. a day's form
// opened by "I paid" on a stop (#pay=, lib/paid.ts) starts filled in from that stop
type FormAt = { at: "top" } | { at: "day"; day: string; initial?: Partial<ExpenseFields> } | { at: "edit"; expense: Expense };

const NO_DAY = "";

interface Shown {
    title?: string;
    plan: Plan;
    expenses: Expense[];
    people: Person[] | null;
    role: Role;
}

export default function Expenses({ id }: { id: string }) {
    const saved = useSavedTrips({ list: false });
    const { open } = saved;
    const [account] = useAccount();
    const [last] = useState(() => remembered<Shown>(`expenses:${id}`));
    const [plan, setPlan] = useState<Plan | null>(last?.plan ?? null);
    const [title, setTitle] = useState(last?.title ?? "");
    const [expenses, setExpenses] = useState<Expense[] | null>(last?.expenses ?? null);
    // settle-up payments already made; null before migration 0006, when they cannot be recorded
    const [payments, setPayments] = useState<Payment[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);
    // what is running, shown where it was started; empty when nothing is
    const [busy, setBusy] = useState("");
    const [form, setForm] = useState<FormAt | null>(null);
    // the days opened to show their expenses
    const [openDays, setOpenDays] = useState<Set<string>>(new Set());
    // the places ticked to leave out; null until the traveler changes the suggestion
    const [picked, setPicked] = useState<Set<string> | null>(null);
    const [fitOpen, setFitOpen] = useState(false);
    // the people on the trip (null until loaded, or before migration 0004) and what the user may do here
    const [people, setPeople] = useState<Person[] | null>(last?.people ?? null);
    const [role, setRole] = useState<Role>(last?.role ?? "owner");
    // the expense a link pointed at (#expense-<id>, from "paid 24 USD" on a stop), marked while in view
    const [linked, setLinked] = useState<string | null>(null);

    useEffect(() => {
        if (!saved.available) return;
        let live = true;
        // a trip from before sharing (migration 0004 not run) still works, with a split by count instead of by name
        Promise.all([open(id), listExpenses(id), listPeople(id).catch(() => null), listPayments(id).catch(() => null)])
            .then(([trip, list, folks, paid]) => {
                setPayments(paid);
                if (!live) return;
                setTitle(trip.title);
                setPlan({ intake: trip.intake, draft: trip.draft, evaluation: trip.evaluation, registry: trip.registry });
                setRole(trip.role ?? "owner");
                setExpenses(list);
                setPeople(folks);
            })
            .catch((e: unknown) => live && setError(isMissing(e) ? MISSING : e instanceof Error ? e.message : String(e)));
        return () => {
            live = false;
        };
    }, [id, open, saved.available]);

    // what is shown, for coming back to this tab, including the changes made here
    useEffect(() => {
        if (plan && expenses) remember<Shown>(`expenses:${id}`, { title, plan, expenses, people, role });
    }, [id, title, plan, expenses, people, role]);

    // a link from a stop of the plan: "I paid" opens its day with the form filled in from the stop, "paid 24 USD"
    // opens the day of that expense and scrolls to it. read once everything it needs has loaded (people and the
    // signed-in account decide who pays), and again when the hash changes
    const ready = !!plan && !!expenses && account !== null;
    useEffect(() => {
        if (!ready) return;
        const follow = () => {
            const link = readMoneyHash(window.location.hash);
            if (!link || !plan || !expenses) return;
            let day: string;
            let target: string;
            if ("pay" in link) {
                const stop = plan.evaluation.days.find((d) => d.date === link.pay.date)?.stops.find((s) => s.index === link.pay.index);
                if (!stop) return;
                const me = account && account.kind !== "none" ? account.id : null;
                day = link.pay.date;
                target = `day-form-${day}`;
                setForm({ at: "day", day, initial: paidPrefill(plan.intake, day, stop, people ?? [], me) });
            } else {
                const e = expenses.find((x) => x.id === link.expense);
                if (!e) return;
                day = e.day ?? NO_DAY;
                target = `expense-${e.id}`;
                setLinked(e.id);
            }
            setOpenDays((s) => new Set(s).add(day));
            // the hash is spent: a reload or a later save does not open the form again
            history.replaceState(null, "", window.location.pathname + window.location.search);
            setTimeout(() => document.getElementById(target)?.scrollIntoView({ block: "center", behavior: "smooth" }), 350);
        };
        follow();
        window.addEventListener("hashchange", follow);
        return () => window.removeEventListener("hashchange", follow);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- read when loaded; later list changes are this tab's own
    }, [ready]);

    const money = useMemo(() => (plan && expenses ? spending(plan.intake, plan.evaluation, expenses, clockNow()) : null), [plan, expenses]);
    const settlement = useMemo(() => (people && people.length > 1 && expenses && plan ? settle(people, expenses, plan.intake.currency, payments ?? []) : null), [people, expenses, plan, payments]);
    const fit = useMemo(() => (plan && money ? fitBudget(plan.draft, plan.evaluation, plan.registry, money) : null), [plan, money]);

    if (!saved.available) return <p>Expenses need Supabase, which is not configured on this server.</p>;
    if (error === MISSING) return <TripMissing />;
    if (error && !plan)
        return (
            <p className="alert">
                Could not open this trip&apos;s expenses: {error}. <Link href="/trips">Back to my trips</Link>
            </p>
        );
    if (!plan || !expenses || !money) return <p className="muted">Loading expenses...</p>;

    const currency = money.currency;
    const travelers = Math.max(1, plan.intake.adults + plan.intake.kids);
    // the owner and members both add, change and delete expenses; the budget and the re-plan stay the owner's
    const owner = role === "owner";
    const chosen = picked ?? new Set(fit?.suggested ?? []);
    const chosenSaves = fit ? fit.options.filter((o) => chosen.has(o.placeId)).reduce((a, o) => a + o.cost, 0) : 0;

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

    // saves the form: a new expense, or changes to the one being edited, then its photo
    function submit(fields: ExpenseFields, photo: File | null) {
        const editing = form?.at === "edit" ? form.expense : null;
        void run(async () => {
            let e = editing ? await updateExpense(id, editing.id, fields) : await addExpense(id, fields);
            setExpenses((list) => (editing ? (list ?? []).map((x) => (x.id === e.id ? e : x)) : [...(list ?? []), e]));
            if (photo) {
                e = await uploadReceipt(id, e.id, await shrinkPhoto(photo));
                replace(e);
            }
            // the day it went to opens, so the new expense is in view
            setOpenDays((s) => new Set(s).add(e.day ?? NO_DAY));
            setForm(null);
            setNote(null);
        });
    }

    function remove(e: Expense) {
        void run(async () => {
            await deleteExpense(id, e.id);
            setExpenses((list) => (list ?? []).filter((x) => x.id !== e.id));
        });
    }

    // a save goes to the trip open() loaded: while the page still shows what it remembered from the last visit,
    // there is none yet, and a save would make a new trip
    const loading = () => {
        if (saved.currentId !== id) throw new Error("the trip is still loading; try again in a moment");
    };

    function saveBudget(budget: number) {
        if (!plan) return;
        void run(async () => {
            loading();
            const next = withBudget(plan, budget);
            const result = await saved.save(next);
            if (!result) throw new Error(`the budget was not saved: ${statusText(saved.status)}`);
            setPlan(next);
            setPicked(null);
        });
    }

    // leaves out the ticked places and builds the rest of the trip again, then saves it over the trip
    function replan() {
        if (!fit || !plan || !chosen.size) return;
        const names = fit.options.filter((o) => chosen.has(o.placeId)).map((o) => o.name);
        void run(async () => {
            loading();
            const without = leaveOut(plan.draft, plan.evaluation, fit.from, [...chosen]);
            const next = "state" in without ? await revisePlan(plan, without.state) : { ...(await checkPlan(plan.intake, without.draft, plan.registry)), adjustments: [] };
            const { adjustments, ...built } = next;
            const result = await saved.save(built);
            if (!result) throw new Error(`the new plan was not saved: ${statusText(saved.status)}`);
            setPlan(built);
            setPicked(null);
            const after = spending(built.intake, built.evaluation, expenses ?? [], clockNow());
            setNote(
                `Left out ${names.join(", ")}. The trip is now projected at ${fmt(after.projected, currency)}` +
                    (after.over > 0 ? `, still ${fmt(after.over, currency)} over.` : ", within the budget.") +
                    (adjustments.length ? ` ${adjustments.join(" ")}` : ""),
            );
        }, "re-planning the rest of the trip with real transit times, which can take a minute or two...");
    }

    const toggleDay = (day: string) =>
        setOpenDays((s) => {
            const next = new Set(s);
            if (!next.delete(day)) next.add(day);
            return next;
        });
    const togglePick = (placeId: string) => {
        const next = new Set(chosen);
        if (!next.delete(placeId)) next.add(placeId);
        setPicked(next);
    };

    const formProps = {
        plan,
        travelers,
        people: people ?? [],
        me: account && account.kind !== "none" ? account.id : null,
        currency,
        busy: !!busy,
        onCancel: () => setForm(null),
        onSubmit: submit,
    };
    const placeName = (pid: string | null) => (pid ? (plan.registry[pid]?.name ?? pid) : null);
    const personName = (pid: string) => people?.find((p) => p.id === pid)?.name ?? "someone no longer on the trip";
    // who paid and who shares it, in a few words
    const whoText = (e: Expense) => {
        if (!people?.length) return e.split > 1 ? `split ${e.split} ways, ${fmt(e.amount / e.split, e.currency, true)} each` : "";
        const paid = e.paidBy ? `${personName(e.paidBy)} paid` : "no payer yet";
        const among = e.sharedWith?.length ? e.sharedWith : people.map((p) => p.id);
        const each = among.length > 1 ? `, ${fmt(e.amount / among.length, e.currency, true)} each` : "";
        return `${paid} · ${e.sharedWith?.length && e.sharedWith.length < people.length ? `for ${e.sharedWith.map(personName).join(", ")}` : "shared by everyone"}${each}`;
    };
    const byDay = (day: string) => expenses.filter((e) => (e.day ?? NO_DAY) === day).sort((a, b) => a.spentAt.localeCompare(b.spentAt));
    const undated = byDay(NO_DAY);

    // one day's expenses, opened under its row: each can be edited or removed, and more added
    const dayExpenses = (day: string) => (
        <div className="day-expenses">
            {byDay(day).length === 0 && !(form?.at === "day" && form.day === day) && <p className="muted">Nothing spent {day ? "on this day" : "outside the trip days"} yet.</p>}
            {byDay(day).length > 0 && (
                <ul className="expense-list">
                    {byDay(day).map((e) =>
                        form?.at === "edit" && form.expense.id === e.id ? (
                            <li key={e.id}>
                                <ExpenseForm {...formProps} initial={e} submitLabel="Save changes" />
                            </li>
                        ) : (
                            <li key={e.id} id={`expense-${e.id}`} className={`expense-item${linked === e.id ? " is-linked" : ""}`}>
                                <span className="expense-what">
                                    <b>{label(e.category)}</b>
                                    {(e.note || e.placeId) && <span className="muted"> · {[placeName(e.placeId), e.note].filter(Boolean).join(", ")}</span>}
                                </span>
                                <span className="expense-amount">
                                    {fmt(e.amount, e.currency, true)}
                                    {whoText(e) && <small className="muted"> {whoText(e)}</small>}
                                </span>
                                <span className="expense-receipt">
                                    {e.receiptUrl ? (
                                        <>
                                            <a href={e.receiptUrl} target="_blank" rel="noreferrer">
                                                {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link, not a static asset */}
                                                <img src={e.receiptUrl} alt={`receipt: ${label(e.category).toLowerCase()}, ${fmt(e.amount, e.currency, true)}`} />
                                            </a>
                                            <button type="button" className="link" disabled={!!busy} onClick={() => run(async () => replace(await deleteReceipt(id, e.id)))}>
                                                remove photo
                                            </button>
                                        </>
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
                                </span>
                                <span className="expense-actions">
                                    <button type="button" className="link" disabled={!!busy} onClick={() => setForm({ at: "edit", expense: e })}>
                                        edit
                                    </button>
                                    <button type="button" className="remove" disabled={!!busy} onClick={() => remove(e)}>
                                        delete
                                    </button>
                                </span>
                            </li>
                        ),
                    )}
                </ul>
            )}
            {form?.at === "day" && form.day === day ? (
                <div id={`day-form-${day}`}>
                    <ExpenseForm key={form.initial?.placeId ?? "day"} {...formProps} initial={form.initial ?? { day: day || null }} submitLabel="Add expense" />
                </div>
            ) : (
                <button type="button" className="link" disabled={!!busy} onClick={() => setForm({ at: "day", day })}>
                    + add an expense {day ? `on ${dayLabel(day)}` : "with no day"}
                </button>
            )}
        </div>
    );

    const dayRow = (day: string, title: string, planned: number | null, spent: number, count: number, over: boolean) => {
        const isOpen = openDays.has(day);
        return (
            <tbody key={day || "none"} className={isOpen ? "is-open" : undefined}>
                <tr className={day && day === money.today ? "is-today" : undefined}>
                    <th scope="row">
                        <button type="button" className="day-toggle" aria-expanded={isOpen} onClick={() => toggleDay(day)}>
                            <span className="day-chevron" aria-hidden>
                                ▸
                            </span>
                            {title}
                            {day === money.today && <span className="muted"> today</span>}
                        </button>
                    </th>
                    <td className="num">{planned === null ? "" : fmt(planned, currency)}</td>
                    <td className={`num${over ? " alert" : ""}`}>{fmt(spent, currency)}</td>
                    <td className="num muted">{count || ""}</td>
                </tr>
                {/* always there, empty while closed, so the day's expenses can fold away as well as unfold */}
                <tr className="day-open">
                    <td colSpan={4}>
                        <Unfold open={isOpen}>{dayExpenses(day)}</Unfold>
                    </td>
                </tr>
            </tbody>
        );
    };

    return (
        <div className="expenses">
            {money.phase === "after" && <Recap money={money} expenses={expenses} />}

            {/* the working side on the left: what was spent, adding to it, the days; the summaries on the right */}
            <div className="trip-columns">
                <div className="trip-col-main">
                    <div className="expenses-top">
                        <div className="expenses-figures">
                            <Figure label="Spent" value={fmt(money.spentBudget, currency)} />
                            <div className="figure">
                                <span className="figure-label">Budget</span>
                                <span className="figure-value">
                                    {owner ? <BudgetEditor value={money.budget} currency={currency} disabled={!!busy} onSave={saveBudget} /> : fmt(money.budget, currency)}
                                </span>
                            </div>
                            {money.phase !== "after" && <Figure label={money.phase === "before" ? "Plan comes to" : "Heading for"} value={fmt(money.projected, currency)} bad={money.over > 0} />}
                            {!people?.length && travelers > 1 && <Figure label="One person's share" value={fmt(money.share, currency)} />}
                        </div>
                        <button type="button" className="btn-primary" disabled={!!busy} onClick={() => setForm(form?.at === "top" ? null : { at: "top" })} aria-expanded={form?.at === "top"}>
                            {form?.at === "top" ? "Close" : "+ Add expense"}
                        </button>
                    </div>

                    <Unfold open={form?.at === "top"}>
                        <section className="expenses-add" aria-label="add an expense">
                            <ExpenseForm {...formProps} initial={{ day: money.phase === "during" ? money.today : null }} submitLabel="Add expense" />
                        </section>
                    </Unfold>

                    {busy && <p className="muted expenses-status">{busy}</p>}
                    {error && <p className="alert expenses-status">{error}</p>}
                    {note && (
                        <p role="status" className="expenses-note">
                            {note}
                        </p>
                    )}

                    {fit && owner && (
                        <section className={`expenses-fit${fitOpen ? " is-open" : ""}`} aria-label="stay within the budget">
                            <button type="button" className="expenses-fit-head" aria-expanded={fitOpen} onClick={() => setFitOpen((o) => !o)}>
                                <span className="day-chevron" aria-hidden>
                                    ▸
                                </span>
                                <b>Heading {fmt(money.over, currency)} over budget.</b>
                                <span className="muted">{fit.options.length ? (fitOpen ? "Hide" : "See what to leave out") : "No paid sights left to cut"}</span>
                            </button>
                            {fit.options.length > 0 && (
                                <Unfold open={fitOpen}>
                                    <div className="expenses-fit-body">
                                        <p>
                                            {fit.suggested.length
                                                ? `From ${dayLabel(fit.from)} on. The optional sights that cover it are ticked; must-sees are yours to decide.`
                                                : `Every paid sight from ${dayLabel(fit.from)} on is a must-see; tick any you can do without.`}
                                        </p>
                                        <ul className="expenses-options">
                                            {fit.options.map((o) => (
                                                <li key={o.placeId}>
                                                    <label>
                                                        <input type="checkbox" checked={chosen.has(o.placeId)} onChange={() => togglePick(o.placeId)} disabled={!!busy} /> {o.name}{" "}
                                                        <span className="muted">
                                                            {dayLabel(o.date)}, {fmt(o.cost, currency)}
                                                            {o.must ? ", must-see" : ""}
                                                        </span>
                                                    </label>
                                                </li>
                                            ))}
                                        </ul>
                                        <div className="expenses-fit-foot">
                                            <button type="button" className="btn-primary" disabled={!!busy || chosen.size === 0} onClick={replan}>
                                                Re-plan the rest of the trip
                                            </button>
                                            <span>
                                                Saves <b>{fmt(chosenSaves, currency)}</b>
                                                {chosenSaves >= money.over ? ", enough." : `; still ${fmt(money.over - chosenSaves, currency)} over.`}
                                            </span>
                                        </div>
                                        <p className="muted">Free: the days are arranged again with real transit times, no AI. Days already past stay as they are. Or change the budget above.</p>
                                    </div>
                                </Unfold>
                            )}
                        </section>
                    )}

                    <section aria-label="spending by day">
                        <h2>By day</h2>
                        <table className="expenses-table expenses-days">
                            <thead>
                                <tr>
                                    <th>Day</th>
                                    <th className="num">Planned</th>
                                    <th className="num">Spent</th>
                                    <th className="num">
                                        <span className="visually-hidden">expenses</span>
                                    </th>
                                </tr>
                            </thead>
                            {money.days.map((d) =>
                                dayRow(
                                    d.date,
                                    dayLabel(d.date),
                                    d.planned,
                                    d.spent + byDay(d.date).filter((e) => outsideBudget(e.category) && e.currency.toUpperCase() === currency).reduce((a, e) => a + e.amount, 0),
                                    byDay(d.date).length,
                                    // food and lodging are shown in the day's spending but only the budgeted part is held to the plan
                                    d.spent > d.planned,
                                ),
                            )}
                            {(undated.length > 0 || openDays.has(NO_DAY)) &&
                                dayRow(
                                    NO_DAY,
                                    "No day",
                                    null,
                                    undated.filter((e) => e.currency.toUpperCase() === currency).reduce((a, e) => a + e.amount, 0),
                                    undated.length,
                                    false,
                                )}
                        </table>
                    </section>

                    {people && people.length === 1 && owner && (
                        <p className="muted">
                            Travelling with others? Add them on the <Link href={`/trips/${id}/people`}>People</Link> tab to split expenses and see who owes whom.
                        </p>
                    )}
                </div>
                <div className="trip-col-side">
                    {settlement && (
                        <SettleUp
                            settlement={settlement}
                            title={title || plan.intake.destination}
                            expenses={expenses}
                            people={people!}
                            currency={currency}
                            final={money.phase === "after"}
                            payments={payments}
                            me={account && account.kind !== "none" ? account.id : null}
                            owner={owner}
                            busy={!!busy}
                            onPaid={(t) => void run(async () => setPayments([...(payments ?? []), await recordPayment(id, { ...t, currency })]))}
                            onConfirm={(p) => void run(async () => {
                                const done = await confirmPayment(id, p.id);
                                setPayments((list) => (list ?? []).map((x) => (x.id === done.id ? done : x)));
                            })}
                            onUndo={(p) => void run(async () => {
                                await undoPayment(id, p.id);
                                setPayments((list) => (list ?? []).filter((x) => x.id !== p.id));
                            })}
                        />
                    )}

                    <section aria-label="spending by category">
                        <h2>By category</h2>
                        <div className="expenses-categories">
                            {money.spentBudget + money.spent.food + money.spent.lodging > 0 ? (
                                <CategoryPie values={money.spent} currency={currency} labels={LABELS} title="Spent so far" />
                            ) : (
                                <CategoryPie values={money.planned} currency={currency} labels={LABELS} title="Planned (nothing spent yet)" />
                            )}
                            <CategoryTable money={money} />
                        </div>
                        <Footnotes money={money} />
                    </section>
                </div>
            </div>
        </div>
    );
}

function Figure({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
    return (
        <div className="figure">
            <span className="figure-label">{label}</span>
            <span className={`figure-value${bad ? " alert" : ""}`}>{value}</span>
        </div>
    );
}

// the form for one expense. the day decides which of the plan's stops it can be tied to; the split starts at
// every traveler on the trip
function ExpenseForm({
    plan,
    travelers,
    people,
    me,
    currency,
    busy,
    initial,
    submitLabel,
    onSubmit,
    onCancel,
}: {
    plan: Plan;
    travelers: number;
    people: Person[];
    // the signed-in user, who pays by default
    me: string | null;
    currency: string;
    busy: boolean;
    initial: Partial<ExpenseFields>;
    submitLabel: string;
    onSubmit: (fields: ExpenseFields, photo: File | null) => void;
    onCancel: () => void;
}) {
    // the person adding it pays by default (the owner when they are not on the list); with no list of people, the
    // split is a count of travelers
    const [f, setF] = useState<ExpenseFields>({ amount: 0, currency, category: "activity", note: null, day: null, placeId: null, split: people.length ? 1 : travelers, paidBy: payerFor(people, me), sharedWith: null, ...initial });
    const [photo, setPhoto] = useState<File | null>(null);
    const set = <K extends keyof ExpenseFields>(k: K, v: ExpenseFields[K]) => setF((x) => ({ ...x, [k]: v }));
    // the day's stops, meals too: a restaurant is a place an expense can be tied to ("I paid" on a meal)
    const stops = f.day ? (plan.evaluation.days.find((d) => d.date === f.day)?.stops ?? []) : [];
    // ticked sharers; none ticked is the same as everyone
    const sharers = new Set(f.sharedWith?.length ? f.sharedWith : people.map((p) => p.id));
    const toggleSharer = (pid: string) => {
        const next = new Set(sharers);
        if (!next.delete(pid)) next.add(pid);
        // everyone ticked is stored as "everyone", so someone added to the trip later shares too
        set("sharedWith", next.size === people.length ? null : people.filter((p) => next.has(p.id)).map((p) => p.id));
    };
    const ok = f.amount > 0 && /^[A-Z]{3}$/.test(f.currency) && f.split >= 1 && (!people.length || sharers.size > 0);

    function submit(e: FormEvent) {
        e.preventDefault();
        if (ok) onSubmit({ ...f, category: CATEGORIES.includes(f.category) ? f.category : "other" }, photo);
    }

    return (
        <form className="expense-form" onSubmit={submit}>
            <label className="field">
                <span className="field-label">Amount</span>
                <span className="money">
                    <input className="input" type="number" min={0} step="0.01" required value={f.amount || ""} onChange={(e) => set("amount", Number(e.target.value))} aria-label="amount" autoFocus />
                    <input className="input input--code" value={f.currency} maxLength={3} onChange={(e) => set("currency", e.target.value.toUpperCase())} aria-label="currency" />
                </span>
            </label>
            <label className="field">
                <span className="field-label">What for</span>
                <select className="input" value={f.category} onChange={(e) => set("category", e.target.value as Category)}>
                    {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                            {label(c)}
                        </option>
                    ))}
                </select>
            </label>
            <label className="field">
                <span className="field-label">Day</span>
                <select className="input" value={f.day ?? ""} onChange={(e) => setF((x) => ({ ...x, day: e.target.value || null, placeId: null }))}>
                    <option value="">No day</option>
                    {plan.evaluation.days.map((d) => (
                        <option key={d.date} value={d.date}>
                            {dayLabel(d.date)}
                        </option>
                    ))}
                </select>
            </label>
            {people.length > 1 ? (
                <>
                    <label className="field">
                        <span className="field-label">Paid by</span>
                        <select className="input" value={f.paidBy ?? ""} onChange={(e) => set("paidBy", e.target.value || null)}>
                            <option value="">Not decided yet</option>
                            {people.map((p) => (
                                <option key={p.id} value={p.id}>
                                    {p.name}
                                </option>
                            ))}
                        </select>
                    </label>
                    <fieldset className="field expense-sharers">
                        <legend className="field-label">
                            Shared by
                            {f.amount > 0 && sharers.size > 0 && <span className="muted"> · {fmt(f.amount / sharers.size, f.currency || currency, true)} each</span>}
                        </legend>
                        <div className="sharer-chips">
                            {people.map((p) => (
                                <label key={p.id} className={`chip${sharers.has(p.id) ? " is-on" : ""}`}>
                                    <input type="checkbox" checked={sharers.has(p.id)} onChange={() => toggleSharer(p.id)} />
                                    {p.name}
                                </label>
                            ))}
                        </div>
                    </fieldset>
                </>
            ) : people.length === 0 ? (
                <label className="field">
                    <span className="field-label">Split between</span>
                    <span className="money">
                        <input className="input input--code" type="number" min={1} max={100} step={1} value={f.split} onChange={(e) => set("split", Math.max(1, Math.round(Number(e.target.value)) || 1))} aria-label="number of people sharing" />
                        <span className="muted">{f.split === 1 ? "person" : `people${f.amount > 0 ? `, ${fmt(f.amount / f.split, f.currency || currency, true)} each` : ""}`}</span>
                    </span>
                </label>
            ) : null}
            {stops.length > 0 && (
                <label className="field">
                    <span className="field-label">Where</span>
                    <select className="input" value={f.placeId ?? ""} onChange={(e) => set("placeId", e.target.value || null)}>
                        <option value="">Somewhere else</option>
                        {stops.map((s) => (
                            <option key={`${s.index}-${s.placeId}`} value={s.placeId}>
                                {s.name}
                                {s.meal ? ` (${s.meal})` : ""}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            <label className="field expense-form-note">
                <span className="field-label">Note</span>
                <input className="input" maxLength={500} value={f.note ?? ""} onChange={(e) => set("note", e.target.value || null)} placeholder="e.g. museum tickets for two" />
            </label>
            <label className="field">
                <span className="field-label">Receipt photo</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
            </label>
            <div className="expense-form-foot">
                <button type="submit" className="btn-primary" disabled={busy || !ok}>
                    {submitLabel}
                </button>
                <button type="button" className="btn-secondary" onClick={onCancel}>
                    Cancel
                </button>
            </div>
        </form>
    );
}

function Recap({ money, expenses }: { money: Spending; expenses: Expense[] }) {
    const r = recap(money, expenses);
    const c = money.currency;
    return (
        <section className="expenses-recap" aria-label="trip recap">
            <h2>Trip recap</h2>
            <div className="expenses-figures">
                <Figure label="Spent" value={fmt(r.spentBudget, c)} />
                <Figure label="Against the budget" value={r.budget > 0 ? (r.vsBudget > 0 ? `${fmt(r.vsBudget, c)} over` : `${fmt(-r.vsBudget, c)} under`) : "no budget"} bad={r.vsBudget > 0} />
                <Figure label="Against the plan" value={r.vsPlan > 0 ? `${fmt(r.vsPlan, c)} more` : `${fmt(-r.vsPlan, c)} less`} />
                <Figure label="Per day" value={fmt(r.perDay, c)} />
                {r.topDay && <Figure label="Costliest day" value={`${dayLabel(r.topDay.date)}, ${fmt(r.topDay.spent, c)}`} />}
                {r.food > 0 && <Figure label="Food" value={fmt(r.food, c)} />}
                {r.lodging > 0 && <Figure label="Lodging" value={fmt(r.lodging, c)} />}
            </div>
            {r.biggest.length > 0 && <p>Biggest expenses: {r.biggest.map((e) => `${e.note ?? label(e.category)} (${fmt(e.amount, e.currency)})`).join(", ")}.</p>}
            {r.overPlan.length > 0 && <p>Went over the plan on {r.overPlan.map((o) => `${label(o.category).toLowerCase()} (${fmt(o.spent, c)} for ${fmt(o.planned, c)} planned)`).join(", ")}.</p>}
            <p className="muted">
                {r.count} expenses, {r.receipts} with a receipt photo.
            </p>
        </section>
    );
}

function CategoryTable({ money }: { money: Spending }) {
    const c = money.currency;
    const rows = CATEGORIES.filter((k) => money.planned[k] > 0 || money.spent[k] > 0);
    if (!rows.length) return <p className="muted">Nothing planned or spent yet.</p>;
    return (
        <table className="expenses-table">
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
                            {label(k)}
                            {outsideBudget(k) && <span className="muted"> (outside the budget)</span>}
                        </td>
                        <td className="num">{outsideBudget(k) ? "" : fmt(money.planned[k], c)}</td>
                        <td className={`num${!outsideBudget(k) && money.planned[k] > 0 && money.spent[k] > money.planned[k] ? " alert" : ""}`}>{fmt(money.spent[k], c)}</td>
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
            The budget covers sights, getting around, shopping and the rest. Food, flights and lodging are outside it; food and lodging are shown but not counted.
            {money.undated > 0 && ` ${fmt(money.undated, c)} was spent on no trip day.`}
            {money.otherCurrency.length > 0 && ` ${money.otherCurrency.length} expense${money.otherCurrency.length > 1 ? "s" : ""} in another currency ${money.otherCurrency.length > 1 ? "are" : "is"} listed but not added up.`}
        </p>
    );
}

// who owes whom: each person's paid and share, and the fewest payments that even it out. after the trip it is the
// final word
interface SettleProps {
    settlement: ReturnType<typeof settle>;
    // the trip's title and every expense, for the split's download
    title: string;
    expenses: Expense[];
    people: Person[];
    currency: string;
    final: boolean;
    // payments already made; null when they cannot be recorded yet (migration 0006 not run)
    payments: Payment[] | null;
    // the signed-in account, to know who may confirm a payment they received
    me: string | null;
    owner: boolean;
    busy: boolean;
    onPaid: (t: { from: string; to: string; amount: number }) => void;
    onConfirm: (p: Payment) => void;
    onUndo: (p: Payment) => void;
}

// who owes whom, with a "Mark as paid" on each payment still to make. a payment made is listed below: the person
// who received it confirms it from their own account, and whoever recorded it (or the owner) can undo it
function SettleUp({ settlement, title, expenses, people, currency, final, payments, me, owner, busy, onPaid, onConfirm, onUndo }: SettleProps) {
    const name = (pid: string) => people.find((p) => p.id === pid)?.name ?? "someone";
    const s = settlement;
    const made = payments ?? [];
    // settled is worked out, never stored: an expense added later simply opens it again
    const state = closing(people.length, s, made, currency);
    return (
        <section className="settle" id={SETTLE_ANCHOR} aria-label="settle up">
            <h2>{state.state === "settled" ? "Settled" : final ? "Settle up" : "Who owes whom so far"}</h2>
            {state.state === "settled" && made.length > 0 ? (
                <p className="settle-closed" role="status">
                    <span aria-hidden>✓</span> {closingText(state)}
                </p>
            ) : state.state === "waiting" ? (
                <p className="settle-waiting" role="status">
                    {closingText(state)}
                </p>
            ) : s.transfers.length === 0 ? (
                <p className="muted">
                    {s.total > 0 ? (made.length ? "Everyone is settled up: the payments below even it all out." : "Everyone is even: nobody owes anyone.") : "Once someone pays for something, this shows who owes whom."}
                </p>
            ) : (
                <>
                    <p>
                        {s.transfers.length === 1 ? "One payment settles" : `${s.transfers.length} payments settle`} everything{final ? "" : " spent so far"}:
                    </p>
                    <ol className="settle-payments">
                        {s.transfers.map((t) => (
                            <li key={`${t.from}-${t.to}`}>
                                <b>{name(t.from)}</b>
                                <span className="settle-arrow" aria-hidden>
                                    →
                                </span>
                                <span className="visually-hidden"> pays </span>
                                <b>{name(t.to)}</b>
                                <span className="settle-amount">{fmt(t.amount, currency, true)}</span>
                                {payments && (
                                    <button type="button" className="btn-small settle-paid" disabled={busy} onClick={() => onPaid(t)}>
                                        Mark as paid
                                    </button>
                                )}
                            </li>
                        ))}
                    </ol>
                </>
            )}
            {made.length > 0 && (
                <>
                    <h3 className="settle-made-h">Payments made</h3>
                    <ul className="settle-made">
                        {made.map((p) => {
                            const payee = people.find((x) => x.id === p.to);
                            const canConfirm = !p.confirmedAt && !!me && payee?.userId === me;
                            const canUndo = owner || (!!me && p.recordedBy === me);
                            return (
                                <li key={p.id}>
                                    <span>
                                        <b>{name(p.from)}</b> paid <b>{name(p.to)}</b> {fmt(p.amount, p.currency, true)}
                                    </span>
                                    <span className={p.confirmedAt ? "settle-ok" : "muted"}>{p.confirmedAt ? `✓ confirmed by ${name(p.to)}` : `waiting for ${name(p.to)} to confirm`}</span>
                                    {canConfirm && (
                                        <button type="button" className="btn-small" disabled={busy} onClick={() => onConfirm(p)}>
                                            I received it
                                        </button>
                                    )}
                                    {canUndo && (
                                        <button type="button" className="link" disabled={busy} onClick={() => onUndo(p)}>
                                            undo
                                        </button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </>
            )}
            {(s.total > 0 || made.length > 0) && (
                <p className="settle-download">
                    <button type="button" className="btn-small" onClick={() => download(splitCsv({ title, currency, people, expenses, payments: made, settlement: s }), splitFileName(title))}>
                        Download the split (CSV)
                    </button>
                    <span className="muted"> every expense, each person&apos;s balance and the payments{state.state === "settled" ? "" : " so far"}</span>
                </p>
            )}
            {payments === null && s.transfers.length > 0 && <p className="muted expenses-foot">Recording payments needs the database update in supabase/migrations/0006_payments.sql.</p>}
            <table className="expenses-table">
                <thead>
                    <tr>
                        <th>Person</th>
                        <th className="num">Paid</th>
                        <th className="num">Their share</th>
                        <th className="num">Balance</th>
                    </tr>
                </thead>
                <tbody>
                    {s.balances.map((b) => (
                        <tr key={b.personId}>
                            <td>{name(b.personId)}</td>
                            <td className="num">{fmt(b.paid, currency, true)}</td>
                            <td className="num">{fmt(b.share, currency, true)}</td>
                            <td className="num">{Math.abs(b.net) < 0.005 ? "even" : b.net > 0 ? `is owed ${fmt(b.net, currency, true)}` : `owes ${fmt(-b.net, currency, true)}`}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {(s.unassigned > 0 || s.otherCurrency > 0) && (
                <p className="muted expenses-foot">
                    {s.unassigned > 0 && `${s.unassigned} expense${s.unassigned > 1 ? "s have" : " has"} no payer yet and ${s.unassigned > 1 ? "are" : "is"} left out. `}
                    {s.otherCurrency > 0 && `${s.otherCurrency} in another currency ${s.otherCurrency > 1 ? "are" : "is"} left out.`}
                </p>
            )}
        </section>
    );
}

// hands the browser a file built here; nothing is sent to the server
function download(text: string, fileName: string) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // after the click has been handled
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
