// @vitest-environment jsdom
/**
 * A Work subagent's column in its thread's chat place: the 32px head, the child's bones and load line until its rows
 * come, its own view and composer (never a canvas of its own), and the keys that go Back.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShownSubagent } from "../../lib/subagentPort";

const rows = vi.hoisted(() => ({ meta: new Map<string, unknown>(), session: new Map<string, unknown>(), chats: [] as { id: string; composerFocused: boolean }[], views: [] as Record<string, unknown>[] }));
vi.mock("../../lib/threads/agents", () => ({
  useMetaById: (id: string) => rows.meta.get(id),
  useSessionById: (id: string) => rows.session.get(id),
}));
vi.mock("../../surfaces/threadChat", () => ({
  useSessionActions: () => ({}),
  useThreadChat: (opts: { session: { id: string }; composerFocused: boolean }) => {
    rows.chats.push({ id: opts.session.id, composerFocused: opts.composerFocused });
    return { renderChat: () => null, renderSlots: () => null, newPassArmed: false, armNewPass: () => undefined };
  },
}));
vi.mock("../../surfaces/threads/ThreadView", () => ({
  ThreadView: (props: { session: { id: string }; bare?: boolean; seat?: boolean }) => {
    rows.views.push({ id: props.session.id, bare: props.bare, seat: props.seat });
    return (
      <div data-testid={`transcript-${props.session.id}`} tabIndex={0}>
        <div data-composer-box>
          <div data-composer-input tabIndex={0} data-testid="composer" />
        </div>
        <div data-board>
          <div data-testid="file" tabIndex={0} />
        </div>
      </div>
    );
  },
}));
vi.mock("../../surfaces/SessionPane", () => ({ LoadLine: ({ onRetry }: { onRetry: () => void }) => <button onClick={onRetry}>Retry</button> }));
vi.mock("../../chrome/ConnectionLine", () => ({ useEnvironmentBlock: () => ({ name: "This Mac" }) }));

import { IS_MAC } from "../../lib/platform";
import { sessionStore } from "../../lib/tcserver/store";
import { SubagentColumn } from "./SubagentColumn";

const child = (id: string, byKey = false): ShownSubagent => ({ id, environmentId: "local", byKey, from: null });
const loaded = (id: string, title: string) => {
  rows.meta.set(id, { id, environmentId: "local", title });
  rows.session.set(id, { id, environmentId: "local", loaded: true, blocks: [{}], load: { phase: "loaded" } });
};
const column = (shown: ShownSubagent, onBack = vi.fn()) => {
  const view = render(<SubagentColumn key={`${shown.environmentId}:${shown.id}`} child={shown} onBack={onBack} onOpenFile={vi.fn()} onOpenDiff={vi.fn()} />);
  return { onBack, view };
};

beforeEach(() => {
  rows.meta.clear();
  rows.session.clear();
  rows.chats.length = 0;
  rows.views.length = 0;
});
afterEach(cleanup);

describe("the head", () => {
  it("is Back, a 24px glyph that names the thread, then the title at 13px medium", async () => {
    loaded("kid", "Budget agent");
    const { onBack } = column(child("kid"));
    const head = document.querySelector<HTMLElement>("[data-watch-head]")!;
    expect(head.className).toContain("h-8");
    const title = head.querySelector<HTMLElement>("[data-watch-title]")!;
    expect(title.textContent).toBe("Budget agent");
    expect(title.className).toContain("text-[13px]");
    expect(title.className).toContain("font-medium");
    const back = screen.getByRole("button", { name: "Back to the thread" });
    expect(back.className).toContain("size-6");
    fireEvent.click(back, { detail: 1 });
    expect(onBack).toHaveBeenCalledWith(false);
  });

  it("shows at once with the transcript's bones until the child's rows come, and the load line's Retry asks again", () => {
    const retry = vi.spyOn(sessionStore, "retryLoad").mockImplementation(() => undefined);
    rows.meta.set("kid", { id: "kid", environmentId: "local", title: "Budget agent" });
    rows.session.set("kid", { id: "kid", environmentId: "local", loaded: false, blocks: [], load: { phase: "slow" } });
    column(child("kid"));
    expect(screen.getByText("Budget agent")).toBeTruthy();
    expect(document.querySelector("[data-transcript-loading='slow']")).toBeTruthy();
    expect(rows.views).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledWith("kid");
    retry.mockRestore();
  });

  it("draws nothing for a thread of the same id on another host", () => {
    rows.meta.set("kid", { id: "kid", environmentId: "box", title: "Elsewhere" });
    column(child("kid"));
    expect(document.querySelector("[data-watch-column]")).toBeNull();
  });
});

describe("the child's own view", () => {
  it("is the child's bare view with no canvas of its own, its composer the child's, and another child is another mount", () => {
    loaded("a", "Agent A");
    loaded("b", "Agent B");
    const { view } = column(child("a"));
    expect(rows.views.at(-1)).toEqual({ id: "a", bare: true, seat: false });
    view.rerender(<SubagentColumn key="local:b" child={child("b")} onBack={vi.fn()} onOpenFile={vi.fn()} onOpenDiff={vi.fn()} />);
    expect(rows.views.at(-1)).toEqual({ id: "b", bare: true, seat: false });
    expect(new Set(rows.chats.map((c) => c.id))).toEqual(new Set(["a", "b"]));
    expect(screen.queryByTestId("transcript-a")).toBeNull();
  });

  it("puts the caret in the composer only when a key opened it; a press leaves the focus on the column", () => {
    loaded("kid", "Agent");
    column(child("kid", true));
    expect(rows.chats.at(-1)?.composerFocused).toBe(true);
    cleanup();
    column(child("kid"));
    expect(rows.chats.at(-1)?.composerFocused).toBe(false);
    expect(document.activeElement?.getAttribute("data-watch-column")).toBe("kid");
  });

  it("fades in on a press and is there at once on a key", () => {
    loaded("kid", "Agent");
    column(child("kid"));
    expect(document.querySelector("[data-watch-column]")!.className).toContain("z-fade-in");
    cleanup();
    column(child("kid", true));
    expect(document.querySelector("[data-watch-column]")!.className).not.toContain("z-fade-in");
  });
});

describe("the keys that go Back", () => {
  it("Escape from the transcript or an empty composer, never from one with words or from inside the file", () => {
    loaded("kid", "Agent");
    const { onBack } = column(child("kid"));
    fireEvent.keyDown(screen.getByTestId("transcript-kid"), { key: "Escape" });
    expect(onBack).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(screen.getByTestId("composer"), { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(2);
    act(() => void (screen.getByTestId("composer").textContent = "half a thought"));
    fireEvent.keyDown(screen.getByTestId("composer"), { key: "Escape" });
    fireEvent.keyDown(screen.getByTestId("file"), { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it("⌘↩ outside the composer goes Back; inside it is the composer's", () => {
    loaded("kid", "Agent");
    const { onBack } = column(child("kid"));
    fireEvent.keyDown(screen.getByTestId("composer"), { key: "Enter", [IS_MAC ? "metaKey" : "ctrlKey"]: true });
    expect(onBack).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId("transcript-kid"), { key: "Enter", [IS_MAC ? "metaKey" : "ctrlKey"]: true });
    expect(onBack).toHaveBeenCalledWith(true);
  });
});
