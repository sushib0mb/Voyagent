// who owes whom on a shared trip, and the fewest payments that settle it. pure arithmetic in whole cents, so the
// payments add up exactly. used by the expenses page during the trip and for the final settle-up after it

export interface Person {
    id: string;
    name: string;
    // the account behind this person, when they have one on the trip
    userId: string | null;
}

// the parts of an expense this needs
export interface Shared {
    amount: number;
    currency: string;
    paidBy: string | null;
    // the people sharing it; null or empty means everyone on the trip
    sharedWith: string[] | null;
}

// money handed over to settle up: from one person on the trip to another
export interface Settled {
    from: string;
    to: string;
    amount: number;
    currency: string;
}

export interface Balance {
    personId: string;
    paid: number;
    // their part of everything they share in
    share: number;
    // settle-up payments they made and received
    sent: number;
    received: number;
    // paid minus share, plus what they sent and minus what they received: above zero they are owed money, below
    // zero they owe
    net: number;
}

export interface Transfer {
    from: string;
    to: string;
    amount: number;
}

export interface Settlement {
    balances: Balance[];
    transfers: Transfer[];
    // expenses in the trip's currency with no payer: left out until someone is set as having paid
    unassigned: number;
    // expenses in another currency, left out (no exchange rates)
    otherCurrency: number;
    total: number;
}

const cents = (n: number) => Math.round(n * 100);

// splits an amount in cents as evenly as cents allow; the first people take the odd cents, in a fixed order
function divide(total: number, ways: number): number[] {
    const base = Math.floor(total / ways);
    const rest = total - base * ways;
    return Array.from({ length: ways }, (_, i) => base + (i < rest ? 1 : 0));
}

export function settle(people: Person[], expenses: Shared[], currency: string, settled: Settled[] = []): Settlement {
    const ids = people.map((p) => p.id);
    const known = new Set(ids);
    const paid = new Map(ids.map((id) => [id, 0]));
    const share = new Map(ids.map((id) => [id, 0]));
    let unassigned = 0;
    let otherCurrency = 0;
    let total = 0;
    const cur = currency.trim().toUpperCase();
    for (const e of expenses) {
        if (e.currency.trim().toUpperCase() !== cur) {
            otherCurrency++;
            continue;
        }
        if (!e.paidBy || !known.has(e.paidBy)) {
            unassigned++;
            continue;
        }
        const amount = cents(e.amount);
        total += amount;
        // people since removed from the trip drop out of the split; nobody left means everyone
        const sharers = (e.sharedWith ?? []).filter((id) => known.has(id));
        const among = sharers.length ? ids.filter((id) => sharers.includes(id)) : ids;
        paid.set(e.paidBy, paid.get(e.paidBy)! + amount);
        divide(amount, among.length).forEach((part, i) => share.set(among[i], share.get(among[i])! + part));
    }
    // payments already made move money between two people: the one who sent it owes that much less
    const sent = new Map(ids.map((id) => [id, 0]));
    const received = new Map(ids.map((id) => [id, 0]));
    for (const p of settled) {
        if (p.currency.trim().toUpperCase() !== cur || !known.has(p.from) || !known.has(p.to)) continue;
        sent.set(p.from, sent.get(p.from)! + cents(p.amount));
        received.set(p.to, received.get(p.to)! + cents(p.amount));
    }
    const balances = ids.map((id) => ({ personId: id, paid: paid.get(id)!, share: share.get(id)!, sent: sent.get(id)!, received: received.get(id)!, net: paid.get(id)! - share.get(id)! + sent.get(id)! - received.get(id)! }));
    const transfers = fewestPayments(balances.map((b) => ({ id: b.personId, net: b.net })));
    return {
        balances: balances.map((b) => ({ personId: b.personId, paid: b.paid / 100, share: b.share / 100, sent: b.sent / 100, received: b.received / 100, net: b.net / 100 })),
        transfers: transfers.map((t) => ({ ...t, amount: t.amount / 100 })),
        unassigned,
        otherCurrency,
        total: total / 100,
    };
}

// payments that bring every net balance (cents, summing to zero) to zero. a group of people whose balances add
// up to zero among themselves can settle inside the group with one payment fewer than its size, so the fewest
// payments come from splitting everyone into as many such groups as possible: exact by trying every subset for up
// to EXACT_UP_TO people with a balance, which is any real trip; past that, a greedy pass (largest debt pays largest
// credit) that needs at most one payment fewer than the number of people
export const EXACT_UP_TO = 15;

export function fewestPayments(nets: { id: string; net: number }[]): Transfer[] {
    const open = nets.filter((n) => n.net !== 0);
    if (open.length <= EXACT_UP_TO) return groups(open).flatMap(greedy);
    return greedy(open);
}

// the largest number of zero-sum groups, by dynamic programming over subsets
function groups(people: { id: string; net: number }[]): { id: string; net: number }[][] {
    const n = people.length;
    if (n === 0) return [];
    const size = 1 << n;
    const sum = new Array<number>(size).fill(0);
    const best = new Array<number>(size).fill(0);
    for (let mask = 1; mask < size; mask++) {
        const low = mask & -mask;
        sum[mask] = sum[mask ^ low] + people[31 - Math.clz32(low)].net;
        let most = 0;
        for (let i = 0; i < n; i++) if (mask & (1 << i)) most = Math.max(most, best[mask ^ (1 << i)]);
        best[mask] = most + (sum[mask] === 0 ? 1 : 0);
    }
    // walk back to the order the people were added in; each time the running total returns to zero a group closes
    const order: number[] = [];
    let mask = size - 1;
    while (mask) {
        const want = best[mask] - (sum[mask] === 0 ? 1 : 0);
        let i = 0;
        while (!(mask & (1 << i)) || best[mask ^ (1 << i)] !== want) i++;
        order.push(i);
        mask ^= 1 << i;
    }
    order.reverse();
    const out: { id: string; net: number }[][] = [];
    let group: { id: string; net: number }[] = [];
    let running = 0;
    for (const i of order) {
        group.push(people[i]);
        running += people[i].net;
        if (running === 0) {
            out.push(group);
            group = [];
        }
    }
    if (group.length) out.push(group);
    return out;
}

// within one group: the one who owes most pays the one owed most, as much as settles one of them, until all are even
function greedy(people: { id: string; net: number }[]): Transfer[] {
    const owed = people.filter((p) => p.net > 0).map((p) => ({ ...p }));
    const owing = people.filter((p) => p.net < 0).map((p) => ({ ...p, net: -p.net }));
    const out: Transfer[] = [];
    while (owed.length && owing.length) {
        owed.sort((a, b) => b.net - a.net || a.id.localeCompare(b.id));
        owing.sort((a, b) => b.net - a.net || a.id.localeCompare(b.id));
        const to = owed[0];
        const from = owing[0];
        const amount = Math.min(to.net, from.net);
        out.push({ from: from.id, to: to.id, amount });
        to.net -= amount;
        from.net -= amount;
        if (!to.net) owed.shift();
        if (!from.net) owing.shift();
    }
    return out;
}
