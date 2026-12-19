// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoadState, Session } from "../lib/session";
import type React from "react";

const { retryLoad, block, store } = vi.hoisted(() => ({
  retryLoad: vi.fn(),
  block: { degraded: null as unknown, name: "box", text: null as string | null },
  /** What the store says of the thread: a draft (no meta), or one its host holds; `work` stamps its row Work. */
  store: { draft: true, work: false },
}));
vi.mock("../lib/tcserver/store", () => ({
  sessionStore: { retryLoad, isDraft: () => store.draft, isProvisional: () => false, subscribe: () => () => {}, get: () => undefined },
  useSessionMetaValue: (_id: string, read: (meta: { scope?: string }) => unknown) => read(store.work ? { scope: "work" } : {}),
  useQueue: () => [],
}));
vi.mock("../chrome/ConnectionLine", () => ({ useEnvironmentBlock: () => block, ConnectionLine: () => null }));
vi.mock("../chrome/Composer", () => ({ Composer: () => <div data-testid="composer" /> }));
vi.mock("../chrome/MacBridgeCards", () => ({ MacBridgeThreadCards: () => null }));
vi.mock("../lib/macBridge", () => ({ useMacBridgeRequests: () => [] }));
vi.mock("../chrome/AppshotFlyIn", () => ({ AppshotFlyIn: () => null }));
vi.mock("../lib/appshots", () => ({ noteActiveSession: () => {} }));
vi.mock("../chrome/MessageQueue", () => ({ MessageQueue: () => null, visibleQueue: (items: unknown[]) => items }));
vi.mock("../chrome/SessionReview", () => ({ SessionReview: () => null }));
vi.mock("../lib/recents", () => ({ looksLikeProject: () => true }));
vi.mock("./AgentTranscript", () => ({ AgentTranscript: () => null }));
// Every chunk the pane warms is a stub, whichever ones it names: a new
// chunk import never leaves this suite red.
vi.mock("./chunks", () => new Proxy({}, { has: (_target, key) => key !== "then", get: (_target, key) => (key === "then" ? undefined : { surface: () => () => null }) }));
vi.mock("../lib/lazyChunk", async (importOriginal) => ({ ...(await importOriginal<typeof import("../lib/lazyChunk")>()), preloadWhenIdle: () => {} }));
vi.mock("./EmptySession", () => ({ EmptySession: () => <div data-testid="empty-session" /> }));
vi.mock("./threads/ThreadView", () => ({
  ThreadView: ({ quiet }: { quiet?: React.ReactNode }) => <div data-testid="thread-view">{quiet}</div>,
}));
vi.mock("./threads/WorkingStrip", () => ({ WorkingStrip: ({ bare }: { bare?: boolean }) => <div data-testid="strip" data-bare={String(!!bare)} /> }));
/** The thread's own need by its row's rule: null in the old app. */
const own = vi.hoisted(() => ({ need: null as "asks" | "failed" | "stopped" | null, asked: [] as (string | null)[] }));
vi.mock("../lib/threads/agents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/threads/agents")>()),
  useOwnNeed: (id: string | null) => (own.asked.push(id), id ? own.need : null),
}));
const focus = vi.hoisted(() => ({ pane: [] as string[] }));
vi.mock("../lib/tcserver/commands", () => ({ focusSignal: { pane: (environmentId: string, id: string) => void focus.pane.push(`${environmentId} ${id}`), left: () => {} } }));
vi.mock("../lib/preconnect", () => ({ askPreconnect: () => {}, idleForPreconnect: () => false }));
vi.mock("../lib/notes", () => ({ createNote: () => {}, noteTitle: () => "" }));

import { PANE_FADE, SessionPane, loadLineText } from "./SessionPane";
import { markKeyNav, resetKeyNav } from "../lib/navByKey";
import { DUR, EASE_OUT } from "../lib/ease";
import { SessionActionsContext } from "./threadChat";
import { subagentPort } from "../lib/subagentPort";

const NOW = 1_000_000;

function session(load: LoadState | undefined, blocks: Session["blocks"] = []): Session {
  return {
    id: "s1",
    environmentId: "env_box",
    harness: "claude",
    model: "claude:sonnet-5.5",
    modelSettings: {},
    runtimeMode: "supervised",
    title: "Box thread",
    cwd: "/srv/work/x",
    projectId: null,
    workspaceId: null,
    blocks,
    ...(load ? { load } : {}),
  } as Session;
}

const noop = () => {};
const actions = {
  onCwdChange: noop,
  onBranchChange: noop,
  onModelChange: noop,
  onModelSettingsChange: noop,
  onRuntimeModeChange: noop,
  onThreadTypeChange: noop,
  onSubmit: noop,
  onStop: noop,
  onApproval: noop,
  onNewTerminal: noop,
};
type Split = { inSplit?: boolean; focused?: boolean; onClose?: (id: string) => void };
function paneProps(s: Session, split: Split = {}) {
  return {
    session: s,
    visible: true,
    focused: split.focused ?? true,
    inSplit: split.inSplit ?? false,
    composerFocused: false,
    recents: [],
    onFocus: noop,
    onClose: split.onClose ?? noop,
    onOpenFile: noop,
    onOpenDiff: noop,
  };
}
function pane(s: Session, split: Split = {}) {
  return render(
    <SessionActionsContext.Provider value={actions}>
      <SessionPane {...paneProps(s, split)} />
    </SessionActionsContext.Provider>,
  );
}

const skeleton = () => document.querySelector('[data-surface-skeleton="transcript"]');
const line = () => document.querySelector("[data-load-line]");
const parts = () => [...(line()?.querySelectorAll('[data-slot="facts"] > span') ?? [])].map((part) => part.textContent);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  block.degraded = null;
  store.draft = true;
  store.work = false;
  own.need = null;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  retryLoad.mockReset();
});

describe("the pane while a transcript loads", () => {
  it("loading: the skeleton with the composer in place, no line and never the empty state", () => {
    pane(session({ phase: "loading", since: NOW, attempt: 0 }));
    expect(skeleton()).not.toBeNull();
    expect(screen.getByTestId("composer")).toBeTruthy();
    expect(line()).toBeNull();
    expect(screen.queryByTestId("empty-session")).toBeNull();
    expect(screen.queryByTestId("thread-view")).toBeNull();
  });

  it("loaded with no rows: the empty state, no skeleton", () => {
    pane(session({ phase: "loaded", since: NOW, attempt: 0 }));
    expect(screen.getByTestId("empty-session")).toBeTruthy();
    expect(skeleton()).toBeNull();
  });

  it("loaded with rows that fold to no blocks: the thread's own view, never the empty state", () => {
    pane(session({ phase: "loaded", since: NOW, attempt: 0, empty: false }));
    expect(screen.getByTestId("thread-view")).toBeTruthy();
    expect(screen.queryByTestId("empty-session")).toBeNull();
  });

  it("loaded and the host says it has no rows: the empty state", () => {
    pane(session({ phase: "loaded", since: NOW, attempt: 0, empty: true }));
    expect(screen.getByTestId("empty-session")).toBeTruthy();
  });

  it("a titled thread its host holds, loaded with no rows, is never the new-chat screen: one line and the composer", () => {
    store.draft = false;
    pane(session({ phase: "loaded", since: NOW, attempt: 0, empty: true }));
    expect(screen.queryByTestId("empty-session")).toBeNull();
    expect(document.querySelector("[data-no-rows]")?.textContent).toBe("No messages yet");
    expect(screen.getByTestId("composer")).toBeTruthy();
    expect(skeleton()).toBeNull();
  });

  // A file opened from the Files view makes a Work thread with one canvas item and no message (2026-11-23): its view,
  // which holds the canvas seat, must mount with no rows, or the pane is a bare new chat and the file never shows.
  it("a Work thread its host holds with no rows sits in its own view, the line and the composer in the chat's place", () => {
    store.draft = false;
    store.work = true;
    pane(session({ phase: "loaded", since: NOW, attempt: 0, empty: true }));
    const view = screen.getByTestId("thread-view");
    expect(view.querySelector("[data-no-rows]")?.textContent).toBe("No messages yet");
    expect(view.querySelector('[data-testid="composer"]')).toBeTruthy();
  });

  it("a Work thread whose rows are still coming sits in its own view too, the skeleton in the chat's place", () => {
    store.draft = false;
    store.work = true;
    pane(session({ phase: "loading", since: NOW, attempt: 0 }));
    expect(screen.getByTestId("thread-view").querySelector('[data-surface-skeleton="transcript"]')).toBeTruthy();
  });

  it("the no-rows and load lines share the column's edges: the gutter outside, the column inside", async () => {
    const { COLUMN_GUTTER_CLASS, columnClass } = await import("./threads/chatSlots");
    store.draft = false;
    const { unmount } = pane(session({ phase: "loaded", since: NOW, attempt: 0, empty: true }));
    const noRows = document.querySelector<HTMLElement>("[data-no-rows]")!;
    expect(noRows.className).toContain(columnClass());
    expect(noRows.className).not.toMatch(/\bpx-/);
    expect(noRows.parentElement!.className).toContain(COLUMN_GUTTER_CLASS);
    unmount();
    pane(session({ phase: "slow", since: NOW - 6_000, attempt: 1 }));
    const load = line() as HTMLElement;
    expect(load.className).toContain(columnClass());
    expect(load.className).not.toMatch(/\bpx-/);
    expect(load.parentElement!.className).toContain(COLUMN_GUTTER_CLASS);
  });

  it("with the host's failure on the meta, the line is its summary", () => {
    store.draft = false;
    const failed = { ...session({ phase: "loaded", since: NOW, attempt: 0, empty: true }), failure: { kind: "network", summary: "The provider did not answer", cause: "", account: null } } as Session;
    pane(failed);
    expect(document.querySelector("[data-no-rows]")?.textContent).toBe("The provider did not answer");
  });

  it("says a no-rows thread's own need above its composer where rows clear one: the strip, told there is no card, the reason said once", () => {
    store.draft = false;
    const failed = { ...session({ phase: "loaded", since: NOW, attempt: 0, empty: true }), failure: { kind: "network", summary: "The provider did not answer", cause: "", account: null } } as Session;
    own.need = "failed";
    const { unmount } = pane(failed);
    expect(screen.getByTestId("strip").getAttribute("data-bare")).toBe("true");
    expect(document.querySelector("[data-no-rows]")?.textContent).toBe("No messages yet");
    unmount();
    own.need = "stopped";
    pane(failed);
    expect(screen.getByTestId("strip")).toBeTruthy();
    expect(document.querySelector("[data-no-rows]")?.textContent).toBe("The provider did not answer");
  });

  it("draws no strip on a no-rows thread with no need of its own, the old app's every one, and asks the rule of no thread with rows", () => {
    store.draft = false;
    own.asked.length = 0;
    const { unmount } = pane(session({ phase: "loaded", since: NOW, attempt: 0, empty: true }));
    expect(screen.queryByTestId("strip")).toBeNull();
    expect(own.asked).toContain("s1");
    unmount();
    own.asked.length = 0;
    pane(session({ phase: "loading", since: NOW, attempt: 0 }));
    expect(own.asked.every((id) => id === null)).toBe(true);
  });

  it("an empty thread pinned as master opens its own view (the board), loaded or not", () => {
    const empty = session({ phase: "loaded", since: NOW, attempt: 0, empty: true });
    const { rerender } = pane(empty);
    expect(screen.getByTestId("empty-session")).toBeTruthy();
    // The host's meta push lands the pin on the same empty session.
    rerender(
      <SessionActionsContext.Provider value={actions}>
        <SessionPane {...paneProps({ ...empty, isMaster: true })} />
      </SessionActionsContext.Provider>,
    );
    expect(screen.getByTestId("thread-view")).toBeTruthy();
    expect(screen.queryByTestId("empty-session")).toBeNull();
    cleanup();
    pane({ ...session({ phase: "loading", since: NOW, attempt: 0 }), isMaster: true });
    expect(screen.getByTestId("thread-view")).toBeTruthy();
    expect(skeleton()).toBeNull();
  });

  it("rows on screen win over any phase", () => {
    pane(session({ phase: "slow", since: NOW, attempt: 0 }, [{ id: "b1", role: "user", text: "hi" } as Session["blocks"][number]]));
    expect(screen.getByTestId("thread-view")).toBeTruthy();
    expect(skeleton()).toBeNull();
    expect(line()).toBeNull();
  });

  it("slow: the skeleton and one line naming the host with the seconds ticking, and Retry", () => {
    pane(session({ phase: "slow", since: NOW - 12_000, attempt: 0 }));
    expect(skeleton()).not.toBeNull();
    expect(parts()).toEqual(["Waiting for box", "12s"]);
    // One comma sentence (Facts), never facts set apart by space.
    expect(line()!.querySelector('[data-slot="facts"]')!.className).toContain("[&>span:not(:last-child)]:after:content-[',']");
    expect(screen.getByRole("button", { name: "Retry" }).dataset.slot).toBe("button");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(parts()).toEqual(["Waiting for box", "13s"]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retryLoad).toHaveBeenCalledWith("s1");
  });

  it("failed: what went wrong, the countdown to the next try, and Retry now", () => {
    pane(session({ phase: "failed", since: NOW - 5_000, attempt: 3, error: "connect ECONNREFUSED 10.0.0.2:7777", retryAt: NOW + 4_000 }));
    expect(skeleton()).not.toBeNull();
    // The host's raw error never shows.
    expect(parts()).toEqual(["Box did not answer", "retrying in 4s"]);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(line()?.textContent).toContain("retrying in 3s");
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    expect(retryLoad).toHaveBeenCalledWith("s1");
  });

  // A press is answered at once: the line's Retry spins until the store starts a new read (the Ask dock shares it).
  it("spins Retry from its press until the next read starts", () => {
    const failed = session({ phase: "failed", since: NOW - 5_000, attempt: 3, retryAt: NOW + 4_000 });
    const { rerender } = pane(failed);
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    const pressed = screen.getByRole("button", { name: "Retry now" }) as HTMLButtonElement;
    expect(pressed.disabled).toBe(true);
    expect(pressed.querySelector('[data-busy="true"]')).not.toBeNull();
    rerender(
      <SessionActionsContext.Provider value={actions}>
        <SessionPane {...paneProps(session({ phase: "slow", since: NOW, attempt: 4 }))} />
      </SessionActionsContext.Provider>,
    );
    expect(screen.getByRole("button", { name: "Retry" }).querySelector('[data-busy="true"]')).toBeNull();
  });

  it("a refusal ends the bones: nothing is on its way until Retry starts a new read", () => {
    const refused = session({ phase: "failed", since: NOW, attempt: 1, error: "unknown session" });
    const { rerender } = pane(refused);
    expect(parts()).toEqual(["Box could not open this thread"]);
    expect(skeleton()).toBeNull();
    // No retry is scheduled, so the press is plain Retry, never "Retry now".
    expect(screen.queryByRole("button", { name: "Retry now" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retryLoad).toHaveBeenCalledWith("s1");
    // The retry's read is out: the bones come back under the line.
    rerender(
      <SessionActionsContext.Provider value={actions}>
        <SessionPane {...paneProps(session({ phase: "loading", since: NOW, attempt: 2 }))} />
      </SessionActionsContext.Provider>,
    );
    expect(skeleton()).not.toBeNull();
  });

  it("wraps its reason in a narrow pane rather than cut it, Retry on the line's right edge", () => {
    pane(session({ phase: "failed", since: NOW, attempt: 1, error: "unknown session" }));
    const row = line() as HTMLElement;
    const classes = row.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["min-h-6", "items-start"]));
    expect(classes).not.toContain("h-6");
    const facts = row.querySelector<HTMLElement>('[data-slot="facts"]')!;
    expect(facts.className).not.toMatch(/truncate|flex-nowrap/);
    expect(facts.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex-1", "py-1"]));
    expect(row.lastElementChild!.textContent).toBe("Retry");
  });

  it("a host that is down says so once, above the composer, not here too", () => {
    block.degraded = { kind: "reconnecting" };
    pane(session({ phase: "failed", since: NOW, attempt: 1, error: "connection closed", retryAt: NOW + 1_000 }));
    expect(skeleton()).not.toBeNull();
    expect(line()).toBeNull();
  });
});

describe("the pane in a split", () => {
  it("has the pane header with the title, its focus and Close", () => {
    const onClose = vi.fn();
    pane(session({ phase: "loaded" }), { inSplit: true, focused: false, onClose });
    const header = document.querySelector<HTMLElement>("[data-pane-header]")!;
    expect(header.dataset.focused).toBe("false");
    expect(header.textContent).toContain("Box thread");
    expect(header.querySelector("[title]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close pane" }));
    expect(onClose).toHaveBeenCalledWith("s1");
  });

  it("docks a draft's composer in the transcript's footer, the column a first send keeps", () => {
    pane(session({ phase: "loaded", since: NOW, attempt: 0 }), { inSplit: true });
    const footer = screen.getByTestId("composer").closest<HTMLElement>("[data-chat-footer]");
    expect(footer).not.toBeNull();
    expect(footer!.className).toContain("pe-[calc(1rem+var(--scrollbar-size))]");
    expect(document.querySelector(".max-w-4xl")).toBeNull();
  });

  it("switches threads with a fade alone over --dur-fast, no rise", () => {
    expect(PANE_FADE).toEqual({ duration: DUR.fast, ease: EASE_OUT });
  });

  it("has no header alone in its tab", () => {
    pane(session({ phase: "loaded" }));
    expect(document.querySelector("[data-pane-header]")).toBeNull();
  });
});

// The toast stack sits above the focused pane's footer whether or not the thread has rows: a split's right pane
// with no messages, or a thread over the terminal dock, once sent the stack to the window's corner (council F9.1).
describe("the toast stack's seat on a pane with no rows", () => {
  const anchor = () => document.querySelector<HTMLElement>("[data-toast-anchor]");

  it("a held thread with no rows, a loading one and a draft docked in a split: the focused pane's footer holds the stack", () => {
    store.draft = false;
    const held = pane(session({ phase: "loaded", since: NOW, attempt: 0, empty: true }));
    expect(anchor()?.dataset.toastAnchor).toBe("s1");
    expect(anchor()!.contains(screen.getByTestId("composer"))).toBe(true);
    held.unmount();
    const loading = pane(session({ phase: "loading", since: NOW, attempt: 0 }));
    expect(anchor()?.dataset.toastAnchor).toBe("s1");
    loading.unmount();
    store.draft = true;
    pane(session({ phase: "loaded", since: NOW, attempt: 0 }), { inSplit: true });
    expect(anchor()?.dataset.toastAnchor).toBe("s1");
  });

  it("a pane without the focus holds no seat", () => {
    store.draft = false;
    pane(session({ phase: "loaded", since: NOW, attempt: 0, empty: true }), { inSplit: true, focused: false });
    expect(document.querySelector("[data-chat-footer]")).not.toBeNull();
    expect(anchor()).toBeNull();
  });
});

describe("loadLineText", () => {
  it("words each phase in parts, with no dots or parentheses", () => {
    expect(loadLineText("box", { phase: "loading", since: NOW, attempt: 0 }, NOW)).toBeNull();
    expect(loadLineText("box", { phase: "loaded", since: NOW, attempt: 0 }, NOW)).toBeNull();
    expect(loadLineText("the box", { phase: "slow", since: NOW - 8_400, attempt: 0 }, NOW)).toEqual(["Waiting for the box", "8s"]);
    expect(loadLineText("the box", { phase: "failed", since: NOW, attempt: 1, error: "connection closed", retryAt: NOW + 900 }, NOW)).toEqual([
      "The box did not answer",
      "retrying in 1s",
    ]);
    expect(loadLineText("box", { phase: "failed", since: NOW, attempt: 1, retryAt: NOW - 1 }, NOW)).toEqual(["Box did not answer", "retrying…"]);
    expect(loadLineText("box", { phase: "failed", since: NOW, attempt: 1, error: "unknown session" }, NOW)).toEqual([
      "Box could not open this thread",
    ]);
  });

describe("a pane switched by the keyboard", () => {
  afterEach(() => resetKeyNav());
  const root = () => document.querySelector<HTMLElement>("[data-session-drop]")!;

  it("shows at once after a keystroke, and fades again once a click comes first", () => {
    const view = pane(session({ phase: "loaded" }));
    expect(root().hasAttribute("data-switch-by-key")).toBe(false);
    markKeyNav();
    view.rerender(
      <SessionActionsContext.Provider value={actions}>
        <SessionPane {...paneProps({ ...session({ phase: "loaded" }), id: "s2" })} />
      </SessionActionsContext.Provider>,
    );
    expect(root().hasAttribute("data-switch-by-key")).toBe(true);
    // The next press is the pointer's: the switch after it fades.
    fireEvent.pointerDown(window);
    view.rerender(
      <SessionActionsContext.Provider value={actions}>
        <SessionPane {...paneProps({ ...session({ phase: "loaded" }), id: "s3" })} />
      </SessionActionsContext.Provider>,
    );
    expect(root().hasAttribute("data-switch-by-key")).toBe(false);
  });
});
});

// A Work subagent shown in the thread's chat place is the thread he looks at (docs/agents/work-subagent-file.md).
describe("a subagent in the chat's place", () => {
  it("tells the host the shown subagent is on screen, so its read mark and session.focus are its, and the thread's again on Back", () => {
    focus.pane.length = 0;
    pane(session({ phase: "loaded" }));
    expect(focus.pane.at(-1)).toBe("env_box s1");
    act(() => subagentPort.openSubagent("s1", { id: "kid", environmentId: "env_box" }));
    expect(focus.pane.at(-1)).toBe("env_box kid");
    act(() => subagentPort.closeSubagent("s1"));
    expect(focus.pane.at(-1)).toBe("env_box s1");
  });
});
