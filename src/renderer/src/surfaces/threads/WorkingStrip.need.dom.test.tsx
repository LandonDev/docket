// @vitest-environment jsdom
/** The strip names what a thread needs from him whatever the slot holds: at rest a line with Open, in a turn's row a
 *  quiet button before the turn's actions. An agent's ask comes first, else the tree's waiting sends, for any scope. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  holds: true,
  ask: null as { words: string; ids: string[] } | null,
  own: null as "asks" | "failed" | "stopped" | null,
  bound: false,
  go: vi.fn(),
  detail: null as ((id: string) => void) | null,
  openChild: vi.fn(),
}));
vi.mock("../../lib/threads/agents", () => ({
  useAskNeed: (id: string | null) => (id ? h.ask : null),
  useHoldsSend: (id: string | null) => !!id && h.holds,
  // As the real hook: no layout bound, no own need (lib/threads/askNeedPort.dom.test.tsx holds that).
  useOwnNeed: (id: string | null) => (id && h.bound ? h.own : null),
}));
vi.mock("../transcript/goToCard", () => ({
  goToQuestion: (...args: unknown[]) => h.go("question", ...args),
  goToFailure: (...args: unknown[]) => h.go("failure", ...args),
}));
vi.mock("../../lib/subagentPort", () => ({ subagentPort: { openChild: h.openChild } }));
vi.mock("../agentDetailContext", () => ({ useOpenAgentDetail: () => h.detail }));
vi.mock("../chunks", () => ({
  threadFinishChunk: { surface: (name: string) => () => <span data-testid={name === "StripPast" ? "past" : "finish"} /> },
  workHeadChunk: {
    surface: (name: string) =>
      name === "HeldNeedSheet"
        ? ({ sessionId, openKey }: { sessionId: string; openKey: string | null }) => <span data-testid="sheet" data-session={sessionId} data-open={openKey ?? ""} />
        : ({ sessionId, axis, turn, onOpen, also }: { sessionId: string; axis: string; turn: boolean; onOpen: (key: string) => void; also?: unknown[] }) => (
            <button data-need="held" data-session={sessionId} data-axis={axis} data-turn={String(turn)} data-also={JSON.stringify(also ?? null)} onClick={() => onOpen("box:host:a")}>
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
  h.own = null;
  h.bound = false;
  h.go.mockClear();
  h.detail = null;
  h.openChild.mockClear();
});

const strip = (over: Partial<Session>, onOpenSession?: (id: string) => void) =>
  render(<WorkingStrip session={{ ...newSession("box"), id: "chat", ...over } as Session} onStop={() => {}} onResume={() => {}} onOpenSession={onOpenSession} />);
const need = () => document.querySelector("[data-need]");
/** One Docket's layout: its rows say Needs you and may clear it. The Clear here only shows what it was handed. */
const bind = () => {
  h.bound = true;
  needLinePort.adds = {
    ownNeed: () => h.own,
    askQuiet: () => false,
    sendQuiet: () => false,
    Clear: ({ needs, title }) => <span data-testid="clear" data-needs={JSON.stringify(needs)}>{title}</span>,
  };
};
const cleared = () => screen.queryByTestId("clear")?.getAttribute("data-needs") ?? null;
const OWN = JSON.stringify([{ sessionId: "chat" }]);
const TURNS: Partial<Session>[] = [{ status: "running", busy: true, busySince: Date.now() }, { status: "paused", frozenActiveElapsed: 1000 }, { status: "queued" }];

describe("WorkingStrip: what the thread needs from him", () => {
  it("says first that a sign-in waits on his card, with Show, and nothing once the ask ends", async () => {
    const { signInNeed } = await import("../../lib/threads/signInNeed");
    const show = vi.fn();
    signInNeed.show = show;
    signInNeed.set(["chat"]);
    h.ask = { words: "An agent needs approval", ids: ["kid"] };
    const view = strip({ status: "idle" });
    expect(screen.getByText("Sign-in waits")).toBeTruthy();
    expect(screen.queryByText("An agent needs approval")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the sign-in" }));
    expect(show).toHaveBeenCalledWith("chat");
    signInNeed.set([]);
    view.rerender(<WorkingStrip session={{ ...newSession("box"), id: "chat", status: "idle" } as Session} onStop={() => {}} onResume={() => {}} />);
    expect(screen.queryByText("Sign-in waits")).toBeNull();
    signInNeed.show = null;
  });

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

  it("hands the layout's Clear the agents that wait, in the slot's own row and after the need in a turn's", () => {
    bind();
    h.ask = { words: "An agent has a question", ids: ["kid", "other"] };
    strip({ status: "idle", title: "Report" });
    expect(need()?.textContent).toBe("Needs youAn agent has a questionReportOpen");
    expect(screen.getByTestId("clear").getAttribute("data-needs")).toBe(JSON.stringify([{ sessionId: "kid" }, { sessionId: "other" }]));
    cleanup();
    strip({ status: "running", busy: true, busySince: Date.now(), title: "Report" });
    expect(need()?.textContent).toBe("An agent has a question");
    const stop = screen.getByRole("button", { name: /stop/i });
    expect(need()!.nextElementSibling).toBe(screen.getByTestId("clear"));
    expect(screen.getByTestId("clear").compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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

describe("WorkingStrip: what the thread itself needs, where its rows say Needs you", () => {
  it("says its own question in the turn's row, goes to the card, and clears the thread's own need", () => {
    bind();
    h.holds = false;
    h.own = "asks";
    h.ask = { words: "An agent has a question", ids: ["kid"] };
    strip({ status: "waiting", statusDetail: "Waiting for your answer", title: "Report" });
    expect(document.querySelectorAll("[data-need]")).toHaveLength(1);
    expect(need()?.textContent).toBe("It asked you a question");
    expect(cleared()).toBe(OWN);
    fireEvent.click(screen.getByRole("button", { name: "Show what it waits on" }));
    expect(h.go).toHaveBeenCalledWith("question", need(), expect.any(Boolean));
    expect(h.openChild).not.toHaveBeenCalled();
  });

  it("says an approval as an approval", () => {
    bind();
    h.holds = false;
    h.own = "asks";
    strip({ status: "waiting", statusDetail: "Needs approval" });
    expect(need()?.textContent).toBe("It needs your approval");
  });

  it("names the card its transcript holds when the host's record of the wait says neither", () => {
    bind();
    h.holds = false;
    h.own = "asks";
    const block = (over: object) => ({ id: "b", kind: "tool", ...over }) as unknown as Session["blocks"][number];
    strip({ status: "waiting", blocks: [block({ question: { questions: [] }, tool: { status: "waiting" } })] });
    expect(need()?.textContent).toBe("It asked you a question");
    cleanup();
    strip({ status: "waiting", blocks: [block({ approval: { requestId: "r" } })] });
    expect(need()?.textContent).toBe("It needs your approval");
    cleanup();
    // The card wins over the record's word: an answered question and an open approval is an approval.
    strip({ status: "waiting", statusDetail: "awaiting answer", blocks: [block({ approval: { requestId: "r" } })] });
    expect(need()?.textContent).toBe("It needs your approval");
    cleanup();
    strip({ status: "waiting", blocks: [block({ question: { questions: [], answers: {} } }), block({ approval: { requestId: "r", decided: "allow" } })] });
    expect(need()?.textContent).toBe("It waits on you");
  });

  it("says a failed turn with its reason in the empty slot, with Show for the failure and a Clear", () => {
    bind();
    h.holds = false;
    h.own = "failed";
    strip({ status: "error", failure: { kind: "provider_error", summary: "The provider refused the request" } as Session["failure"], title: "Report" });
    expect(need()?.getAttribute("data-need")).toBe("ended");
    expect(need()?.closest(".group\\/rest")).not.toBeNull();
    expect(need()?.textContent).toContain("Failed");
    expect(need()?.textContent).toContain("The provider refused the request");
    expect(cleared()).toBe(OWN);
    fireEvent.click(screen.getByRole("button", { name: "Show the failure" }));
    expect(h.go).toHaveBeenCalledWith("failure", expect.any(HTMLElement), expect.any(Boolean));
    expect(screen.getByRole("button", { name: "Show the failure" }).textContent).toBe("Show");
  });

  it("says a failed start with no rows as its reason and a Clear, with no Show: there is no card to go to", () => {
    bind();
    h.holds = false;
    h.own = "failed";
    render(
      <WorkingStrip
        session={{ ...newSession("box"), id: "chat", status: "error", failure: { kind: "provider_error", summary: "The provider refused the request" } as Session["failure"] } as Session}
        onStop={() => {}}
        onResume={() => {}}
        bare
      />,
    );
    expect(need()?.textContent).toContain("The provider refused the request");
    expect(cleared()).toBe(OWN);
    expect(screen.queryByRole("button", { name: "Show the failure" })).toBeNull();
  });

  it("names a failed turn before an agent's ask and before the sends, and clears the failure alone", () => {
    bind();
    h.own = "failed";
    h.ask = { words: "An agent has a question", ids: ["kid"] };
    strip({ status: "error" });
    expect(document.querySelectorAll("[data-need]")).toHaveLength(1);
    expect(need()?.getAttribute("data-need")).toBe("ended");
    expect(cleared()).toBe(OWN);
  });

  it("gives a stopped thread one Clear beside Resume: for the stop, and for whatever else the row names", () => {
    bind();
    h.holds = false;
    h.own = "stopped";
    strip({ status: "stopped", title: "Report" });
    expect(need()).toBeNull();
    const resume = screen.getByRole("button", { name: "Resume" });
    expect(screen.getByTestId("clear").parentElement).toBe(resume.parentElement);
    expect(cleared()).toBe(OWN);
    cleanup();
    h.ask = { words: "An agent has a question", ids: ["kid"] };
    strip({ status: "stopped" });
    expect(screen.getAllByTestId("clear")).toHaveLength(1);
    expect(cleared()).toBe(JSON.stringify([{ sessionId: "chat" }, { sessionId: "kid" }]));
    cleanup();
    h.ask = null;
    h.holds = true;
    strip({ status: "stopped" });
    expect(screen.queryByTestId("clear")).toBeNull();
    expect(need()?.getAttribute("data-also")).toBe(OWN);
  });

  it("names no own need the strip does not draw: the record can run a push ahead of the state", () => {
    bind();
    h.holds = false;
    for (const [own, status] of [["failed", "running"], ["stopped", "idle"], ["asks", "idle"], ["failed", "stopped"]] as const) {
      h.own = own;
      strip({ status, busy: status === "running", busySince: Date.now() });
      expect(need()).toBeNull();
      expect(screen.queryByTestId("clear")).toBeNull();
      cleanup();
    }
  });

  it("draws none of it in the old app: a failed or stopped thread's strip is as it was", () => {
    h.holds = false;
    h.own = "failed";
    strip({ status: "error" });
    expect(need()).toBeNull();
    expect(document.querySelector(".group\\/rest")).toBeNull();
    cleanup();
    h.own = "stopped";
    strip({ status: "stopped" });
    expect(need()).toBeNull();
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
  });
});

describe("WorkingStrip: while the top of the pane says the need", () => {
  it("says none of it, at rest or in a turn's row, and says it again once the top lets go", async () => {
    const { needTop } = await import("../../lib/threads/needLinePort");
    const { act } = await import("@testing-library/react");
    bind();
    const release = needTop.hold("chat");
    strip({ status: "idle" });
    expect(need()).toBeNull();
    expect(screen.queryByTestId("sheet")).toBeNull();
    cleanup();
    strip({ status: "running", busy: true, busySince: Date.now() });
    expect(need()).toBeNull();
    expect(screen.getByRole("button", { name: /stop/i })).toBeTruthy();
    cleanup();
    h.holds = false;
    h.own = "failed";
    strip({ status: "error", failure: { kind: "provider_error", summary: "The provider refused the request" } as Session["failure"] });
    expect(need()).toBeNull();
    expect(screen.queryByTestId("clear")).toBeNull();
    act(release);
    expect(need()?.getAttribute("data-need")).toBe("ended");
  });

  it("keeps a stop's Resume and gives its words to the top; a cleared stop keeps its words here", async () => {
    const { needTop } = await import("../../lib/threads/needLinePort");
    bind();
    h.holds = false;
    h.own = "stopped";
    const release = needTop.hold("chat");
    strip({ status: "stopped", statusDetail: "The harness is gone", title: "Report" });
    // Resume names its thread for a screen reader; the stop is heard once, from the top, never from here.
    expect(screen.getByRole("button", { name: "Resume Report" })).toBeTruthy();
    expect(document.querySelector('[data-slot="status-mark"]')).toBeNull();
    expect(document.querySelector('.sr-only[aria-live="polite"]')?.textContent).toBe("");
    expect(screen.queryByTestId("clear")).toBeNull();
    cleanup();
    h.own = null;
    strip({ status: "stopped", statusDetail: "The harness is gone" });
    expect(document.querySelector('[data-slot="status-mark"]')?.textContent).toContain("The harness is gone");
    expect(document.querySelector('.sr-only[aria-live="polite"]')?.textContent).toBe("Stopped");
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    release();
  });
});
