import { demoAccounts, resetDemo } from "@/lib/demoSeed";
import { devBuild } from "@/lib/devClock";
import { passwordSession } from "@/lib/supabase/server";

// /demo's Start demo: resets the demo account's trips around the presenter's own date and hands back a session for
// it, so the browser is signed in as the demo traveler. one reset at a time; no claude
let running: Promise<unknown> | null = null;

// a reset writes a few dozen rows: about ten seconds
export const maxDuration = 120;

export async function POST(req: Request) {
    // never in production: it hands out a session for the demo account to whoever asks
    if (!devBuild) return new Response("not found", { status: 404 });
    const accounts = demoAccounts();
    if (!accounts) return Response.json({ error: "the demo is not set up on this server (DEMO_EMAIL and the rest, see DEMO.md)" }, { status: 503 });
    if (running) return Response.json({ error: "a demo is already starting; try again in a moment" }, { status: 429 });
    let today: unknown;
    try {
        ({ today } = (await req.json()) as { today?: unknown });
    } catch {
        // no body: today on the server
    }
    const date = typeof today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : new Date().toISOString().slice(0, 10);
    const work = resetDemo(date).then(() => passwordSession(accounts.you.email, accounts.you.password));
    running = work;
    try {
        return Response.json(await work);
    } catch (e) {
        return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    } finally {
        running = null;
    }
}
