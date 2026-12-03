import { chooseKey, readUserKey, redact, serverKeys } from "@/lib/apiKey";
import { admit, errorResponse } from "@/lib/auth";
import { planLimiter } from "@/lib/limits";
import { demoRequest, requestToday } from "@/lib/devClock";
import { CHANGE_REPLAY_MS, matchesDemo, matchesDemoChange, REPLAY_MS } from "@/lib/demo";
import { runPlanner } from "@/lib/planner";
import { plannerProfile } from "@/lib/travelerProfile";
import type { Intake, Prior, StreamEvent } from "@/lib/types";

// a run calls the model and real transit for every leg: up to 5 minutes, the most a Vercel
// Hobby function may run. on a paid plan this can go up to 800
export const maxDuration = 300;

interface Body {
    intake: Intake;
    prior?: Prior;
}

// streams newline-delimited json events while the agent works. every run belongs to a signed-in user (guests
// included) and counts against that user's limit
export async function POST(req: Request) {
    let release: () => void;
    let userId: string;
    try {
        let user;
        ({ release, user } = await admit(planLimiter, req));
        userId = user.id;
    } catch (e) {
        return errorResponse(e);
    }

    let body: Body;
    try {
        body = (await req.json()) as Body;
    } catch {
        release();
        return Response.json({ error: "the request body is not json" }, { status: 400 });
    }

    // the class demo's trip, typed into the form, and its Change plan once the recorded hotel is picked: the
    // recorded run played back, whatever change was typed. no claude and no key needed
    const demo = !demoRequest(req) ? null : body.prior ? (matchesDemoChange(body.intake, body.prior) ? "change" : null) : matchesDemo(body.intake) ? "plan" : null;
    if (demo) {
        const { recordings, replayStream } = await import("@/lib/demoReplay");
        const total = demo === "change" ? CHANGE_REPLAY_MS : REPLAY_MS;
        const stream = replayStream(req.signal, recordings[demo], total);
        let held = true;
        const free = () => {
            if (!held) return;
            held = false;
            release();
        };
        req.signal.addEventListener("abort", free, { once: true });
        setTimeout(free, total + 1000);
        return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
    }

    // whose api key pays for this run; the user's key is only ever held for this request
    const sent = readUserKey(req);
    const key = sent === undefined ? null : chooseKey(sent, serverKeys());
    if (!key?.ok) {
        release();
        if (!key) return Response.json({ error: "the API key sent with this request is not valid; save it again on the Account page" }, { status: 400 });
        return Response.json({ error: key.reason }, { status: key.status });
    }

    // stops the run, and the tokens it spends, when the traveler leaves or the connection drops
    const abort = new AbortController();
    const stop = () => abort.abort();
    req.signal.addEventListener("abort", stop, { once: true });

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
        async start(controller) {
            const emit = (e: StreamEvent) => {
                if (abort.signal.aborted) return;
                if (e.type !== "result") e = { ...e, msg: redact(e.msg, key.userKey) };
                try {
                    controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
                } catch {
                    // the reader is gone
                    abort.abort();
                }
            };
            try {
                // a new trip starts from what the traveler's earlier trips show; a revision is about this trip only
                const profile = body.prior ? "" : await plannerProfile(userId, body.intake, { today: requestToday(req) });
                await runPlanner(body.intake, emit, body.prior, abort.signal, key.userKey, profile);
            } catch (e) {
                if (!abort.signal.aborted) emit({ type: "error", msg: e instanceof Error ? e.message : String(e) });
            } finally {
                release();
                req.signal.removeEventListener("abort", stop);
                try {
                    controller.close();
                } catch {
                    // already closed by a cancel
                }
            }
        },
        cancel() {
            abort.abort();
        },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
