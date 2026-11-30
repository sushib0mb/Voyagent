import { runAgent } from "@/lib/agent";
import { chooseKey, readUserKey, redact, serverKeys } from "@/lib/apiKey";
import { admit, errorResponse } from "@/lib/auth";
import { planLimiter } from "@/lib/limits";
import { runPlanner } from "@/lib/planner";
import type { Intake, Prior, StreamEvent } from "@/lib/types";

interface Body {
    intake: Intake;
    prior?: Prior;
    // "scheduler" is the agent picks, scheduler arranges flow; "agent" is the older flow where the agent writes every day
    planner?: "scheduler" | "agent";
}

// streams newline-delimited json events while the agent works. every run belongs to a signed-in user (guests
// included) and counts against that user's limit
export async function POST(req: Request) {
    let release: () => void;
    try {
        ({ release } = await admit(planLimiter, req));
    } catch (e) {
        return errorResponse(e);
    }

    // whose api key pays for this run; the user's key is only ever held for this request
    const sent = readUserKey(req);
    const key = sent === undefined ? null : chooseKey(sent, serverKeys());
    if (!key?.ok) {
        release();
        if (!key) return Response.json({ error: "the API key sent with this request is not valid; save it again on the Account page" }, { status: 400 });
        return Response.json({ error: key.reason }, { status: key.status });
    }

    let body: Body;
    try {
        body = (await req.json()) as Body;
    } catch {
        release();
        return Response.json({ error: "the request body is not json" }, { status: 400 });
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
                const run = body.planner === "agent" ? runAgent : runPlanner;
                await run(body.intake, emit, body.prior, abort.signal, key.userKey);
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
