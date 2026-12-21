// @vitest-environment jsdom
/** A child opened from the board: Back and the title at once, the transcript's skeleton until its rows land. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Session } from "../../../lib/session";
import type { SessionMeta } from "../../../lib/tcserver/types";

const h = vi.hoisted(() => ({ meta: null as SessionMeta | null, session: undefined as Session | undefined }));
vi.mock("../../../lib/threads/agents", () => ({ useMetaById: () => h.meta, useSessionById: () => h.session }));
vi.mock("../../threadChat", () => ({
  useSessionActions: () => ({}),
  useThreadChat: () => ({ renderChat: () => null, renderSlots: () => null, newPassArmed: false, armNewPass: () => {} }),
}));
// A board-type child draws the real SplitShell header; a chat child a plain view.
vi.mock("../ThreadView", async () => {
  const { SplitShell } = await import("../SplitShell");
  return {
    ThreadView: ({ session }: { session: Session }) =>
      session.threadType === "implementation" ? (
        <SplitShell hasBoard title="Build the home screen" board={<div data-testid="thread-view" />} chat={<div />} collapsed={false} onToggleChat={() => {}} />
      ) : (
        <div data-testid="thread-view" />
      ),
  };
});
const storeMocks = vi.hoisted(() => ({ retryLoad: vi.fn(), provisional: vi.fn(), resolveProvisional: vi.fn(() => Promise.resolve()) }));
vi.mock("../../../lib/tcserver/store", () => ({ sessionStore: storeMocks }));
vi.mock("../../../chrome/ConnectionLine", () => ({ useEnvironmentBlock: () => ({ name: "box", degraded: null }) }));
vi.mock("../../SessionPane", () => ({
  LoadLine: ({ load, onRetry }: { load: { phase: string }; onRetry: () => void }) =>
    load.phase === "failed" ? <button onClick={onRetry}>Retry now</button> : null,
}));

import { ChildPane } from "./ChildPane";

afterEach(() => {
  cleanup();
  h.meta = null;
  h.session = undefined;
  storeMocks.retryLoad.mockReset();
  storeMocks.provisional.mockReset();
  storeMocks.resolveProvisional.mockReset().mockResolvedValue(undefined);
});

const noop = () => {};
const pane = () =>
  render(<ChildPane sessionId="c1" environmentId="local" title="Home screen" focusComposer={false} onBack={noop} onOpenFile={noop} onOpenDiff={noop} />);
const skeleton = () => document.querySelector('[data-surface-skeleton="transcript"]');

describe("ChildPane", () => {
  it("shows Back and the board row's title with the skeleton before the thread is known", () => {
    pane();
    expect(screen.getByRole("button", { name: /Back/ })).toBeTruthy();
    // Its word is its name at every width; in a view header under 22rem only the chevron shows.
    expect(screen.getByRole("button", { name: /Back/ }).querySelector("span")!.className).toContain("@max-[22rem]/header:sr-only");
    expect(screen.getByText("Home screen")).toBeTruthy();
    // The board header's title size, so nothing jumps when the view's own header takes over.
    expect(document.querySelector("[data-child-title]")!.className).toContain("text-sm font-semibold");
    expect(skeleton()).toBeTruthy();
    expect(screen.queryByTestId("thread-view")).toBeNull();
    expect(storeMocks.provisional).toHaveBeenCalledWith("c1", "local", {
      cwd: "~",
      projectId: null,
      workspaceId: null,
      title: "Home screen",
    });
    expect(storeMocks.resolveProvisional).toHaveBeenCalledWith("c1");
  });

  it("a failed load says so with Retry beside the skeleton", () => {
    h.meta = { id: "c1", environmentId: "local", title: "Home" } as SessionMeta;
    h.session = { id: "c1", blocks: [], load: { phase: "failed", since: 0, attempt: 2 } } as unknown as Session;
    pane();
    expect(skeleton()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    expect(storeMocks.retryLoad).toHaveBeenCalledWith("c1");
  });

  it("holds focus on the pane while a Message open waits for the rows, so Escape still goes back", () => {
    const onBack = vi.fn();
    render(<ChildPane sessionId="c1" environmentId="local" title="Home screen" focusComposer onBack={onBack} onOpenFile={noop} onOpenDiff={noop} />);
    const root = document.querySelector("[data-child-pane]") as HTMLElement;
    expect(document.activeElement).toBe(root);
    fireEvent.keyDown(root, { key: "Escape" });
    expect(onBack).toHaveBeenCalled();
  });

  it("keeps the skeleton while the rows load, then shows the thread", () => {
    h.meta = { id: "c1", environmentId: "local", title: "Home" } as SessionMeta;
    h.session = { id: "c1", blocks: [], load: { phase: "loading", since: 0, attempt: 0 } } as unknown as Session;
    const { rerender } = pane();
    expect(screen.getByText("Home")).toBeTruthy();
    expect(skeleton()).toBeTruthy();
    h.session = { id: "c1", blocks: [], load: { phase: "loaded", since: 0, attempt: 0 } } as unknown as Session;
    rerender(<ChildPane sessionId="c1" environmentId="local" title="Home screen" focusComposer={false} onBack={noop} onOpenFile={noop} onOpenDiff={noop} />);
    expect(skeleton()).toBeNull();
    expect(screen.getByTestId("thread-view")).toBeTruthy();
  });

  it("a paused child whose rows were never fetched shows the skeleton, then the thread once the store marks it loaded", () => {
    h.meta = { id: "c1", environmentId: "local", title: "Home", status: "paused" } as SessionMeta;
    h.session = { id: "c1", blocks: [] } as unknown as Session;
    const { rerender } = pane();
    expect(skeleton()).toBeTruthy();
    expect(screen.queryByTestId("thread-view")).toBeNull();
    h.session = { id: "c1", blocks: [], loaded: true } as unknown as Session;
    rerender(<ChildPane sessionId="c1" environmentId="local" title="Home screen" focusComposer={false} onBack={noop} onOpenFile={noop} onOpenDiff={noop} />);
    expect(skeleton()).toBeNull();
    expect(screen.getByTestId("thread-view")).toBeTruthy();
  });

  it("an errored child with no rows fetched is a skeleton too, never a blank body", () => {
    h.meta = { id: "c1", environmentId: "local", title: "Home", status: "error" } as SessionMeta;
    h.session = { id: "c1", blocks: [] } as unknown as Session;
    pane();
    expect(skeleton()).toBeTruthy();
    expect(screen.queryByTestId("thread-view")).toBeNull();
  });

  it("a board-type child draws one header, its view's, with Back leading it and the title once", () => {
    const onBack = vi.fn();
    h.meta = { id: "c1", environmentId: "local", title: "Build the home screen" } as SessionMeta;
    h.session = { id: "c1", threadType: "implementation", blocks: [], loaded: true } as unknown as Session;
    render(<ChildPane sessionId="c1" environmentId="local" title="Build the home screen" focusComposer={false} onBack={onBack} onOpenFile={noop} onOpenDiff={noop} />);
    expect(document.querySelectorAll("[data-view-header]")).toHaveLength(1);
    expect(document.querySelector("[data-child-bar]")).toBeNull();
    expect(screen.getAllByText("Build the home screen")).toHaveLength(1);
    const header = document.querySelector("[data-view-header]") as HTMLElement;
    const back = screen.getByRole("button", { name: /Back/ });
    expect(header.firstElementChild).toBe(back);
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("a chat child keeps the pane's own bar with Back and the title", () => {
    h.meta = { id: "c1", environmentId: "local", title: "Home" } as SessionMeta;
    h.session = { id: "c1", threadType: "chat", blocks: [], loaded: true } as unknown as Session;
    pane();
    expect(document.querySelector("[data-child-bar]")).toBeTruthy();
    expect(document.querySelector("[data-view-header]")).toBeNull();
    expect(screen.getByRole("button", { name: /Back/ })).toBeTruthy();
  });

  it("an empty thread the host answered opens its view", () => {
    h.meta = { id: "c1", environmentId: "local", title: "Home" } as SessionMeta;
    h.session = { id: "c1", blocks: [], load: { phase: "loaded", since: 0, attempt: 0, empty: true } } as unknown as Session;
    pane();
    expect(screen.getByTestId("thread-view")).toBeTruthy();
  });

  it("a provisional subthread resolved as gone renders SessionGone instead of an endless skeleton", () => {
    const onBack = vi.fn();
    h.meta = null;
    h.session = { id: "c1", environmentId: "local", blocks: [], load: { phase: "gone", since: 0, attempt: 0 } } as unknown as Session;
    render(<ChildPane sessionId="c1" environmentId="local" title="Deleted" focusComposer={false} onBack={onBack} onOpenFile={noop} onOpenDiff={noop} />);
    expect(skeleton()).toBeNull();
    expect(document.querySelector('[data-session-gone="c1"]')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close pane" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
});
