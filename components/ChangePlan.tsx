"use client";

import { useEffect, useRef } from "react";
import { useLeaving } from "@/components/Unfold";

interface Props {
    open: boolean;
    onOpen: (open: boolean) => void;
    instruction: string;
    onInstruction: (text: string) => void;
    onSubmit: () => void;
    // the replan in progress, if any: the panel stays open and offers to stop it
    running: AbortController | null;
    busy: boolean;
    // what the planner has said so far
    log: string[];
}

// asking for a change: a button on the trip's head line opens a panel attached to it, floating over the page, so
// the timetable below never moves. Esc, Cancel or a click outside closes it, except while a replan runs
export default function ChangePlan({ open, onOpen, instruction, onInstruction, onSubmit, running, busy, log }: Props) {
    const box = useRef<HTMLDivElement>(null);
    const shown = open || !!running;

    useEffect(() => {
        if (!shown || running) return;
        const away = (e: PointerEvent) => {
            if (box.current && !box.current.contains(e.target as Node)) onOpen(false);
        };
        const esc = (e: KeyboardEvent) => e.key === "Escape" && onOpen(false);
        document.addEventListener("pointerdown", away);
        document.addEventListener("keydown", esc);
        return () => {
            document.removeEventListener("pointerdown", away);
            document.removeEventListener("keydown", esc);
        };
    }, [shown, running, onOpen]);

    // the panel stays for its closing animation
    const panel = useLeaving(shown);

    return (
        <div className="ask" ref={box}>
            <button type="button" className={`btn-ask${shown ? " is-on" : ""}`} aria-expanded={shown} aria-controls="ask-change" onClick={() => onOpen(!open)} disabled={!!running}>
                <svg viewBox="0 0 16 16" aria-hidden>
                    <path d="M10.5 2.5l3 3L6 13H3v-3z" />
                </svg>
                Change plan
            </button>
            {panel.mounted && (
                <div id="ask-change" className={`ask-panel${panel.leaving ? " is-leaving" : ""}`} role="dialog" aria-label="change the plan">
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            if (instruction.trim()) onSubmit();
                        }}
                    >
                        <label className="field-label" htmlFor="ask-input">
                            What should change?
                        </label>
                        <textarea
                            id="ask-input"
                            className="input"
                            rows={3}
                            placeholder="e.g. swap day 2 and 3, add a park on day 1, no museums on Sunday"
                            value={instruction}
                            onChange={(e) => onInstruction(e.target.value)}
                            onKeyDown={(e) => {
                                // Enter sends, Shift+Enter starts a new line
                                if (e.key === "Enter" && !e.shiftKey) {
                                    e.preventDefault();
                                    if (instruction.trim() && !busy) onSubmit();
                                }
                            }}
                            disabled={!!running}
                            autoFocus
                        />
                        <div className="ask-actions">
                            {running ? (
                                <button type="button" onClick={() => running.abort()}>
                                    Stop planning
                                </button>
                            ) : (
                                <button type="button" onClick={() => onOpen(false)}>
                                    Cancel
                                </button>
                            )}
                            <button type="submit" className="btn-primary" disabled={busy || !instruction.trim()}>
                                {running ? "Replanning…" : "Replan"}
                            </button>
                        </div>
                    </form>
                    {log.length > 0 && (
                        // stays scrolled to the newest line
                        <pre className="log" ref={(el) => el?.scrollTo(0, el.scrollHeight)}>
                            {log.join("\n")}
                        </pre>
                    )}
                </div>
            )}
        </div>
    );
}
