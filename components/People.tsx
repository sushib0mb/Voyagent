"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { addPerson, createInvite, inviteLink, listInvites, listMembers, listPeople, removeMember, removePerson, renamePerson, revokeInvite, tripHead } from "@/components/shareClient";
import { failureText } from "@/components/planClient";
import { remember, remembered } from "@/components/tabCache";
import TripMissing, { isMissing, MISSING } from "@/components/TripMissing";
import Unfold from "@/components/Unfold";
import { useAccount } from "@/components/useAccount";
import type { Person } from "@/lib/settle";
import type { Invite, Member, Role } from "@/lib/store";
import { savingAvailable } from "@/lib/supabase/browser";
import { tripName } from "@/lib/tripName";

// who is on a trip: the people expenses are split between (anyone, with or without an account), the links that
// let someone with an account view the trip, and who has joined through one. the owner changes all of it; a
// member sees it and can leave

interface Shown {
    role: Role;
    title: string;
    people: Person[];
    members: Member[];
    invites: Invite[];
}

export default function People({ id }: { id: string }) {
    const [account] = useAccount();
    const [last] = useState(() => remembered<Shown>(`people:${id}`));
    const [role, setRole] = useState<Role | null>(last?.role ?? null);
    const [title, setTitle] = useState(last?.title ?? "");
    const [people, setPeople] = useState<Person[] | null>(last?.people ?? null);
    const [members, setMembers] = useState<Member[]>(last?.members ?? []);
    const [invites, setInvites] = useState<Invite[]>(last?.invites ?? []);
    // the link just made: its secret is only shown now
    const [fresh, setFresh] = useState<{ id: string; link: string } | null>(null);
    const [copied, setCopied] = useState(false);
    const [name, setName] = useState("");
    const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [left, setLeft] = useState(false);

    useEffect(() => {
        if (!savingAvailable) return;
        let live = true;
        // all at once. invite links are the owner's only: a member's request for them is refused, and only an
        // owner's failure counts
        const links = listInvites(id).catch((e: unknown) => e as Error);
        Promise.all([tripHead(id), listPeople(id), listMembers(id), links])
            .then(([trip, folks, joined, invited]) => {
                if (trip.role === "owner" && invited instanceof Error) throw invited;
                if (!live) return;
                setRole(trip.role);
                setTitle(tripName(trip.title));
                setPeople(folks);
                setMembers(joined);
                setInvites(Array.isArray(invited) ? invited : []);
            })
            .catch((e: unknown) => live && setError(isMissing(e) ? MISSING : failureText(e)));
        return () => {
            live = false;
        };
    }, [id]);

    // what is shown, for coming back to this tab, including the changes made here
    useEffect(() => {
        if (people && role) remember<Shown>(`people:${id}`, { role, title, people, members, invites });
    }, [id, role, title, people, members, invites]);

    async function run(what: () => Promise<void>) {
        setBusy(true);
        setError(null);
        try {
            await what();
        } catch (e) {
            setError(failureText(e));
        } finally {
            setBusy(false);
        }
    }

    if (!savingAvailable) return <p>Sharing needs Supabase, which is not configured on this server.</p>;
    if (left)
        return (
            <p>
                You left this trip. <Link href="/trips">Back to my trips</Link>
            </p>
        );
    if (error === MISSING) return <TripMissing />;
    if (error && !people)
        return (
            <p className="alert">
                Could not open this trip&apos;s people: {error.replace(/^error: /, "")}
            </p>
        );
    if (!people || !role) return <p className="muted">Loading people...</p>;

    const owner = role === "owner";
    const me = account?.kind === "member" ? account.id : account?.kind === "guest" ? account.id : null;
    const isGuest = account?.kind === "guest";

    function add(e: FormEvent) {
        e.preventDefault();
        const n = name.trim();
        if (!n) return;
        void run(async () => {
            const p = await addPerson(id, n);
            setPeople((list) => [...(list ?? []), p]);
            setName("");
        });
    }

    function saveName(e: FormEvent) {
        e.preventDefault();
        if (!renaming?.name.trim()) return;
        const { id: pid, name: n } = renaming;
        void run(async () => {
            await renamePerson(id, pid, n.trim());
            setPeople((list) => (list ?? []).map((p) => (p.id === pid ? { ...p, name: n.trim() } : p)));
            setRenaming(null);
        });
    }

    function makeLink() {
        void run(async () => {
            const inv = await createInvite(id);
            setInvites((list) => [inv, ...list]);
            setFresh({ id: inv.id, link: inviteLink(inv.token) });
            setCopied(false);
        });
    }

    function copy(link: string) {
        void navigator.clipboard
            .writeText(link)
            .then(() => setCopied(true))
            .catch(() => setError("could not copy; select the link and copy it yourself"));
    }

    return (
        <div className="people">
            {/* who is on the trip on the left; sharing it and who joined on the right */}
            <div className="trip-columns">
                <div className="trip-col-main">
                    <section className="people-section" aria-label="people on this trip">
                        <div className="people-head">
                            <h2>People on this trip</h2>
                            <p className="muted">Expenses are paid by and shared between these people. Anyone can be on the list; they don&apos;t need an account.</p>
                        </div>
                        <ul className="people-list">
                            {people.map((p) => (
                                <li key={p.id} className="people-row">
                                    {renaming?.id === p.id ? (
                                        <form className="people-rename" onSubmit={saveName}>
                                            <input className="input" value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ id: p.id, name: e.target.value })} aria-label="name" autoFocus />
                                            <button type="submit" className="btn-primary btn-small" disabled={busy}>
                                                Save
                                            </button>
                                            <button type="button" className="btn-secondary btn-small" onClick={() => setRenaming(null)}>
                                                Cancel
                                            </button>
                                        </form>
                                    ) : (
                                        <span className="people-name">
                                            <span className="people-avatar" aria-hidden>
                                                {p.name.slice(0, 1).toUpperCase()}
                                            </span>
                                            {p.name}
                                            {p.userId && p.userId === me && <span className="muted"> (you)</span>}
                                            {p.userId && <span className="people-tag">{members.some((m) => m.userId === p.userId) ? "member" : "owner"}</span>}
                                        </span>
                                    )}
                                    {owner && renaming?.id !== p.id && (
                                        <span className="people-actions">
                                            <button type="button" className="link" disabled={busy} onClick={() => setRenaming({ id: p.id, name: p.name })}>
                                                rename
                                            </button>
                                            {!p.userId && (
                                                <button
                                                    type="button"
                                                    className="remove"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        run(async () => {
                                                            await removePerson(id, p.id);
                                                            setPeople((list) => (list ?? []).filter((x) => x.id !== p.id));
                                                        })
                                                    }
                                                >
                                                    remove
                                                </button>
                                            )}
                                        </span>
                                    )}
                                </li>
                            ))}
                        </ul>
                        {owner && (
                            <form className="people-add" onSubmit={add}>
                                <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Add someone by name, e.g. Sam" aria-label="name of someone on the trip" />
                                <button type="submit" className="btn-primary" disabled={busy || !name.trim()}>
                                    Add
                                </button>
                            </form>
                        )}
                    </section>
                </div>
                <div className="trip-col-side">
                    {owner && (
                        <section className="people-section" aria-label="share this trip">
                            <div className="people-head">
                                <h2>Share {title ? `"${title}"` : "this trip"}</h2>
                                <p className="muted">Anyone with an account who opens a link joins the trip: they see the plan and who owes whom, and can add, change and delete expenses (the History tab shows who did what). Only you change the plan. Links work for 14 days.</p>
                            </div>
                            {isGuest && <p className="alert">You are a guest. Save your account on the Profile page first, so the trip stays yours when others join.</p>}
                            <div>
                                <button type="button" className="btn-primary" disabled={busy} onClick={makeLink}>
                                    Create an invite link
                                </button>
                            </div>
                            <Unfold open={!!fresh}>
                                {fresh && (
                                    <div className="invite-fresh">
                                        <input className="input" readOnly value={fresh.link} aria-label="invite link" onFocus={(e) => e.target.select()} />
                                        <button type="button" className="btn-primary" onClick={() => copy(fresh.link)}>
                                            {copied ? "Copied" : "Copy"}
                                        </button>
                                        <p className="muted">This is the only time the link is shown. Send it to the people you&apos;re travelling with.</p>
                                    </div>
                                )}
                            </Unfold>
                            {invites.length > 0 && (
                                <ul className="people-list">
                                    {invites.map((inv) => (
                                        <li key={inv.id} className="people-row">
                                            <span>
                                                Link made {new Date(inv.createdAt).toLocaleDateString()} <span className="muted">· works until {new Date(inv.expiresAt).toLocaleDateString()}</span>
                                            </span>
                                            <button
                                                type="button"
                                                className="remove"
                                                disabled={busy}
                                                onClick={() =>
                                                    run(async () => {
                                                        await revokeInvite(id, inv.id);
                                                        setInvites((list) => list.filter((x) => x.id !== inv.id));
                                                        if (fresh?.id === inv.id) setFresh(null);
                                                    })
                                                }
                                            >
                                                turn off
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>
                    )}

                    <section className="people-section" aria-label="shared with">
                        <div className="people-head">
                            <h2>Shared with</h2>
                            {members.length === 0 && <p className="muted">{owner ? "Nobody yet. Create an invite link above." : "Only you."}</p>}
                        </div>
                        {members.length > 0 && (
                            <ul className="people-list">
                                {members.map((m) => (
                                    <li key={m.userId} className="people-row">
                                        <span className="people-name">
                                            {m.name ?? m.email ?? "someone"}
                                            {m.email && m.name && <span className="muted"> · {m.email}</span>}
                                            {m.userId === me && <span className="muted"> (you)</span>}
                                        </span>
                                        {(owner || m.userId === me) && (
                                            <button
                                                type="button"
                                                className="remove"
                                                disabled={busy}
                                                onClick={() => {
                                                    if (m.userId === me && !window.confirm("Leave this trip? You will need a new invite link to see it again.")) return;
                                                    void run(async () => {
                                                        await removeMember(id, m.userId);
                                                        setMembers((list) => list.filter((x) => x.userId !== m.userId));
                                                        setPeople((list) => (list ?? []).map((p) => (p.userId === m.userId ? { ...p, userId: null } : p)));
                                                        if (m.userId === me) setLeft(true);
                                                    });
                                                }}
                                            >
                                                {m.userId === me ? "leave this trip" : "remove"}
                                            </button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                </div>
            </div>
            {error && <p className="alert">{error}</p>}
        </div>
    );
}
