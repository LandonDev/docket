// @vitest-environment jsdom
/**
 * The panel yields to the thread (docs/LAYOUT.md "The right side"): in a
 * row too narrow for THREAD_MIN + PANEL_MIN it is not drawn, keeps its open
 * state, and returns when the row widens; between, it shrinks.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_MIN, rightPanel, THREAD_MIN } from "../../lib/rightPanel";
import type { ReactNode } from "react";
import type { Session } from "../../lib/session";

vi.mock("../chunks", () => ({
  threadViewsChunk: { surface: () => () => null },
  // A Work subagent's column (work/watch), asked for when one shows.
  workWatchChunk: { surface: () => (props: { child: { id: string } }) => <div data-watch-column={props.child.id} /> },
  // The canvas seat (work/canvas), asked for by a Work thread alone.
  workCanvasChunk: {
    surface: (name: string) => {
      canvas.asked.push(name);
      return (props: { session: Session; children: ReactNode; watch?: { column(back: () => void): ReactNode } }) => (
        <div data-canvas-seat data-session={props.session.id}>
          {props.children}
          {props.watch?.column(() => {})}
        </div>
      );
    },
  },
  rightPanelChunk: {
    // While `chunk.loading`, the surface draws the fallback ThreadView handed it, as lazyChunk's Suspense does.
    surface: (_name: string, fallback: ReactNode) => (props: { width?: number; motion?: string; onLeft?: () => void; session: Session; paneId?: string }) => chunk.loading ? fallback : (
      <aside
        aria-label="Thread panel"
        data-width={props.width}
        data-motion={props.motion ?? ""}
        data-session={props.session.id}
        data-host={props.session.environmentId}
        data-pane={props.paneId}
        onTransitionEnd={props.onLeft}
      />
    ),
  },
}));
vi.mock("./ChatView", () => ({ ChatView: () => <div data-chat /> }));
// Whether the panel's chunk is still loading.
const chunk = vi.hoisted(() => ({ loading: false }));
// Which threads the store says are Work threads (`SessionMeta.scope`).
const canvas = vi.hoisted(() => ({ asked: [] as string[], work: new Set<string>(), repo: new Set<string>() }));
vi.mock("../../lib/tcserver/store", () => ({
  useSessionMetaValue: (id: string, read: (meta: { scope?: string; linkFrom?: object }) => unknown) =>
    read({ scope: canvas.work.has(id) ? "work" : undefined, ...(canvas.repo.has(id) ? { linkFrom: { host: "h", workspaceId: "job", by: "thread", projectSector: "purdue" } } : {}) }),
}));
vi.mock("../../lib/masterThread", () => ({ isMasterThread: () => false }));
// The store's sessions by id, as useSessionById reads them.
const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../lib/threads/agents", () => ({ useSessionById: (id: string | null) => (id ? store.get(id) : undefined) }));

import { ThreadView } from "./ThreadView";
import { subagentPort } from "../../lib/subagentPort";
import { placeChild, type ChildRow } from "../../work/watch/route";

let resize: (width: number) => void = () => {};
class FakeResizeObserver {
  constructor(private readonly cb: ResizeObserverCallback) {}
  observe() {
    resize = (width) => this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
  disconnect() {}
  unobserve() {}
}

beforeEach(() => {
  chunk.loading = false;
  rightPanel.reset();
  store.clear();
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const session = { id: "t1", parentId: null, threadType: "chat" } as unknown as Session;
const view = () =>
  render(
    <ThreadView
      session={session}
      composing={false}
      onArmNewPass={() => {}}
      onOpenFile={() => {}}
      onOpenDiff={() => {}}
      {...({} as never)}
    />,
  );
const panel = () => screen.queryByRole("complementary", { name: "Thread panel" });

describe("ThreadView's panel", () => {
  it("hides with no room, keeps its open state, and returns when the row widens", () => {
    rightPanel.open("t1");
    view();
    act(() => resize(1200));
    expect(panel()?.getAttribute("data-width")).toBe("320");
    // This view draws the thread's panel, and says so: a press that opens it knows one will show.
    expect(rightPanel.reaches("t1")).toBe(true);
    expect(rightPanel.reaches("another")).toBe(false);

    act(() => resize(THREAD_MIN + 280));
    expect(panel()?.getAttribute("data-width")).toBe("280");

    act(() => resize(THREAD_MIN + PANEL_MIN - 1));
    expect(panel()).toBeNull();
    expect(rightPanel.get("t1").open).toBe(true);
    expect(rightPanel.hasRoom("t1")).toBe(false);

    act(() => resize(1000));
    expect(panel()).not.toBeNull();
    expect(rightPanel.hasRoom("t1")).toBe(true);
  });

  it("holds the panel's own frame at its width while its chunk loads, so the thread keeps its column", () => {
    chunk.loading = true;
    rightPanel.open("t1");
    view();
    act(() => resize(THREAD_MIN + 280));
    const aside = panel();
    expect(aside?.querySelector("[role='status']")?.getAttribute("aria-label")).toBe("Loading panel");
    // Its width is the row's fit, never the row's whole width (a bare skeleton is w-full and took the thread's place).
    expect(aside?.className).toContain("w-(--pane-width)");
    expect(aside?.className).toContain("shrink-0");
    const row = aside?.parentElement as HTMLElement;
    expect(row.style.getPropertyValue("--pane-width")).toBe("280px");
    expect(row.querySelector("[data-chat]")).not.toBeNull();

    chunk.loading = false;
    act(() => resize(1200));
    expect(panel()?.getAttribute("data-width")).toBe("320");
    expect(row.style.getPropertyValue("--pane-width")).toBe("320px");
  });

  it("gives the room back when the thread leaves the screen", () => {
    rightPanel.open("t1");
    const { unmount } = view();
    act(() => resize(400));
    expect(rightPanel.hasRoom("t1")).toBe(false);
    unmount();
    expect(rightPanel.hasRoom("t1")).toBe(true);
  });

  it("slides only on a toggle in place: a pane mounted open is just there, a close leaves until its slide ends", () => {
    rightPanel.open("t1");
    view();
    act(() => resize(1200));
    expect(panel()?.getAttribute("data-motion")).toBe("");
    act(() => rightPanel.close("t1"));
    expect(panel()?.getAttribute("data-motion")).toBe("leave");
    expect(panel()?.getAttribute("data-width")).toBe("320");
    act(() => rightPanel.open("t1"));
    expect(panel()?.getAttribute("data-motion")).toBe("arrive");
    act(() => rightPanel.close("t1"));
    act(() => {
      panel()!.dispatchEvent(new Event("transitionend", { bubbles: true }));
    });
    expect(panel()).toBeNull();
  });

  it("a leave whose slide never ends is gone after twice the exit's time; the row clips on x alone", () => {
    vi.useFakeTimers();
    try {
      rightPanel.open("t1");
      const { container } = view();
      act(() => resize(1200));
      expect((container.firstChild as HTMLElement).className).toContain("overflow-x-clip");
      act(() => rightPanel.close("t1"));
      expect(panel()).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(panel()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the panel follows the thread the pane shows", () => {
  it("draws the pane's own thread, then a shown child on its host, then the tab's again", () => {
    rightPanel.open("t1");
    store.set("kid", { id: "kid", environmentId: "env_box", parentId: null });
    view();
    act(() => resize(1200));
    expect(panel()?.getAttribute("data-session")).toBe("t1");
    act(() => rightPanel.showThread("t1", { id: "kid", environmentId: "env_box" }));
    expect(panel()?.getAttribute("data-session")).toBe("kid");
    expect(panel()?.getAttribute("data-host")).toBe("env_box");
    expect(panel()?.getAttribute("data-pane")).toBe("t1");
    act(() => rightPanel.showThread("t1", null));
    expect(panel()?.getAttribute("data-session")).toBe("t1");
  });

  it("holds a skeleton, never another host's thread of that id, until the shown thread's session is in the store", () => {
    rightPanel.open("t1");
    store.set("kid", { id: "kid", environmentId: "local", parentId: null });
    view();
    act(() => resize(1200));
    act(() => rightPanel.showThread("t1", { id: "kid", environmentId: "env_box" }));
    const aside = panel();
    expect(aside?.getAttribute("data-session")).toBeNull();
    expect(aside?.querySelector("[role='status']")?.getAttribute("aria-label")).toBe("Loading panel");
  });

  it("a bare view draws no panel of its own and leaves the room alone", () => {
    rightPanel.open("t1");
    render(
      <ThreadView session={session} composing={false} onArmNewPass={() => {}} onOpenFile={() => {}} onOpenDiff={() => {}} bare {...({} as never)} />,
    );
    act(() => resize(100));
    expect(panel()).toBeNull();
    expect(rightPanel.hasRoom("t1")).toBe(true);
  });
});

describe("a Work thread's canvas seat", () => {
  it("is not mounted for a code thread, whose view is the tree it always was", () => {
    canvas.work.clear();
    const { container } = view();
    expect(container.querySelector("[data-canvas-seat]")).toBeNull();
    expect(container.querySelector("[data-chat]")).not.toBeNull();
  });

  it("wraps the view of a thread whose row says Work, and of that thread alone", () => {
    canvas.work.add("t1");
    const { container } = view();
    const seat = container.querySelector("[data-canvas-seat]");
    expect(seat?.getAttribute("data-session")).toBe("t1");
    expect(seat?.querySelector("[data-chat]")).not.toBeNull();
    canvas.work.clear();
  });

  it("wraps the view of a job's thread in a repo too, so the job's file it opened shows beside it", () => {
    canvas.repo.add("t1");
    const { container } = view();
    expect(container.querySelector("[data-canvas-seat]")?.querySelector("[data-chat]")).not.toBeNull();
    canvas.repo.clear();
  });

  it("holds the pane's quiet word in the chat's place while the host has no rows, inside the same seat", () => {
    canvas.work.add("t1");
    const { container } = render(
      <ThreadView session={session} composing={false} onArmNewPass={() => {}} onOpenFile={() => {}} onOpenDiff={() => {}} quiet={<p data-no-rows>No messages yet</p>} {...({} as never)} />,
    );
    const seat = container.querySelector("[data-canvas-seat]");
    expect(seat?.querySelector("[data-no-rows]")?.textContent).toBe("No messages yet");
    expect(seat?.querySelector("[data-chat]")).toBeNull();
    canvas.work.clear();
  });
});

// A Work subagent opens in its root's chat place (docs/agents/work-subagent-file.md): the root stays mounted and its
// panel the root's; the router goes in place only while the root's seat is mounted.
describe("a Work subagent in the chat's place", () => {
  beforeEach(() => {
    const rows: Record<string, ChildRow> = { t1: { id: "t1", parentId: null, environmentId: "local", scope: "work" }, kid: { id: "kid", parentId: "t1", environmentId: "local", scope: "work" } };
    subagentPort.route((id) => placeChild(id, (at) => rows[at]));
    canvas.work.add("t1");
  });
  afterEach(() => {
    subagentPort.closeSubagent("t1");
    canvas.work.clear();
  });

  it("hands the subagent's column to the seat beside the root's own view, the panel staying the root's", () => {
    rightPanel.open("t1");
    view();
    act(() => resize(1200));
    const otherwise = vi.fn();
    act(() => subagentPort.openChild("kid", otherwise));
    expect(otherwise).not.toHaveBeenCalled();
    expect(document.querySelector("[data-canvas-seat] [data-watch-column='kid']")).toBeTruthy();
    expect(document.querySelector("[data-canvas-seat] [data-chat]")).toBeTruthy();
    expect(panel()?.getAttribute("data-session")).toBe("t1");
  });

  it("sends the child by today's path once the root's seat is gone", () => {
    const shown = view();
    shown.unmount();
    const otherwise = vi.fn();
    subagentPort.openChild("kid", otherwise);
    expect(otherwise).toHaveBeenCalledWith("kid");
  });
});
