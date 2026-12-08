// @vitest-environment jsdom
/**
 * A master's chat folds its threads' reports to one line: the line stands between the answer to the person's message
 * and the master's newest words, a press opens the rows it stands for, the choice is remembered, and a thread that is
 * no master folds nothing.
 */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../lib/session";
import type { SessionMeta } from "../lib/tcserver/types";

vi.mock("../lib/highlight", () => ({ highlightCode: () => Promise.resolve(null) }));
vi.mock("../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("@renderer/lib/motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@renderer/lib/motion")>()),
  useReducedMotion: () => true,
  reducedMotion: () => true,
}));
vi.mock("./transcript/ActionGroup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./transcript/ActionGroup")>()),
  ActionGroup: ({ blocks }: { blocks: Block[] }) => <div data-group={blocks[0]!.id} />,
}));

(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
(globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Object.defineProperty(HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return this.classList.contains("agent-transcript") ? 2000 : 0;
  },
});

// A pane wide enough for the message list in its gutter.
Object.defineProperty(HTMLElement.prototype, "clientWidth", {
  configurable: true,
  get(this: HTMLElement) {
    return this.classList.contains("agent-transcript") ? 1400 : 0;
  },
});

import { sessionStore } from "../lib/tcserver/store";
import { pendingTranscriptJump, requestTranscriptJump } from "../lib/transcriptJump";
import { AgentTranscript } from "./AgentTranscript";

const meta = (id: string, isMaster: boolean) =>
  ({ id, title: id, status: "idle", environmentId: "local", parentId: null, projectId: null, workspaceId: null, updatedAt: 1, isMaster }) as unknown as SessionMeta;

let n = 0;
const report = (title: string, status = "idle"): Block => ({ id: `r${n++}`, role: "system", text: `Agent ${title}: ${status}`, agent: { id: `c-${title}`, title, status } });
const said = (text: string): Block => ({ id: `a${n++}`, role: "assistant", text, seq: 100 + n });
const chat = (): Block[] => [
  { id: "u0", role: "user", text: "Land the batch", seq: 1 },
  said("On it."),
  report("Rail"),
  said("Rail is in."),
  report("Board", "error"),
  said("Board failed its gate."),
  report("Docs"),
  said("All three are in; one failed."),
];

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("a master's thread reports", () => {
  it("read as one line with how many failed, between the answer and the master's newest words", () => {
    sessionStore.adopt(meta("m1", true));
    const { container } = render(<AgentTranscript sessionId="m1" blocks={chat()} visible />);
    const fold = container.querySelector("[data-report-fold]")!;
    expect(fold.textContent).toContain("3 reports from threads");
    expect(fold.querySelector("[aria-label='1 failed']")).not.toBeNull();
    expect(fold.querySelector("button")!.getAttribute("aria-expanded")).toBe("false");
    const text = container.textContent ?? "";
    expect(text).toContain("On it.");
    expect(text).toContain("All three are in; one failed.");
    expect(text).not.toContain("Rail is in.");
    expect(container.querySelectorAll("[data-group]")).toHaveLength(0);
  });

  it("a press opens the rows it stands for, and a second closes them", () => {
    sessionStore.adopt(meta("m2", true));
    const { container } = render(<AgentTranscript sessionId="m2" blocks={chat()} visible />);
    const line = () => container.querySelector<HTMLButtonElement>("[data-report-fold] button")!;
    act(() => {
      fireEvent.click(line());
    });
    expect(line().getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Rail is in.");
    expect(container.querySelectorAll("[data-group]")).toHaveLength(3);
    act(() => {
      fireEvent.click(line());
    });
    expect(line().getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain("Rail is in.");
  });

  it("is remembered: a transcript mounted again draws the fold as a hand left it", () => {
    sessionStore.adopt(meta("m3", true));
    const blocks = chat();
    const first = render(<AgentTranscript sessionId="m3" blocks={blocks} visible />);
    act(() => {
      fireEvent.click(first.container.querySelector<HTMLButtonElement>("[data-report-fold] button")!);
    });
    first.unmount();
    const { container } = render(<AgentTranscript sessionId="m3" blocks={blocks} visible />);
    expect(container.querySelector("[data-report-fold] button")!.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Rail is in.");
  });

  it("a jump to a row inside the closed fold opens it and lands on that row, not on the fold's line", () => {
    sessionStore.adopt(meta("m4", true));
    const blocks = chat();
    const hit = blocks.find((block) => block.text === "Rail is in.")!;
    const { container } = render(<AgentTranscript sessionId="m4" blocks={blocks} visible />);
    act(() => requestTranscriptJump("m4", hit.seq!));
    expect(container.querySelector("[data-report-fold] button")!.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(`[data-row="${hit.id}"]`)).not.toBeNull();
    expect(pendingTranscriptJump("m4")).toBeNull();
  });

  it("a thread that is no master folds nothing", () => {
    sessionStore.adopt(meta("t1", false));
    const { container } = render(<AgentTranscript sessionId="t1" blocks={chat()} visible />);
    expect(container.querySelector("[data-report-fold]")).toBeNull();
    expect(container.textContent).toContain("Rail is in.");
  });
});

describe("the left list of his messages", () => {
  const two = (): Block[] => [
    { id: "u0", role: "user", text: "Land the batch", seq: 1 },
    said("On it."),
    { id: "u1", role: "user", text: "And the docs?", seq: 5 },
    said("The docs are in."),
  ];

  it("is not drawn in a master thread, whose board already lists them with their times", () => {
    sessionStore.adopt(meta("m-list", true));
    const { container } = render(<AgentTranscript sessionId="m-list" blocks={two()} visible />);
    expect(container.textContent).toContain("And the docs?");
    expect(container.querySelector("[data-transcript-outline]")).toBeNull();
  });

  it("is drawn in every other thread as before", () => {
    sessionStore.adopt(meta("t-list", false));
    const { container } = render(<AgentTranscript sessionId="t-list" blocks={two()} visible />);
    expect(container.querySelector("[data-transcript-outline]")).not.toBeNull();
  });
});
