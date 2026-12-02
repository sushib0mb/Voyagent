import type { Category, Expense } from "@/lib/money";
import type { Payment } from "@/lib/store";
import { authedFetch } from "@/lib/supabase/browser";
import { readJson } from "./planClient";

// the browser's side of a trip's expenses (app/api/trips/[id]/expenses)

export interface ExpenseFields {
    amount: number;
    currency: string;
    category: Category;
    note: string | null;
    day: string | null;
    placeId: string | null;
    // how many travelers share it
    split: number;
    // who paid and who shares it (people on the trip); null shared means everyone
    paidBy: string | null;
    sharedWith: string[] | null;
}

const base = (tripId: string) => `/api/trips/${encodeURIComponent(tripId)}/expenses`;

// settle-up payments (app/api/trips/[id]/payments). listing answers 404 before migration 0006: no payments then
const payments = (tripId: string) => `/api/trips/${encodeURIComponent(tripId)}/payments`;

export async function listPayments(tripId: string): Promise<Payment[]> {
    return readJson<Payment[]>(await authedFetch(payments(tripId)));
}

export async function recordPayment(tripId: string, p: { from: string; to: string; amount: number; currency: string }): Promise<Payment> {
    return readJson<Payment>(await authedFetch(payments(tripId), { method: "POST", body: JSON.stringify(p) }));
}

export async function confirmPayment(tripId: string, id: string): Promise<Payment> {
    return readJson<Payment>(await authedFetch(`${payments(tripId)}/${id}`, { method: "PATCH" }));
}

export async function undoPayment(tripId: string, id: string): Promise<void> {
    const res = await authedFetch(`${payments(tripId)}/${id}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) await readJson(res);
}

export async function listExpenses(tripId: string): Promise<Expense[]> {
    return readJson<Expense[]>(await authedFetch(base(tripId)));
}

export async function addExpense(tripId: string, fields: ExpenseFields): Promise<Expense> {
    return readJson<Expense>(await authedFetch(base(tripId), { method: "POST", body: JSON.stringify(fields) }));
}

export async function updateExpense(tripId: string, id: string, fields: ExpenseFields): Promise<Expense> {
    return readJson<Expense>(await authedFetch(`${base(tripId)}/${id}`, { method: "PUT", body: JSON.stringify(fields) }));
}

export async function deleteExpense(tripId: string, id: string): Promise<void> {
    const res = await authedFetch(`${base(tripId)}/${id}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) await readJson(res);
}

export async function uploadReceipt(tripId: string, id: string, photo: Blob): Promise<Expense> {
    return readJson<Expense>(await authedFetch(`${base(tripId)}/${id}/receipt`, { method: "POST", body: photo, headers: { "Content-Type": photo.type } }));
}

export async function deleteReceipt(tripId: string, id: string): Promise<Expense> {
    return readJson<Expense>(await authedFetch(`${base(tripId)}/${id}/receipt`, { method: "DELETE" }));
}

// a phone photo is several MB: it is redrawn at most 1600 px on its long side as a JPEG, enough to read a
// receipt, before it is sent. a file the browser cannot draw (e.g. HEIC on some browsers) is refused here
export async function shrinkPhoto(file: File, longSide = 1600): Promise<Blob> {
    const bitmap = await createImageBitmap(file).catch(() => {
        throw new Error("this image type cannot be read here; use a JPEG, PNG or WebP photo");
    });
    const scale = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("the photo could not be prepared"))), "image/jpeg", 0.82));
}
