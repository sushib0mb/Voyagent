import type { TripFacts } from "@/lib/prepare";
import type { Invite, Member, TripHead } from "@/lib/store";
import type { Person } from "@/lib/settle";
import { authedFetch } from "@/lib/supabase/browser";
import { readJson } from "./planClient";

// the browser's side of sharing a trip: the people on it, invite links, members, and joining through a link

const trip = (id: string) => `/api/trips/${encodeURIComponent(id)}`;
const send = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

async function done(res: Response) {
    if (!res.ok) await readJson(res);
}

// the trip's title and the user's role on it, without the plan
export const tripHead = async (tripId: string) => readJson<TripHead>(await authedFetch(`${trip(tripId)}?only=head`));

// what the checklist and the next step need (lib/prepare.ts)
export const tripFacts = async (tripId: string) => readJson<TripFacts>(await authedFetch(`${trip(tripId)}?only=facts`));

// the owner's new name for the trip
export const renameTrip = async (tripId: string, title: string) => done(await authedFetch(trip(tripId), send("PATCH", { title })));

export const listPeople = async (tripId: string) => readJson<Person[]>(await authedFetch(`${trip(tripId)}/people`));
export const addPerson = async (tripId: string, name: string) => readJson<Person>(await authedFetch(`${trip(tripId)}/people`, send("POST", { name })));
export const renamePerson = async (tripId: string, personId: string, name: string) => done(await authedFetch(`${trip(tripId)}/people/${personId}`, send("PUT", { name })));
export const removePerson = async (tripId: string, personId: string) => done(await authedFetch(`${trip(tripId)}/people/${personId}`, send("DELETE")));

export const listInvites = async (tripId: string) => readJson<Invite[]>(await authedFetch(`${trip(tripId)}/invites`));
export const createInvite = async (tripId: string) => readJson<Invite & { token: string }>(await authedFetch(`${trip(tripId)}/invites`, send("POST")));
export const revokeInvite = async (tripId: string, inviteId: string) => done(await authedFetch(`${trip(tripId)}/invites/${inviteId}`, send("DELETE")));

export const listMembers = async (tripId: string) => readJson<Member[]>(await authedFetch(`${trip(tripId)}/members`));
export const removeMember = async (tripId: string, userId: string) => done(await authedFetch(`${trip(tripId)}/members/${userId}`, send("DELETE")));

export interface InvitePreview {
    title: string;
    destination: string;
    startDate: string;
    own: boolean;
    guest: boolean;
}

export const previewInvite = async (token: string) => readJson<InvitePreview>(await authedFetch("/api/join", send("POST", { token })));
export const acceptInvite = async (token: string, signal?: AbortSignal) => readJson<{ tripId: string }>(await authedFetch("/api/join", { ...send("POST", { token, accept: true }), signal }));

// the link to share: the token sits in the fragment, which browsers never send to a server or keep in its logs
export const inviteLink = (token: string) => `${window.location.origin}/join#${token}`;
