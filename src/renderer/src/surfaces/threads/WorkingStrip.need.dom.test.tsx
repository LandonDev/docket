// @vitest-environment jsdom
/** The strip's empty slot names a Work thread's waiting sends: at rest alone, never for a code thread. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const scope = vi.hoisted(() => ({ work: true }));
vi.mock("../../lib/workRow", () => ({ useWorkSession: () => scope.work }));
vi.mock("../chunks", () => ({
  threadFinishChunk: { surface: (name: string) => () => (name === "StripPast" ? <span data-testid="past" /> : null) },
  workHeadChunk: { surface: () => ({ sessionId, axis }: { sessionId: string; axis: string }) => <span data-held-need data-session={sessionId} data-axis={axis} /> },
}));

import { newSession, type Session } from "../../lib/session";
import { WorkingStrip } from "./WorkingStrip";

afterEach(cleanup);

const strip = (over: Partial<Session>) => render(<WorkingStrip session={{ ...newSession("box"), id: "chat", ...over } as Session} onStop={() => {}} onResume={() => {}} />);
const need = () => document.querySelector("[data-held-need]");

describe("WorkingStrip: a Work thread's waiting sends", () => {
  it("are named in the empty slot of a thread at rest, on the strip's glyph axis", () => {
    scope.work = true;
    strip({ status: "idle" });
    expect(need()?.getAttribute("data-session")).toBe("chat");
    expect(need()?.getAttribute("data-axis")).toContain("w-7");
    expect(document.querySelector("[data-strip-past]")).toBeNull();
  });

  it("stay out while a turn's own row holds the slot: working, paused, queued", () => {
    scope.work = true;
    for (const over of [{ status: "running", busy: true, busySince: Date.now() }, { status: "paused", frozenActiveElapsed: 1000 }, { status: "queued" }] as Partial<Session>[]) {
      strip(over);
      expect(need()).toBeNull();
      cleanup();
    }
  });

  it("are never asked for a code thread", () => {
    scope.work = false;
    strip({ status: "idle" });
    expect(need()).toBeNull();
  });

  it("share the row with a batch thread's past times, which give way in the styles", () => {
    scope.work = true;
    strip({ status: "done", masterId: "m" });
    const past = document.querySelector("[data-strip-past]")!;
    expect(past.querySelector('[data-testid="past"]')?.parentElement?.className).toContain("group-has-[[data-held-need]]/rest:hidden");
    expect(past.contains(need())).toBe(true);
  });
});
