import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followVersion, type FollowOptions } from "../lib/liveTrip";

// a fake push and page: the test drives connection, pushed versions, visibility and the stored version
function setup(over: Partial<FollowOptions> = {}) {
    const state = { stored: 1, visible: true, fetches: 0 };
    const seen: number[] = [];
    let push: ((v: number) => void) | undefined;
    let connect: ((c: boolean) => void) | undefined;
    let wake: (() => void) | undefined;
    const stop = followVersion({
        fetchVersion: async () => {
            state.fetches++;
            return state.stored;
        },
        listen: (onVersion, onConnected) => {
            push = onVersion;
            connect = onConnected;
            return () => {};
        },
        onVersion: (v) => seen.push(v),
        isVisible: () => state.visible,
        onWake: (w) => {
            wake = w;
            return () => {};
        },
        pollMs: 1000,
        safetyMs: 10_000,
        ...over,
    });
    return { state, seen, stop, push: (v: number) => push!(v), connect: (c: boolean) => connect!(c), wake: () => wake!() };
}

describe("followVersion", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("reports a pushed version once, and never an older one", () => {
        const t = setup();
        t.connect(true);
        t.push(3);
        t.push(3);
        t.push(2);
        t.push(4);
        expect(t.seen).toEqual([3, 4]);
    });

    it("checks often while the push is down", async () => {
        const t = setup();
        t.state.stored = 5;
        await vi.advanceTimersByTimeAsync(1000);
        expect(t.seen).toEqual([5]);
        t.state.stored = 6;
        await vi.advanceTimersByTimeAsync(1000);
        expect(t.seen).toEqual([5, 6]);
    });

    it("checks once on connecting, then only rarely", async () => {
        const t = setup();
        t.connect(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(t.state.fetches).toBe(1);
        await vi.advanceTimersByTimeAsync(9000);
        expect(t.state.fetches).toBe(1);
        await vi.advanceTimersByTimeAsync(1000);
        expect(t.state.fetches).toBe(2);
    });

    it("goes back to frequent checks when the push drops", async () => {
        const t = setup();
        t.connect(true);
        await vi.advanceTimersByTimeAsync(0);
        t.connect(false);
        t.state.stored = 7;
        await vi.advanceTimersByTimeAsync(1000);
        expect(t.seen).toContain(7);
    });

    it("skips checks while the page is hidden and checks when it comes back", async () => {
        const t = setup();
        t.state.visible = false;
        t.state.stored = 8;
        await vi.advanceTimersByTimeAsync(5000);
        expect(t.state.fetches).toBe(0);
        t.state.visible = true;
        t.wake();
        await vi.advanceTimersByTimeAsync(0);
        expect(t.seen).toEqual([8]);
    });

    it("stays quiet after stopping", async () => {
        const t = setup();
        t.stop();
        t.state.stored = 9;
        t.push(9);
        await vi.advanceTimersByTimeAsync(5000);
        expect(t.seen).toEqual([]);
        expect(t.state.fetches).toBe(0);
    });

    it("survives a failed check", async () => {
        let fail = true;
        const seen: number[] = [];
        followVersion({
            fetchVersion: () => (fail ? Promise.reject(new Error("offline")) : Promise.resolve(2)),
            listen: () => () => {},
            onVersion: (v) => seen.push(v),
            isVisible: () => true,
            onWake: () => () => {},
            pollMs: 1000,
        });
        await vi.advanceTimersByTimeAsync(1000);
        fail = false;
        await vi.advanceTimersByTimeAsync(1000);
        expect(seen).toEqual([2]);
    });
});
