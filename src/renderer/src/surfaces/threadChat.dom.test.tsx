// @vitest-environment jsdom
/**
 * Every thread's chat carries the timer slot above the composer, an
 * orchestration parent's included; no transcript draws the live turn under
 * it, and the transcript's watching line opens what the thread watches:
 * Agents for its subagents, else Activity.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useRef } from "react";

const h = vi.hoisted(() => ({
  liveState: [] as unknown[],
  openActivity: [] as unknown[],
  stripProps: [] as Record<string, unknown>[],
  panelOpen: [] as unknown[][],
  metas: {} as Record<string, { background?: unknown; serverAsks?: boolean }>,
  jump: null as ((state: string) => void) | null,
}));
vi.mock("../lib/rightPanel", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/rightPanel")>();
  // Since the busy thread's output view (950a63d0e) the line opens the panel only where one can show and has room: here it does.
  return { watchSection: real.watchSection, usePanelReach: () => true, rightPanel: { open: (...args: unknown[]) => h.panelOpen.push(args), reaches: () => true, hasRoom: () => true } };
});
vi.mock("./threads/WorkingStrip", async (importOriginal) => {
  const real = await importOriginal<typeof import("./threads/WorkingStrip")>();
  return {
    WorkingStrip: (props: Parameters<typeof real.WorkingStrip>[0]) => {
      h.stripProps.push(props as unknown as Record<string, unknown>);
      return <real.WorkingStrip {...props} />;
    },
  };
});
vi.mock("../lib/tcserver/store", () => ({
  sessionStore: { isDraft: () => false, metaOf: (id: string) => h.metas[id] ?? null, onMetaChange: () => () => {}, childrenOf: () => [], ancestorsOf: (id: string) => [id] },
  useQueue: () => [],
  useSessionMetasWhen: () => [],
  useSessionMetaValue: (id: string, read: (meta: unknown) => unknown) => (h.metas[id] ? read(h.metas[id]) : undefined),
}));
vi.mock("./servers/ThreadWaits", () => ({ ThreadWaits: ({ threadId }: { threadId: string }) => <div data-testid="waits">{threadId}</div> }));
vi.mock("../chrome/ConnectionLine", () => ({ useEnvironmentBlock: () => ({ degraded: null, name: "local", text: null }), ConnectionLine: () => null }));
vi.mock("../chrome/Composer", () => ({ Composer: () => <div data-testid="composer" /> }));
vi.mock("../chrome/MacBridgeCards", () => ({ MacBridgeThreadCards: () => null }));
vi.mock("../lib/macBridge", () => ({ useMacBridgeRequests: () => [] }));
vi.mock("../chrome/AppshotFlyIn", () => ({ AppshotFlyIn: () => null }));
vi.mock("../chrome/MessageQueue", () => ({ MessageQueue: () => null, visibleQueue: (items: unknown[]) => items }));
vi.mock("../chrome/SessionReview", () => ({ SessionReview: () => null }));
vi.mock("./DeferredMount", () => ({ DeferredMount: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("./AgentTranscript", () => ({
  AgentTranscript: ({ liveState, onOpenActivity, onJumpToBottomChange }: { liveState?: boolean; onOpenActivity?: () => void; onJumpToBottomChange?: (state: string) => void }) => {
    h.jump = onJumpToBottomChange ?? null;
    h.liveState.push(liveState);
    h.openActivity.push(onOpenActivity);
    return <div data-testid="transcript" />;
  },
}));
vi.mock("../lib/tcserver/commands", () => ({ startNow: () => Promise.resolve(), resume: () => Promise.resolve(), killBackground: () => Promise.resolve() }));
vi.mock("../lib/notes", () => ({ createNote: () => {}, noteTitle: () => "" }));

import { newSession, type Session } from "../lib/session";
import { useThreadChat, type SessionActions } from "./threadChat";

const noop = () => {};
const actions = { onSubmit: noop, onStop: noop, onApproval: noop } as unknown as SessionActions;

function Chat({ session }: { session: Session }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const chat = useThreadChat({
    session,
    actions,
    visible: true,
    focused: true,
    composerFocused: false,
    rootRef,
    onFocusPane: noop,
    onOpenFile: noop,
    onOpenDiff: noop,
  });
  const slots = chat.renderSlots();
  return (
    <div ref={rootRef}>
      {slots.transcript}
      <div data-testid="strip">{slots.strip}</div>
    </div>
  );
}

const thread = (over: Partial<Session>): Session => ({ ...newSession("local"), id: "t1", ...over }) as Session;

afterEach(() => {
  cleanup();
  h.liveState = [];
  h.openActivity = [];
  h.stripProps = [];
  h.panelOpen = [];
  h.metas = {};
});

describe("useThreadChat", () => {
  it("an idle orchestration parent with a live subagent leaves the slot empty: the transcript says Watching", () => {
    const { getByTestId } = render(
      <Chat session={thread({ threadType: "orchestration", status: "idle", background: { tasks: [], agents: ["c1"], watchingSince: null } })} />,
    );
    expect(getByTestId("strip").textContent).toBe("");
    expect(h.liveState.every((v) => v === false)).toBe(true);
  });

  it("hands the transcript one stable onOpenActivity that opens Activity, or Agents for a thread waiting on subagents, and the strip no approval or activity handler", () => {
    const session = thread({ threadType: "chat", status: "running", busy: true, busySince: Date.now() });
    const { rerender } = render(<Chat session={session} />);
    rerender(<Chat session={{ ...session, activity: "Running bun" }} />);
    const opens = h.openActivity.filter(Boolean) as (() => void)[];
    expect(opens.length).toBeGreaterThan(1);
    expect(new Set(opens).size).toBe(1);
    opens[0]!();
    expect(h.panelOpen).toEqual([["t1", "activity"]]);
    // A thread waiting on subagents opens on Agents.
    h.metas.t1 = { background: { tasks: [], agents: ["c1"], batch: null, watchingSince: 1 } };
    opens[0]!();
    expect(h.panelOpen.at(-1)).toEqual(["t1", "agents"]);
    expect(h.stripProps.length).toBeGreaterThan(0);
    for (const props of h.stripProps) {
      expect(props).not.toHaveProperty("onApproval");
      expect(props).not.toHaveProperty("onOpenActivity");
    }
  });

  it("a running orchestration thread holds the timer and Stop in its slot, and its transcript draws no live row", () => {
    const { getByTestId } = render(
      <Chat session={thread({ threadType: "orchestration", status: "running", busy: true, busySince: Date.now() })} />,
    );
    const strip = getByTestId("strip");
    expect(strip.querySelector("[aria-live]")?.textContent).toBe("Working");
    expect([...strip.querySelectorAll("button")].some((b) => b.textContent === "Stop")).toBe(true);
    expect(h.liveState.length).toBeGreaterThan(0);
    expect(h.liveState.every((v) => v === false)).toBe(true);
  });

  it("a chat thread mid-turn draws no live row in its transcript either", () => {
    render(<Chat session={thread({ threadType: "chat", status: "running", busy: true, busySince: Date.now() })} />);
    expect(h.liveState.length).toBeGreaterThan(0);
    expect(h.liveState.every((v) => v === false)).toBe(true);
  });
});

describe("an act on a server that waits for his press", () => {
  it("is answered over the composer, and nothing stands there while none waits", async () => {
    const { queryByTestId, rerender, findByTestId } = render(<Chat session={thread({ status: "idle" })} />);
    expect(queryByTestId("waits")).toBeNull();
    h.metas.t1 = { serverAsks: true };
    rerender(<Chat session={thread({ status: "idle", title: "Asks" })} />);
    expect((await findByTestId("waits")).textContent).toBe("t1");
  });
});

describe("jump to latest", () => {
  it("floats on opaque fills: muted on hover, and a press lays foreground/12 over it at once", async () => {
    const { container } = render(<Chat session={thread({ threadType: "chat", status: "idle" })} />);
    act(() => h.jump?.("shown"));
    const button = await new Promise<HTMLElement>((resolve) => {
      const find = () => container.querySelector<HTMLElement>("[data-jump-to-bottom]");
      const poll = () => (find() ? resolve(find()!) : setTimeout(poll, 5));
      poll();
    });
    const cls = button.className;
    for (const c of ["bg-popover", "hover:bg-muted", "active:bg-muted", "active:from-foreground/12", "active:transition-none"]) expect(cls).toContain(c);
    expect(cls).not.toMatch(/hover:bg-popover|active:bg-foreground\/12/);
    expect(button.querySelector('[data-slot="unread-mark"]')).toBeNull();
  });

  it("carries the unread dot once rows landed below, and says so", async () => {
    const { container } = render(<Chat session={thread({ threadType: "chat", status: "running" })} />);
    act(() => h.jump?.("new"));
    const button = await new Promise<HTMLElement>((resolve) => {
      const find = () => container.querySelector<HTMLElement>("[data-jump-to-bottom]");
      const poll = () => (find() ? resolve(find()!) : setTimeout(poll, 5));
      poll();
    });
    expect(button.querySelector('[data-slot="unread-mark"]')).not.toBeNull();
    expect(button.getAttribute("aria-label")).toBe("Jump to latest: new activity");
  });
});
