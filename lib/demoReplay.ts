import recording from "./demoTokyo.json";
import { replayTimes } from "./demo";
import type { StreamEvent } from "./types";

// the recorded demo plan (npm run demo:record) played back as the planner's own stream, in REPLAY_MS instead of
// minutes, with no claude call. /api/plan uses it in development and the demo build only
export function replayStream(signal: AbortSignal): ReadableStream<Uint8Array> {
    const events = (recording as unknown as { events: { at: number; e: StreamEvent }[] }).events;
    const times = replayTimes(events.map((x) => x.at));
    const encoder = new TextEncoder();
    const timers: ReturnType<typeof setTimeout>[] = [];
    const stop = () => timers.forEach(clearTimeout);
    return new ReadableStream({
        start(controller) {
            signal.addEventListener("abort", stop, { once: true });
            events.forEach(({ e }, i) =>
                timers.push(
                    setTimeout(() => {
                        try {
                            controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
                            if (i === events.length - 1) controller.close();
                        } catch {
                            stop();
                        }
                    }, times[i]),
                ),
            );
        },
        cancel: stop,
    });
}
