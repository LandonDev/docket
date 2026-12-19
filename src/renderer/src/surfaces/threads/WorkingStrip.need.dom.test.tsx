// @vitest-environment jsdom
/** The strip names what a thread needs from him whatever the slot holds: at rest a line with Open, in a turn's row a
 *  quiet button before the turn's actions. An agent's ask comes first, else the tree's waiting sends, for any scope. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  holds: true,
  ask: null as { words: string; ids: string[] } | null,
  detail: null as ((id: string) => void) | null,
  openChild: vi.fn(),
}));
vi.mock("../../lib/threads/agents", () => ({
  useAskNeed: (id: string | null) => (id ? h.ask : null),
  useHoldsSend: (id: string | null) => !!id && h.holds,
}));
vi.mock("../../lib/subagentPort", () => ({ subagentPort: { openChild: h.openChild } }));
vi.mock("../agentDetailContext", () => ({ useOpenAgentDetail: () => h.detail }));
vi.mock("../chunks", () => ({
  threadFinishChunk: { surface: (name: string) => () => <span data-testid={name === "StripPast" ? "past" : "finish"} /> },
  workHeadChunk: {
    surface: (name: string) =>
      name === "HeldNeedSheet"
        ? ({ sessionId, openKey }: { sessionId: string; openKey: string | null }) => <span data-testid="sheet" data-session={sessionId} data-open={openKey ?? ""} />
        : ({ sessionId, axis, turn, onOpen }: { sessionId: string; axis: string; turn: boolean; onOpen: (key: string) => void }) => (
            <button data-need="held" data-session={sessionId} data-axis={axis} data-turn={String(turn)} onClick={() => onOpen("box:host:a")}>
              sends
            </button>
          ),
  },
}));

import { newSession, type Session } from "../../lib/session";
import { needLinePort } from "../../lib/threads/needLinePort";
import { WorkingStrip } from "./WorkingStrip";

afterEach(() => {
  cleanup();
  needLinePort.adds = null;
  h.holds = true;
  h.ask = null;
  h.detail = null;
  h.openChild.mockClear();
});

const strip = (over: Partial<Session>, onOpenSession?: (id: string) => void) =>
  render(<WorkingStrip session={{ ...newSession("box"), id: "chat", ...over } as Session} onStop={() => {}} onResume={() => {}} onOpenSession={onOpenSession} />);
const need = () => document.querySelector("[data-need]");
const TURNS: Partial<Session>[] = [{ status: "running", busy: true, busySince: Date.now() }, { status: "paused", frozenActiveElapsed: 1000 }, { status: "queued" }];

describe("WorkingStrip: what the thread needs from him", () => {
  it("names the tree's waiting sends in the empty slot of a thread at rest, on the strip's glyph axis", () => {
    strip({ status: "idle" });
    expect(need()?.getAttribute("data-session")).toBe("chat");
    expect(need()?.getAttribute("data-turn")).toBe("false");
    expect(need()?.getAttribute("data-axis")).toContain("w-7");
    expect(need()?.closest(".group\\/rest")).not.toBeNull();
    expect(document.querySelector("[data-strip-past]")).toBeNull();
  });

  it("keeps the need in reach while a turn's row holds the slot: working, paused, queued", () => {
    for (const over of TURNS) {
      strip(over);
      expect(need()?.getAttribute("data-turn")).toBe("true");
      expect(need()?.closest(".group\\/rest")).toBeNull();
      cleanup();
    }
  });

  it("puts the need before Stop, and lets the expected finish give it the room when the strip is narrow", () => {
    strip({ status: "running", busy: true, busySince: Date.now() - 5000 });
    const stop = screen.getByRole("button", { name: /stop/i });
    expect(need()!.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(need()!.parentElement).toBe(stop.parentElement);
    expect(screen.getByTestId("finish").parentElement?.className).toContain("group-has-[[data-need]]/turn:@max-[36rem]/working:hidden");
    expect(need()!.closest(".group\\/turn")).not.toBeNull();
  });

  it("asks for a code thread's sends too, and loads nothing of Work for a thread whose tree holds no send", () => {
    strip({ status: "idle", scope: undefined });
    expect(need()).not.toBeNull();
    cleanup();
    h.holds = false;
    strip({ status: "idle" });
    expect(need()).toBeNull();
    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(document.querySelector(".group\\/rest")).toBeNull();
  });

  it("holds the sheet's open item itself, through a turn starting under it", () => {
    const view = strip({ status: "idle" });
    expect(screen.getByTestId("sheet").getAttribute("data-open")).toBe("");
    fireEvent.click(need()!);
    expect(screen.getByTestId("sheet").getAttribute("data-open")).toBe("box:host:a");
    view.rerender(<WorkingStrip session={{ ...newSession("box"), id: "chat", status: "running", busy: true, busySince: Date.now() } as Session} onStop={() => {}} onResume={() => {}} />);
    expect(screen.getByTestId("sheet").getAttribute("data-open")).toBe("box:host:a");
  });

  it("shares the rest row with a batch thread's past times, which give way in the styles", () => {
    strip({ status: "done", masterId: "m" });
    const past = document.querySelector("[data-strip-past]")!;
    expect(past.querySelector('[data-testid="past"]')?.parentElement?.className).toContain("group-has-[[data-need]]/rest:hidden");
    expect(past.contains(need())).toBe(true);
  });
});

describe("WorkingStrip: an agent that waits on him", () => {
  it("is said before any send, at rest with Open and in a turn's row as one button", () => {
    h.ask = { words: "An agent has a question", ids: ["kid", "other"] };
    strip({ status: "idle" });
    expect(need()?.getAttribute("data-need")).toBe("asks");
    expect(need()?.textContent).toBe("An agent has a questionOpen");
    expect(document.querySelectorAll("[data-need]")).toHaveLength(1);
    cleanup();
    strip({ status: "running", busy: true, busySince: Date.now() });
    expect(need()?.tagName).toBe("BUTTON");
    expect(need()?.textContent).toBe("An agent has a question");
    expect(need()?.getAttribute("aria-label")).toBe("Open the agent that waits");
  });

  it("hands the layout's Clear the agents that wait, in the slot's own row and never beside Stop", () => {
    needLinePort.adds = {
      askQuiet: () => false,
      sendQuiet: () => false,
      Clear: ({ needs, title }) => <span data-testid="clear" data-needs={JSON.stringify(needs)}>{title}</span>,
    };
    h.ask = { words: "An agent has a question", ids: ["kid", "other"] };
    strip({ status: "idle", title: "Report" });
    expect(need()?.textContent).toBe("An agent has a questionReportOpen");
    expect(screen.getByTestId("clear").getAttribute("data-needs")).toBe(JSON.stringify([{ sessionId: "kid" }, { sessionId: "other" }]));
    cleanup();
    strip({ status: "running", busy: true, busySince: Date.now(), title: "Report" });
    expect(need()?.textContent).toBe("An agent has a question");
    expect(screen.queryByTestId("clear")).toBeNull();
  });

  it("is said with no send in the Outbox", () => {
    h.holds = false;
    h.ask = { words: "An agent needs approval", ids: ["kid"] };
    strip({ status: "idle" });
    expect(need()?.textContent).toBe("An agent needs approvalOpen");
  });

  it("opens the first agent that waits: in the view that places agents, else its own thread", () => {
    h.ask = { words: "2 agents are waiting", ids: ["kid", "other"] };
    const open = vi.fn();
    strip({ status: "idle" }, open);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent that waits" }));
    expect(h.openChild).toHaveBeenLastCalledWith("kid", open);
    cleanup();
    const detail = vi.fn();
    h.detail = detail;
    strip({ status: "idle" }, open);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent that waits" }));
    expect(h.openChild).toHaveBeenLastCalledWith("kid", detail);
  });
});
