// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { Block, SteerStamp } from "../../lib/session";

const thread: { blocks: Block[] } = { blocks: [] };
const asked: (string | null | undefined)[] = [];
vi.mock("../../lib/tcserver/store", () => ({
  useSession: (id: string | null | undefined) => {
    asked.push(id);
    return id ? { id, blocks: thread.blocks } : undefined;
  },
}));

const { SteerWords } = await import("./SteerWords");
const { TranscriptSessionContext } = await import("../transcriptSession");

const T0 = new Date(2026, 11, 6, 21, 0, 0).getTime();
const user: Block = { id: "u", role: "user", text: "go" };
const gate: Block = { id: "g", role: "tool", text: "", ts: T0 - 252_000, tool: { name: "mcp__app__batch_gate", status: "running", kind: "other" } };
const mount = (stamp: SteerStamp) =>
  render(
    <TranscriptSessionContext.Provider value="s1">
      <SteerWords stamp={stamp} />
    </TranscriptSessionContext.Provider>,
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  asked.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SteerWords", () => {
  it("an unread steer behind the gate says so, with how long the gate has run, and the time ticks", () => {
    thread.blocks = [user, gate];
    const { container } = mount({ state: "sent", ts: T0 });
    expect(container.querySelector("[data-slot=morph-text]")!.textContent).toBe("Reads this after the gate");
    const clock = container.querySelector("[data-steer-clock]")!;
    expect(clock.textContent).toBe("4m 12s");
    expect(clock.className).toContain("tabular-nums");
    act(() => vi.advanceTimersByTime(3000));
    expect(container.querySelector("[data-steer-clock]")!.textContent).toBe("4m 15s");
  });

  it("with nothing in flight it is Sent alone, with no time", () => {
    thread.blocks = [user];
    const { container } = mount({ state: "sent", ts: T0 });
    expect(container.textContent).toBe("Sent");
  });

  it("behind his own card it says to answer it, and counts nothing", () => {
    thread.blocks = [user, { id: "q", role: "tool", text: "", tool: { status: "running", kind: "question" }, question: { questions: [] } as never }];
    const { container } = mount({ state: "sent", ts: T0 });
    expect(container.textContent).toBe("Answer the question above first");
  });

  it("a steer the model has read no longer reads the thread", () => {
    thread.blocks = [user, gate];
    const { container } = mount({ state: "received", how: "in-turn", ts: T0 });
    expect(container.textContent).toBe("Received");
    expect(asked.every((id) => id === null)).toBe(true);
  });
});
