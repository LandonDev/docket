// @vitest-environment jsdom
/** The open thread's own need, said first at the top of its pane, in the composer line's words with its act and Clear;
 *  while it is drawn there the composer line says none of it (`needTop`). */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: null as unknown,
  holds: false,
  ask: null as { words: string; ids: string[] } | null,
  own: null as "asks" | "failed" | "stopped" | null,
  go: vi.fn(),
  openChild: vi.fn(),
}));
vi.mock("../../lib/threads/agents", () => ({
  useSessionIfLoaded: () => h.session ?? undefined,
  useAskNeed: (id: string | null) => (id ? h.ask : null),
  useHoldsSend: (id: string | null) => !!id && h.holds,
  useOwnNeed: (id: string | null) => (id ? h.own : null),
}));
vi.mock("../../surfaces/transcript/goToCard", () => ({
  goToQuestion: (...args: unknown[]) => h.go("question", ...args),
  goToFailure: (...args: unknown[]) => h.go("failure", ...args),
}));
vi.mock("../../lib/subagentPort", () => ({ subagentPort: { openChild: h.openChild } }));
vi.mock("../../surfaces/agentDetailContext", () => ({ useOpenAgentDetail: () => null }));
vi.mock("../../surfaces/chunks", () => ({
  threadFinishChunk: { surface: () => () => null },
  workHeadChunk: {
    surface: (name: string) =>
      name === "HeldNeedSheet"
        ? ({ sessionId }: { sessionId: string }) => <span data-testid="sheet" data-session={sessionId} />
        : ({ sessionId, also }: { sessionId: string; also?: unknown[] }) => (
            <button data-need="held" data-session={sessionId} data-also={JSON.stringify(also ?? null)}>
              It waits on your send
            </button>
          ),
  },
}));

import { newSession, type Session } from "../../lib/session";
import { needLinePort, needTop } from "../../lib/threads/needLinePort";
import { NeedTop } from "./needTop";

beforeEach(() => {
  needLinePort.adds = {
    ownNeed: () => h.own,
    askQuiet: () => false,
    sendQuiet: () => false,
    Clear: ({ needs }) => <span data-testid="clear" data-needs={JSON.stringify(needs)} />,
  };
});
afterEach(() => {
  cleanup();
  needLinePort.adds = null;
  Object.assign(h, { session: null, holds: false, ask: null, own: null });
  h.go.mockClear();
  h.openChild.mockClear();
});

const top = (over: Partial<Session>, onOpen = vi.fn()) => {
  h.session = { ...newSession("box"), id: "chat", ...over } as Session;
  return render(<NeedTop sessionId="chat" onOpen={onOpen} />);
};
const rows = () => [...document.querySelectorAll("[data-need-top]")];
const clears = () => screen.queryAllByTestId("clear").map((c) => c.getAttribute("data-needs"));
const OWN = JSON.stringify([{ sessionId: "chat" }]);

describe("NeedTop", () => {
  it("draws nothing for a thread that needs nothing, or one not yet loaded, and holds the composer line only while drawn", () => {
    const { container, unmount } = top({ status: "idle" });
    expect(container.textContent).toBe("");
    expect(needTop.has("chat")).toBe(true);
    unmount();
    expect(needTop.has("chat")).toBe(false);
    h.session = null;
    const empty = render(<NeedTop sessionId="chat" onOpen={() => {}} />);
    expect(empty.container.textContent).toBe("");
    expect(needTop.has("chat")).toBe(false);
  });

  it("says its own question with Show, which looks for the card in the pane that draws the thread, and a Clear", () => {
    h.own = "asks";
    const pane = document.createElement("div");
    pane.setAttribute("data-session-drop", "chat");
    document.body.append(pane);
    top({ status: "waiting", statusDetail: "awaiting answer" });
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("It asked you a question");
    expect(clears()).toEqual([OWN]);
    fireEvent.click(screen.getByRole("button", { name: /show/i }));
    expect(h.go).toHaveBeenCalledWith("question", pane, expect.any(Boolean));
    pane.remove();
  });

  it("says its approval as an approval", () => {
    h.own = "asks";
    top({ status: "waiting", statusDetail: "Needs approval" });
    expect(rows()[0].textContent).toContain("It needs your approval");
  });

  it("says a failed turn with its reason and a Clear of its own need", () => {
    h.own = "failed";
    top({ status: "error", failure: { kind: "provider_error", summary: "The provider refused the request" } as Session["failure"] });
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("Failed");
    expect(rows()[0].textContent).toContain("The provider refused the request");
    expect(clears()).toEqual([OWN]);
  });

  it("says a stop in its own row with a Clear, and Resume stays with the composer", () => {
    h.own = "stopped";
    top({ status: "stopped", statusDetail: "The harness is gone" });
    expect(rows().map((r) => r.getAttribute("data-need-top"))).toEqual(["stopped"]);
    expect(rows()[0].textContent).toContain("Stopped");
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    expect(clears()).toEqual([OWN]);
  });

  it("says a stopped thread's waiting sends in a second row, each need with its own Clear", () => {
    h.own = "stopped";
    h.holds = true;
    top({ status: "stopped" });
    expect(rows().map((r) => r.getAttribute("data-need-top"))).toEqual(["stopped", ""]);
    const held = document.querySelector('[data-need="held"]');
    expect(held?.getAttribute("data-also")).toBe("[]");
    expect(screen.getByTestId("sheet").getAttribute("data-session")).toBe("chat");
  });

  it("says the tree's sends at rest, and an agent's ask with Open on the asking child", () => {
    h.holds = true;
    top({ status: "idle" });
    expect(rows()).toHaveLength(1);
    expect(document.querySelector('[data-need="held"]')?.getAttribute("data-session")).toBe("chat");
    cleanup();
    h.holds = false;
    h.ask = { words: "An agent has a question", ids: ["kid"] };
    const onOpen = vi.fn();
    top({ status: "running", busy: true, busySince: Date.now() }, onOpen);
    expect(rows()[0].textContent).toContain("An agent has a question");
    fireEvent.click(screen.getByRole("button", { name: /open/i }));
    expect(h.openChild).toHaveBeenCalledWith("kid", onOpen);
  });
});
