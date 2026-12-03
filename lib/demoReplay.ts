import change from "./demoChange.json";
import plan from "./demoTokyo.json";
import { replayTimes } from "./demo";
import type { StreamEvent } from "./types";

type Recording = { events: { at: number; e: StreamEvent }[] };

// the demo trip's plan (npm run demo:record) and its Change plan (npm run demo:change)
export const recordings = { plan: plan as unknown as Recording, change: change as unknown as Recording };

// a recorded run played back as the planner's own stream, in `total` ms instead of minutes, with no claude call.
// /api/plan uses it in development and demo mode only
export function replayStream(signal: AbortSignal, recording: Recording, total: number): ReadableStream<Uint8Array> {
    const events = recording.events;
    const times = replayTimes(events.map((x) => x.at), total);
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
