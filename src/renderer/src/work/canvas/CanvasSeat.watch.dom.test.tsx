// @vitest-environment jsdom
/**
 * A Work subagent in its thread's chat place (docs/agents/work-subagent-file.md "The view"), on the real seat: the
 * same item stays one mount with one flush registration across the swap and Back, the tabs narrow to the subagent's
 * record and close nothing, Follow, Back's reach, the narrow pane, the toast's thread on screen and Ask's composer.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Profiler, useEffect, useSyncExternalStore } from "react";
import type { CanvasItem } from "@shared/work";
import type { WorkingThing } from "@shared/work/working";
import { openMenus } from "../../chrome/menuRows";
import { dayTime } from "../../lib/duration";
import { canvasClosePort } from "../../lib/canvasClosePort";
import { subagentPort } from "../../lib/subagentPort";
import { registerToastAnchor, seatedSession } from "../../lib/toastAnchor";
import { sessionStore } from "../../lib/tcserver/store";
import { contextChipsOf, resetContextChips } from "./chips";
import { applyTouch, onItemTouch, resetTouches, touchOf } from "../watch/touches";
import { resetElsewhere } from "../watch/elsewhere";
import { onRejoin } from "../watch/follow";
import { registerFlush } from "./flush";
import type { CanvasBodyProps, CanvasShell } from "./kind";
import { canvasItem, fakeHost } from "./testkit";

const host = vi.hoisted(() => ({
  current: null as ReturnType<typeof import("./testkit").fakeHost> | null,
  pushes: new Set<(push: never) => void>(),
  opens: new Set<() => void>(),
  watched: [] as unknown[],
  names: [] as unknown[],
  seats: [] as unknown[],
  /** The host's answer to a seat: set by a test; pending until then. */
  seat(params: unknown): Promise<unknown> {
    this.seats.push(params);
    return new Promise((resolve, reject) => (this.answer = { resolve, reject }));
  },
  answer: null as { resolve(v: unknown): void; reject(e: Error): void } | null,
  watch(params: unknown) {
    this.watched.push(params);
    return { pane: "t1", names: this.names };
  },
}));
vi.mock("../../lib/connection", async (original) => {
  const link = {
    environmentId: "local",
    connected: true,
    request: (method: string, params?: Record<string, unknown>) =>
      method === "work.watch" ? Promise.resolve(host.watch(params)) : method === "work.watch.seat" ? host.seat(params) : host.current!.link.request(method, params),
    onPush: (listener: (push: never) => void) => (host.pushes.add(listener), () => host.pushes.delete(listener)),
    onOpen: (listener: () => void) => (host.opens.add(listener), () => host.opens.delete(listener)),
    onClose: () => () => undefined,
  };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});

import { CanvasSeat } from "./CanvasSeat";
import { applyCanvasPush, canvasOf, resetCanvasStore, selectItem, setFolded, watchOf } from "./store";

const GRID = canvasItem("grid", { title: "Travel budget" });
const NOTES = canvasItem("notes", { title: "Run of show" });

/** A body that stands for a sheet's grid: it counts its mounts and its flush registrations, and holds an unsent edit. */
const grid = { mounts: 0, registered: 0, live: 0, renders: 0, shell: null as CanvasShell | null, sent: [] as string[], copy: false as boolean | undefined };
async function gridKinds() {
  const { defineChunk } = await import("../../lib/lazyChunk");
  const { CANVAS } = await import("./registry");
  function Body({ item, shell, copy }: CanvasBodyProps) {
    grid.renders++;
    grid.copy = copy;
    useEffect(() => {
      grid.mounts++;
      grid.shell = shell;
      let held = "";
      const input = document.querySelector<HTMLInputElement>(`[data-cell="${item.id}"]`);
      const read = () => (held = input?.value ?? "");
      input?.addEventListener("input", read);
      grid.registered++;
      grid.live++;
      const off = registerFlush(item.id, async () => void grid.sent.push(held));
      return () => {
        // A body that unmounts with no close sends what it holds on its own.
        if (held) grid.sent.push(held);
        grid.live--;
        off();
        input?.removeEventListener("input", read);
      };
    }, [item.id, shell]);
    return <input data-cell={item.id} aria-label={`Cell of ${item.title}`} />;
  }
  const chunk = defineChunk("watch-test-kind", () => Promise.resolve({ Body }));
  return { ...CANVAS, document: { ...CANVAS.document, history: false, chunk } };
}

/** The child's row in the store, with its record. */
function childRow(id: string, things: WorkingThing[]) {
  sessionStore.adopt({ id, parentId: "t1", environmentId: "local", status: "running", archived: false, workspaceId: "w1", projectId: null, scope: "work", title: `Agent ${id}`, working: { things }, createdAt: 0, updatedAt: 0 } as never);
}
const wrote = (ref: string, item?: string): WorkingThing => ({ ref, kind: "document", ...(item ? { item } : {}), effect: "write" });

/** The seat as ThreadView mounts it: the port says which subagent shows, the column is a stand-in with its own footer. */
function Seat({ kinds }: { kinds: Awaited<ReturnType<typeof gridKinds>> }) {
  const child = useSyncExternalStore(subagentPort.subscribe, () => subagentPort.shownOf("t1"));
  return (
    <CanvasSeat
      session={{ id: "t1", environmentId: "local" }}
      kinds={kinds}
      watch={
        child
          ? {
              child,
              column: (back) => (
                <div key={child.id} data-watch-column={child.id}>
                  <button type="button" data-testid="column-back" onClick={(e) => back(e.detail === 0)}>
                    Back
                  </button>
                  <div data-composer-input tabIndex={0} data-testid={`composer-${child.id}`} />
                  <div data-toast-anchor={child.id} ref={registerToastAnchor} />
                </div>
              ),
            }
          : undefined
      }
    >
      <div data-testid="thread">
        <button type="button" data-testid="opener">
          Spawned
        </button>
        <div data-composer-input tabIndex={0} data-testid="composer-t1" />
        <div data-toast-anchor="t1" ref={registerToastAnchor} />
      </div>
    </CanvasSeat>
  );
}

async function seat(items: CanvasItem[] = [GRID, NOTES]) {
  host.current = fakeHost(items, host as never);
  const kinds = await gridKinds();
  const view = render(<Seat kinds={kinds} />);
  await waitFor(() => expect(canvasOf("t1").loaded).toBe(true));
  await act(async () => {});
  return view;
}
const show = (id: string, how: { byKey?: boolean; from?: Element | null } = {}) => act(() => subagentPort.openSubagent("t1", { id, environmentId: "local" }, how));
const own = () => document.querySelector<HTMLElement>("[data-thread-own]")!;
const tabRow = () => document.querySelector<HTMLElement>("[data-view-lead]")!;

beforeEach(async () => {
  HTMLElement.prototype.setPointerCapture ??= () => undefined;
  HTMLElement.prototype.releasePointerCapture ??= () => undefined;
  localStorage.clear();
  resetCanvasStore();
  resetContextChips();
  resetTouches();
  resetElsewhere();
  host.watched = [];
  host.names = [];
  host.seats = [];
  host.answer = null;
  Object.assign(grid, { mounts: 0, registered: 0, live: 0, renders: 0, shell: null, sent: [] });
  await new Promise<void>((done) => openMenus(done));
});
afterEach(() => {
  act(() => subagentPort.closeSubagent("t1"));
  cleanup();
});

describe("the swap", () => {
  it("keeps the item one mount with one flush registration, and his unsent edit, from the thread to a subagent on it and Back", async () => {
    await seat();
    selectItem("t1", "grid");
    const cell = await screen.findByLabelText<HTMLInputElement>("Cell of Travel budget");
    fireEvent.input(cell, { target: { value: "42" } });
    childRow("kid", [wrote("r1", "grid")]);
    await show("kid");
    expect(document.querySelector("[data-watch-column='kid']")).toBeTruthy();
    expect(own().hasAttribute("inert")).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("Cell of Travel budget")).toBe(cell);
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    expect(document.querySelector("[data-watch-column]")).toBeNull();
    expect(own().hasAttribute("inert")).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>("Cell of Travel budget")).toBe(cell);
    expect(cell.value).toBe("42");
    expect({ mounts: grid.mounts, registered: grid.registered, live: grid.live, sent: grid.sent }).toEqual({ mounts: 1, registered: 1, live: 1, sent: [] });
    expect(canvasOf("t1").selected).toBe("grid");
  });

  it("sends what the item held when a subagent on another item takes the pane, and seats it again on Back", async () => {
    await seat();
    selectItem("t1", "grid");
    fireEvent.input(await screen.findByLabelText("Cell of Travel budget"), { target: { value: "7" } });
    childRow("kid", [wrote("r2", "notes")]);
    await show("kid");
    expect(await screen.findByLabelText("Cell of Run of show")).toBeTruthy();
    expect(screen.queryByLabelText("Cell of Travel budget")).toBeNull();
    expect(grid.sent).toEqual(["7"]);
    expect(grid.live).toBe(1);
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    expect(await screen.findByLabelText("Cell of Travel budget")).toBeTruthy();
    expect(grid.live).toBe(1);
    expect(canvasOf("t1").selected).toBe("grid");
  });

  it("is the transcript alone for a subagent with no file, and Back seats the thread's item again", async () => {
    await seat();
    selectItem("t1", "grid");
    await screen.findByLabelText("Cell of Travel budget");
    childRow("kid", []);
    await show("kid");
    expect(document.querySelector("[data-board]")).toBeNull();
    expect(grid.live).toBe(0);
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    expect(await screen.findByLabelText("Cell of Travel budget")).toBeTruthy();
    expect(grid.live).toBe(1);
  });

  it("shows the first file the moment it lands on the record, the conversation still open", async () => {
    await seat();
    childRow("kid", []);
    await show("kid");
    expect(document.querySelector("[data-board]")).toBeNull();
    await act(async () => childRow("kid", [wrote("r1", "grid")]));
    expect(await screen.findByLabelText("Cell of Travel budget")).toBeTruthy();
    expect(document.querySelector("[data-chat]")?.hasAttribute("inert")).toBe(false);
  });
});

describe("the view's tab row", () => {
  it("lists only the subagent's things, draws no × and closes nothing by middle click, and offers no Close or Open in More", async () => {
    await seat();
    childRow("kid", [wrote("r2", "notes"), wrote("r1", "grid")]);
    await show("kid");
    const row = within(tabRow());
    expect(row.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Travel budget", "Run of show"]);
    expect(row.queryByRole("button", { name: /^Close/ })).toBeNull();
    fireEvent(row.getAllByRole("tab")[0], new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    await act(async () => {});
    expect(host.current!.calls.some((call) => call.method === "work.canvas.close")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: /Close|Open/ })).toBeNull();
  });

  it("draws a thing with no item yet as a tab under its kind's name, over its kind's bones", async () => {
    await seat();
    childRow("kid", [wrote("r9")]);
    await show("kid");
    expect(within(tabRow()).getByText("Document")).toBeTruthy();
    expect(document.querySelector("[data-watch-unseated='r9'] [data-canvas-skeleton]")).toBeTruthy();
  });

  it("an item another opens while the subagent shows takes neither view", async () => {
    const view = await seat();
    selectItem("t1", "notes");
    childRow("kid", [wrote("r1", "grid")]);
    await show("kid");
    act(() => host.current!.push([GRID, NOTES, canvasItem("third")], "third"));
    expect(screen.getByLabelText("Cell of Travel budget")).toBeTruthy();
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    expect(canvasOf("t1").selected).toBe("notes");
    view.unmount();
  });
});

describe("Follow", () => {
  it("leaves on his press in the file, shows Follow at the tab row's end, and Follow rejoins", async () => {
    await seat();
    childRow("kid", [wrote("r2", "notes"), wrote("r1", "grid")]);
    await show("kid");
    expect(screen.queryByRole("button", { name: "Follow" })).toBeNull();
    fireEvent.pointerDown(await screen.findByLabelText("Cell of Run of show"));
    const follow = await screen.findByRole("button", { name: "Follow" });
    expect(tabRow().contains(follow)).toBe(true);
    // Writes still land; the pane stays where he put it.
    await act(async () => childRow("kid", [wrote("r1", "grid"), wrote("r2", "notes")]));
    expect(screen.getByLabelText("Cell of Run of show")).toBeTruthy();
    fireEvent.click(follow);
    expect(await screen.findByLabelText("Cell of Travel budget")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Follow" })).toBeNull();
  });

  it("leaves Follow on a press anywhere in the item, its bar's tools and its portals as its body, and keeps his file once its ref leaves the record", async () => {
    await seat();
    childRow("kid", [wrote("r2", "notes"), wrote("r1", "grid")]);
    await show("kid");
    await screen.findByLabelText("Cell of Run of show");
    fireEvent.pointerDown(document.querySelector<HTMLElement>("[data-canvas-pane]")!);
    expect(await screen.findByRole("button", { name: "Follow" })).toBeTruthy();
    // The record moves on and its eight no longer hold his file: the paused view keeps it while it is open.
    await act(async () => childRow("kid", [wrote("r1", "grid")]));
    expect(screen.getByLabelText("Cell of Run of show")).toBeTruthy();
  });

  it("a press on another tab leaves Follow, and one on the tab the subagent is on rejoins", async () => {
    await seat();
    childRow("kid", [wrote("r2", "notes"), wrote("r1", "grid")]);
    await show("kid");
    fireEvent.pointerDown(within(tabRow()).getByRole("tab", { name: /Travel budget/ }), { button: 0 });
    expect(await screen.findByRole("button", { name: "Follow" })).toBeTruthy();
    expect(screen.getByLabelText("Cell of Travel budget")).toBeTruthy();
    fireEvent.pointerDown(within(tabRow()).getByRole("tab", { name: /Run of show/ }), { button: 0 });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Follow" })).toBeNull());
  });
});

describe("Follow to a thing with no tab yet", () => {
  async function pressFollowOnUnseated() {
    await seat();
    childRow("kid", [wrote("r2", "notes")]);
    await show("kid");
    fireEvent.pointerDown(await screen.findByLabelText("Cell of Run of show"));
    const follow = await screen.findByRole("button", { name: "Follow" });
    // The newest thing has no item: Follow shows it over its bones while the seat asks for its tab.
    await act(async () => childRow("kid", [wrote("r9"), wrote("r2", "notes")]));
    const heard = vi.fn();
    const off = onRejoin("t1", GRID.id, heard);
    fireEvent.click(follow);
    await waitFor(() => expect(host.seats.at(-1)).toEqual({ sessionId: "kid", ref: "r9" }));
    expect(heard).not.toHaveBeenCalled();
    return { heard, off };
  }

  it("brings its last place into view once the seat answers its item", async () => {
    const { heard, off } = await pressFollowOnUnseated();
    await act(async () => host.answer!.resolve({ item: GRID }));
    expect(await screen.findByLabelText("Cell of Travel budget")).toBeTruthy();
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });

  it("drops it when he takes over before the seat answers", async () => {
    const { heard, off } = await pressFollowOnUnseated();
    fireEvent.pointerDown(within(tabRow()).getByRole("tab", { name: /Run of show/ }), { button: 0 });
    expect(await screen.findByRole("button", { name: "Follow" })).toBeTruthy();
    await act(async () => host.answer!.resolve({ item: GRID }));
    expect(heard).not.toHaveBeenCalled();
    off();
  });
});

describe("the place a following view goes to", () => {
  const byPath = (seq: number) => act(() => applyTouch("local", { push: "work.touch", pane: "t1", by: "kid", ref: "r9", effect: "write", where: { block: 4 }, seq, at: 0 }));
  /** What a body of the item would read on its rejoin: the place last written there. */
  function placeHeard(item: string) {
    const heard: unknown[] = [];
    const off = onRejoin("t1", item, () => heard.push(touchOf("local", "t1", item, "kid")?.where ?? null));
    return { heard, off };
  }

  it("hears a write by path that reaches the window after the tab opened as the item's own touch, seated by the reply or by the host's push", async () => {
    for (const how of ["reply", "push"] as const) {
      resetTouches();
      childRow("kid", [wrote("r9")]);
      const view = await seat();
      await show("kid");
      const heard: unknown[] = [];
      const off = onItemTouch("local", "t1", GRID.id, (touch) => heard.push(touch.where));
      await waitFor(() => expect(host.seats.at(-1)).toEqual({ sessionId: "kid", ref: "r9" }));
      if (how === "reply") await act(async () => host.answer!.resolve({ item: GRID }));
      else await act(async () => childRow("kid", [wrote("r9", "grid")]));
      await screen.findByLabelText("Cell of Travel budget");
      // The host queued it under the ref alone, before it knew the item; it lands now.
      act(() => applyTouch("local", { push: "work.touch", pane: "t1", by: "kid", ref: "r9", effect: "write", where: { block: 6 }, seq: 50, at: 0 }));
      expect(heard).toEqual([{ block: 6 }]);
      expect(touchOf("local", "t1", GRID.id, "kid")?.where).toEqual({ block: 6 });
      off();
      act(() => subagentPort.closeSubagent("t1"));
      view.unmount();
      resetCanvasStore();
    }
  });

  it("goes to B's place when the view goes from A to B on one file, the body kept mounted", async () => {
    childRow("kid", [wrote("r1", "grid")]);
    childRow("sib", [wrote("r5", "grid")]);
    await seat();
    act(() => applyTouch("local", { push: "work.touch", pane: "t1", by: "kid", ref: "r1", item: "grid", effect: "write", where: { block: 2 }, seq: 1, at: 0 }));
    act(() => applyTouch("local", { push: "work.touch", pane: "t1", by: "sib", ref: "r5", item: "grid", effect: "write", where: { block: 9 }, seq: 2, at: 0 }));
    const heard: unknown[] = [];
    // A rejoin an earlier test left owed reaches this listener as it registers, with no view: it is not this test's.
    const off = onRejoin("t1", GRID.id, () => {
      const child = watchOf("t1")?.child;
      if (child) heard.push(touchOf("local", "t1", GRID.id, child)?.where);
    });
    await show("kid");
    await screen.findByLabelText("Cell of Travel budget");
    const mounts = grid.mounts;
    await show("sib");
    await waitFor(() => expect(heard).toEqual([{ block: 2 }, { block: 9 }]));
    expect(grid.mounts).toBe(mounts);
    off();
  });

  it("takes a write by path, kept under its ref, to its item once the seat answers it", async () => {
    childRow("kid", [wrote("r9")]);
    await seat();
    await show("kid");
    byPath(1);
    const { heard, off } = placeHeard(GRID.id);
    await waitFor(() => expect(host.seats.at(-1)).toEqual({ sessionId: "kid", ref: "r9" }));
    await act(async () => host.answer!.resolve({ item: GRID }));
    await screen.findByLabelText("Cell of Travel budget");
    expect(heard).toEqual([{ block: 4 }]);
    off();
  });

  it("goes there when the host's own pushes name the item before the seat answers, the opening body replaced", async () => {
    childRow("kid", [wrote("r9")]);
    await seat();
    await show("kid");
    byPath(1);
    const { heard, off } = placeHeard(GRID.id);
    await waitFor(() => expect(document.querySelector("[data-watch-unseated='r9']")).toBeTruthy());
    await act(async () => childRow("kid", [wrote("r9", "grid")]));
    await screen.findByLabelText("Cell of Travel budget");
    expect(document.querySelector("[data-watch-unseated]")).toBeNull();
    expect(heard).toEqual([{ block: 4 }]);
    off();
  });

  it("goes to the place last written in the file dwell moves it to", async () => {
    childRow("kid", [wrote("r2", "notes"), wrote("r1", "grid")]);
    await seat();
    await show("kid");
    await screen.findByLabelText("Cell of Run of show");
    // A write on the sheet, off screen while the notes show; then the record moves the view there.
    act(() => applyTouch("local", { push: "work.touch", pane: "t1", by: "kid", ref: "r1", item: "grid", effect: "write", where: { block: 7 }, seq: 1, at: 0 }));
    const { heard, off } = placeHeard(GRID.id);
    await act(async () => childRow("kid", [wrote("r1", "grid"), wrote("r2", "notes")]));
    await screen.findByLabelText("Cell of Travel budget");
    expect(heard).toEqual([{ block: 7 }]);
    off();
  });
});

describe("Back's reach", () => {
  it("goes Back on ⌘W from anywhere in the view, never closing the item or the thread, and on Escape from the tab row", async () => {
    await seat();
    childRow("kid", [wrote("r1", "grid")]);
    await show("kid");
    expect(canvasClosePort.run(screen.getByTestId("composer-kid"))).toBe(true);
    await act(async () => {});
    expect(subagentPort.shownOf("t1")).toBeNull();
    expect(host.current!.calls.some((call) => call.method === "work.canvas.close")).toBe(false);
    await show("kid");
    fireEvent.keyDown(within(tabRow()).getByText("Travel budget"), { key: "Escape" });
    await act(async () => {});
    expect(subagentPort.shownOf("t1")).toBeNull();
  });

  it("returns the focus to the control that opened the view", async () => {
    await seat();
    childRow("kid", []);
    const opener = screen.getByTestId("opener");
    opener.focus();
    await show("kid", { from: opener });
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    expect(document.activeElement).toBe(opener);
  });

  it("opens folded on the file in a narrow pane, with Back leading the tab row, and the toggle lays the conversation over it", async () => {
    await seat();
    childRow("kid", [wrote("r1", "grid")]);
    const shell = document.querySelector<HTMLElement>("[data-board]")!.parentElement!;
    vi.spyOn(shell, "getBoundingClientRect").mockReturnValue({ width: 500, height: 600, top: 0, left: 0, right: 500, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
    await show("kid");
    expect(document.querySelector("[data-chat]")?.hasAttribute("inert")).toBe(true);
    const back = tabRow().querySelector<HTMLElement>("[data-watch-back]")!;
    expect(back.className).not.toContain("hidden");
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    expect(document.querySelector("[data-chat]")?.hasAttribute("inert")).toBe(false);
    // Open over the file, Back stays the tab row's alone (the head's yields by the same container query).
    expect(tabRow().querySelector("[data-watch-back]")?.className).toContain("@max-[680px]/split:inline-flex");
    expect(canvasOf("t1").folded).toBe(false);
  });

  it("opens with the conversation showing for a thread that was folded, and Back folds it again", async () => {
    await seat();
    setFolded("t1", true);
    childRow("kid", [wrote("r1", "grid")]);
    await show("kid");
    expect(document.querySelector("[data-chat]")?.hasAttribute("inert")).toBe(false);
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    expect(document.querySelector("[data-chat]")?.hasAttribute("inert")).toBe(true);
  });
});

describe("asks while a subagent shows", () => {
  it("the shown subagent is the thread on screen: the thread's own ask toasts, the subagent's does not", async () => {
    await seat();
    expect(seatedSession()).toBe("t1");
    childRow("kid", [wrote("r1", "grid")]);
    await show("kid");
    expect(seatedSession()).toBe("kid");
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    expect(seatedSession()).toBe("t1");
  });
});

describe("Ask in the view", () => {
  it("puts the chip in the shown subagent's composer, and each session keeps its own across A, B and Back; History stays the item's", async () => {
    await seat();
    childRow("a", [wrote("r1", "grid")]);
    childRow("b", [wrote("r1", "grid")]);
    const chip = (label: string) => ({ kind: "cells", label, source: GRID.source, itemId: "grid" }) as never;
    await show("a");
    await screen.findByLabelText("Cell of Travel budget");
    act(() => grid.shell!.ask!(chip("A1")));
    await show("b");
    act(() => grid.shell!.ask!(chip("B1")));
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    act(() => grid.shell!.ask!(chip("T1")));
    expect(contextChipsOf("a").map((c) => c.label)).toEqual(["A1"]);
    expect(contextChipsOf("b").map((c) => c.label)).toEqual(["B1"]);
    expect(contextChipsOf("t1").map((c) => c.label)).toEqual(["T1"]);
    expect(grid.mounts).toBe(1);
    // History opens on the thread's pane, from a subagent's view as from the thread's.
    await show("a");
    await act(async () => grid.shell!.openHistory());
    expect(host.current!.calls.find((call) => call.method === "work.canvas.open")?.params).toMatchObject({ sessionId: "t1", kind: "history" });
  });
});

describe("what the subagents touch", () => {
  const rootRow = () => sessionStore.adopt({ id: "t1", parentId: null, environmentId: "local", status: "idle", archived: false, workspaceId: "w1", projectId: null, scope: "work", title: "The thread", createdAt: 0, updatedAt: 0 } as never);
  const touched = (by: string, item: string, seq: number) => act(() => applyTouch("local", { push: "work.touch", pane: "t1", by, ref: `r-${item}`, item, effect: "write", seq, at: 0 }));

  it("watches the pane while a child keeps a record, and lets go when the seat goes", async () => {
    rootRow();
    childRow("kid", [wrote("r1", "grid")]);
    const view = await seat();
    expect(host.watched).toEqual([{ sessionId: "t1", on: true }]);
    view.unmount();
    expect(host.watched.at(-1)).toEqual({ sessionId: "t1", on: false });
  });

  it("draws working's still dot in a busy tab's glyph slot, in both shapes, and names it being written", async () => {
    rootRow();
    childRow("kid", [wrote("r1", "grid")]);
    const view = await seat();
    touched("kid", "grid", 1);
    const tab = within(tabRow()).getByRole("tab", { name: /Travel budget, being written/ });
    expect(tab.querySelector("[data-tab-busy] [data-slot='working-dot']")).toBeTruthy();
    expect(within(tabRow()).getByRole("tab", { name: "Run of show" }).querySelector("[data-tab-busy]")).toBeNull();
    view.unmount();
    resetCanvasStore();
    await seat([GRID]);
    touched("kid", "grid", 2);
    expect(document.querySelector("[data-canvas-title] [data-tab-busy]")).toBeTruthy();
    expect(document.querySelector("[data-canvas-title]")?.textContent).toContain("being written");
  });

  it("draws the agents at work beside the people, ringed in their hue, three then a count; a press opens one; its own view leaves it out", async () => {
    rootRow();
    const kids = ["k1", "k2", "k3", "k4", "k5"];
    for (const kid of kids) childRow(kid, [wrote("r1", "grid")]);
    const off = subagentPort.seat("t1");
    await seat();
    selectItem("t1", "grid");
    await screen.findByLabelText("Cell of Travel budget");
    touched("k1", "grid", 1);
    const face = document.querySelector<HTMLElement>("[data-agent='k1']")!;
    expect(face.getAttribute("aria-label")).toBe("Agent k1");
    expect(face.style.boxShadow).toContain("var(--presence-1)");
    kids.slice(1, 4).forEach((kid, i) => touched(kid, "grid", i + 2));
    // Four in all: three faces, then a count.
    expect(document.querySelectorAll("[data-agent]")).toHaveLength(3);
    expect(document.querySelector("[data-canvas-bar] [role='group']")?.textContent).toContain("+1");
    touched("k5", "grid", 9);
    expect(document.querySelectorAll("[data-agent]")).toHaveLength(3);
    expect(document.querySelector("[data-canvas-bar] [role='group']")?.textContent).toContain("+2");
    await act(() => fireEvent.click(document.querySelector<HTMLElement>("[data-agent]")!));
    const shown = subagentPort.shownOf("t1")!.id;
    expect(kids).toContain(shown);
    await act(async () => {});
    expect(document.querySelector(`[data-agent='${shown}']`)).toBeNull();
    off();
  });

  it("names a thing with no item yet as the watch answered it", async () => {
    rootRow();
    host.names = [{ by: "kid", ref: "r9", kind: "document", title: "Budget notes.md" }];
    childRow("kid", [wrote("r9")]);
    await seat();
    await show("kid");
    expect(await within(tabRow()).findByText("Budget notes.md")).toBeTruthy();
  });

  it("asks the watch again for the name of a thing the record gains after it began, once, and names it in a refusal", async () => {
    rootRow();
    childRow("kid", [wrote("r2", "notes")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.watched).toHaveLength(1));
    host.names = [{ by: "kid", ref: "r9", kind: "document", title: "Budget notes.md" }];
    await act(async () => childRow("kid", [wrote("r9"), wrote("r2", "notes")]));
    expect(await within(tabRow()).findByText("Budget notes.md")).toBeTruthy();
    expect(host.watched).toEqual([{ sessionId: "t1", on: true }, { sessionId: "t1", on: true }]);
    await act(async () => host.answer!.reject(new Error("The box is not answering.")));
    await waitFor(() => expect(document.querySelector("[data-canvas-failed]")?.textContent).toContain("Couldn't open Budget notes.md"));
    await act(async () => childRow("kid", [wrote("r9"), wrote("r2", "notes")]));
    expect(host.watched).toHaveLength(2);
  });
});

// renderer-over-time.md: a push re-renders only what it changed. The seat reads its child's record and its pane's
// busy agents as primitives, so an equal push and another child's push render nothing, and a touch of the open item
// renders once when it changes who is at work there, then nothing for the same agent's next touch.
describe("what a push renders", () => {
  it("renders nothing for an equal push or another child's push, the body once for the open item's first touch, and nothing for its next", async () => {
    sessionStore.adopt({ id: "t1", parentId: null, environmentId: "local", status: "idle", archived: false, workspaceId: "w1", projectId: null, scope: "work", title: "The thread", createdAt: 0, updatedAt: 0 } as never);
    childRow("kid", [wrote("r1", "grid")]);
    childRow("sib", [wrote("r2", "notes")]);
    host.current = fakeHost([GRID, NOTES], host as never);
    const kinds = await gridKinds();
    let commits = 0;
    render(
      <Profiler id="seat" onRender={() => void commits++}>
        <Seat kinds={kinds} />
      </Profiler>,
    );
    await waitFor(() => expect(canvasOf("t1").loaded).toBe(true));
    await show("kid");
    await screen.findByLabelText("Cell of Travel budget");
    await act(async () => {});
    const at = () => {
      const n = { commits, body: grid.renders };
      commits = 0;
      grid.renders = 0;
      return n;
    };
    at();
    await act(async () => childRow("kid", [wrote("r1", "grid")]));
    expect(at(), "an equal push of the shown child").toEqual({ commits: 0, body: 0 });
    await act(async () => childRow("sib", [wrote("r2", "notes"), wrote("r3", "notes")]));
    expect(at(), "another child's push").toEqual({ commits: 0, body: 0 });
    await act(async () => applyTouch("local", { push: "work.touch", pane: "t1", by: "sib", ref: "r9", item: "grid", effect: "write", seq: 1, at: 0 }));
    // The seat draws the face in the bar (the bar then measures itself), the body once.
    const first = at();
    expect(first.commits, "the open item's first touch").toBeGreaterThan(0);
    expect(first.body, "the open item's first touch").toBe(1);
    expect(document.querySelector("[data-agent='sib']")).toBeTruthy();
    await act(async () => applyTouch("local", { push: "work.touch", pane: "t1", by: "sib", ref: "r9", item: "grid", effect: "write", seq: 2, at: 0 }));
    expect(at(), "the same agent's next touch").toEqual({ commits: 0, body: 0 });
  });
});

describe("a thing with no tab yet", () => {
  it("asks its host for a tab under the subagent's id, says Opening over the kind's bones meanwhile, and shows the item it answers", async () => {
    host.names = [{ by: "kid", ref: "r9", kind: "document", title: "Budget notes.md" }];
    childRow("kid", [wrote("r9")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toEqual([{ sessionId: "kid", ref: "r9" }]));
    const unseated = document.querySelector<HTMLElement>("[data-watch-unseated='r9']")!;
    expect(unseated.querySelector("[data-canvas-skeleton]")).toBeTruthy();
    expect(within(unseated).getByText("Opening Budget notes.md")).toBeTruthy();
    expect(within(unseated).queryByRole("button", { name: "Cancel" })).toBeNull();
    await act(async () => host.answer!.resolve({ item: GRID }));
    expect(await screen.findByLabelText("Cell of Travel budget")).toBeTruthy();
    expect(document.querySelector("[data-watch-unseated]")).toBeNull();
  });

  it("says a refusal as the kind's failed Empty with Retry, the tab cap's sentence among them, and Retry asks again", async () => {
    childRow("kid", [wrote("r9")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toHaveLength(1));
    await act(async () => host.answer!.reject(new Error("This thread has 32 items open. Close one to open another.")));
    const failed = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-canvas-failed]");
      expect(found).toBeTruthy();
      return found!;
    });
    expect(failed.textContent).toContain("Couldn't open this document");
    expect(failed.textContent).toContain("32 items open");
    await act(async () => fireEvent.click(within(failed).getByRole("button", { name: "Retry" })));
    await waitFor(() => expect(host.seats).toHaveLength(2));
  });
});

describe("a copy of another computer's file", () => {
  const COPY = { host: "env_mac", at: Date.UTC(2026, 10, 30, 20, 4) };
  const link = { transport: "open" as string };
  beforeEach(async () => {
    link.transport = "open";
    const { registry } = await import("../../lib/connection");
    Object.assign(registry, {
      subscribe: () => () => undefined,
      statusOf: () => ({ transport: link.transport, attempts: 2, lastHello: null }),
      environment: () => ({ name: "Landon's Mac" }),
    });
  });

  it("says it is a copy, as of when, in its quiet line while its holder answers; Retry reads it again", async () => {
    childRow("kid", [wrote("r1", "grid")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toEqual([{ sessionId: "kid", ref: "r1" }]));
    await act(async () => host.answer!.resolve({ item: GRID, copy: COPY }));
    const line = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-quiet-line]");
      expect(found).toBeTruthy();
      return found!;
    });
    expect(line.textContent).toContain("A copy");
    expect(line.textContent).toContain("as of");
    expect(line.textContent).not.toContain("Mac");
    await act(async () => fireEvent.click(within(line).getByRole("button", { name: "Retry" })));
    // His press reads the file again from its computer: the second ask is a fresh one.
    await waitFor(() => expect(host.seats).toEqual([{ sessionId: "kid", ref: "r1" }, { sessionId: "kid", ref: "r1", fresh: true }]));
    // A Retry that could not read the file again says why, the copy's time kept.
    await act(async () => host.answer!.reject(new Error("The file was moved or deleted on the Mac.")));
    await waitFor(() => expect(document.querySelector('[data-canvas-state="failed"]')?.textContent).toContain("Couldn't read it again"));
    expect(document.querySelector('[data-canvas-state="failed"]')?.textContent).toContain("A copy as of");
  });

  it("takes a Retry made in another window: the item's rev moves, the seat is asked again (not fresh), and the body mounts again on the new copy under its date", async () => {
    childRow("kid", [wrote("r1", "grid")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toEqual([{ sessionId: "kid", ref: "r1" }]));
    await act(async () => host.answer!.resolve({ item: GRID, copy: COPY }));
    await waitFor(() => expect(document.querySelector("[data-quiet-line]")?.textContent).toContain("A copy"));
    const mounts = grid.mounts;
    // Another window's Retry wrote the copy again: this window hears only the item's new rev.
    act(() => applyCanvasPush({ sessionId: "t1", items: [{ ...GRID, rev: GRID.rev + 1 }, NOTES] }));
    await waitFor(() => expect(host.seats).toEqual([{ sessionId: "kid", ref: "r1" }, { sessionId: "kid", ref: "r1" }]));
    const later = COPY.at + 2 * 3_600_000;
    await act(async () => host.answer!.resolve({ item: { ...GRID, rev: GRID.rev + 1 }, copy: { ...COPY, at: later } }));
    await waitFor(() => expect(document.querySelector("[data-quiet-line]")?.textContent).toContain(`as of ${dayTime(later)}`));
    expect(grid.mounts).toBe(mounts + 1);
  });

  it("asks again for a rev that came while a check was out once it settles, and for one that failed once the link opens again, never fresh", async () => {
    childRow("kid", [wrote("r1", "grid")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toHaveLength(1));
    await act(async () => host.answer!.resolve({ item: GRID, copy: COPY }));
    act(() => applyCanvasPush({ sessionId: "t1", items: [{ ...GRID, rev: GRID.rev + 1 }, NOTES] }));
    await waitFor(() => expect(host.seats).toHaveLength(2));
    // Another rev while that check is out: nothing more is asked until it settles, then the newer rev is.
    act(() => applyCanvasPush({ sessionId: "t1", items: [{ ...GRID, rev: GRID.rev + 2 }, NOTES] }));
    expect(host.seats).toHaveLength(2);
    await act(async () => host.answer!.resolve({ item: GRID, copy: COPY }));
    await waitFor(() => expect(host.seats).toHaveLength(3));
    // That check's reply is lost: nothing is asked again until the link opens again.
    await act(async () => host.answer!.reject(new Error("The box is not answering.")));
    await act(async () => new Promise((done) => setTimeout(done, 10)));
    expect(host.seats).toHaveLength(3);
    act(() => host.opens.forEach((open) => open()));
    await waitFor(() => expect(host.seats).toHaveLength(4));
    expect(host.seats.every((ask) => !(ask as { fresh?: boolean }).fresh)).toBe(true);
  });

  it("keeps the reader mounted after a Retry through Back and the subagent again, the thread and the subagent on one item", async () => {
    childRow("kid", [wrote("r1", "grid")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toHaveLength(1));
    await act(async () => host.answer!.resolve({ item: GRID, copy: COPY }));
    const line = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-quiet-line]");
      expect(found).toBeTruthy();
      return found!;
    });
    await act(async () => fireEvent.click(within(line).getByRole("button", { name: "Retry" })));
    await waitFor(() => expect(host.seats).toHaveLength(2));
    const before = grid.mounts;
    await act(async () => host.answer!.resolve({ item: GRID, copy: { ...COPY, at: COPY.at + 60_000 } }));
    await waitFor(() => expect(grid.mounts).toBe(before + 1));
    const mounts = grid.mounts;
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    await waitFor(() => expect(document.querySelector("[data-watch-column]")).toBeNull());
    await show("kid");
    await screen.findByLabelText("Cell of Travel budget");
    expect(grid.mounts).toBe(mounts);
  });

  it("keeps the copy's line and its no-Share, no-History in the thread's own view on Back, the item one copy in every view", async () => {
    childRow("kid", [wrote("r1", "grid")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toHaveLength(1));
    await act(async () => host.answer!.resolve({ item: GRID, copy: COPY }));
    await waitFor(() => expect(document.querySelector("[data-quiet-line]")?.textContent).toContain("A copy"));
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    await waitFor(() => expect(document.querySelector("[data-watch-column]")).toBeNull());
    expect(document.querySelector("[data-quiet-line]")?.textContent).toContain("A copy");
    expect(grid.copy).toBe(true);
  });

  it("checks the copy again after a Retry when its rev moved while the fresh read was out", async () => {
    childRow("kid", [wrote("r1", "grid")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toHaveLength(1));
    await act(async () => host.answer!.resolve({ item: GRID, copy: COPY }));
    const line = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-quiet-line]");
      expect(found).toBeTruthy();
      return found!;
    });
    await act(async () => fireEvent.click(within(line).getByRole("button", { name: "Retry" })));
    await waitFor(() => expect(host.seats).toHaveLength(2));
    // The host bumps the rev before its fresh answer lands: the check waits, then runs once the Retry settles.
    act(() => applyCanvasPush({ sessionId: "t1", items: [{ ...GRID, rev: GRID.rev + 1 }, NOTES] }));
    expect(host.seats).toHaveLength(2);
    await act(async () => host.answer!.resolve({ item: GRID, copy: { ...COPY, at: COPY.at + 60_000 } }));
    await waitFor(() => expect(host.seats).toHaveLength(3));
    expect((host.seats[2] as { fresh?: boolean }).fresh).toBeUndefined();
  });

  it("hides Share and History on a copy", async () => {
    childRow("kid", [wrote("r1", "grid")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toHaveLength(1));
    await act(async () => host.answer!.resolve({ item: GRID, copy: COPY }));
    await screen.findByLabelText("Cell of Travel budget");
    await waitFor(() => expect(document.querySelector("[data-quiet-line]")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /History/ })).toBeNull();
    expect(grid.copy).toBe(true);
  });

  it("keeps the last copy under one line that names its holder while the holder's link is down", async () => {
    link.transport = "closed";
    const attached = vi.spyOn(sessionStore, "attachedEnvironmentFor").mockReturnValue("mac");
    childRow("kid", [wrote("r1", "grid")]);
    await seat();
    await show("kid");
    await waitFor(() => expect(host.seats).toHaveLength(1));
    await act(async () => host.answer!.resolve({ item: GRID, copy: COPY }));
    await waitFor(() => expect(document.querySelector('[data-canvas-state="needs"]')?.textContent).toContain("Landon's Mac is not answering"));
    expect(document.querySelector('[data-canvas-state="needs"]')?.textContent).toContain("A copy as of");
    expect(screen.getByLabelText("Cell of Travel budget")).toBeTruthy();
    expect(document.querySelector("[data-quiet-line]")).toBeNull();
    attached.mockRestore();
  });
});

describe("the focus", () => {
  it("goes to the tab the view shows after Follow by a key, the button gone from under it", async () => {
    await seat();
    childRow("kid", [wrote("r2", "notes"), wrote("r1", "grid")]);
    await show("kid");
    fireEvent.pointerDown(await screen.findByLabelText("Cell of Run of show"));
    const follow = await screen.findByRole("button", { name: "Follow" });
    follow.focus();
    await act(async () => fireEvent.click(follow, { detail: 0 }));
    await act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))));
    expect(document.activeElement?.getAttribute("aria-selected")).toBe("true");
  });

  it("goes to the lone title after Follow by a key, which draws the house focus ring", async () => {
    await seat();
    childRow("kid", [wrote("r1", "grid")]);
    await show("kid");
    fireEvent.pointerDown(await screen.findByLabelText("Cell of Travel budget"));
    const follow = await screen.findByRole("button", { name: "Follow" });
    follow.focus();
    await act(async () => fireEvent.click(follow, { detail: 0 }));
    await act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))));
    expect(document.activeElement?.hasAttribute("data-canvas-title")).toBe(true);
    expect(document.activeElement?.classList.contains("focus-ring")).toBe(true);
  });

  it("goes to Back in the tab row when the view opens folded on its file, its conversation inert", async () => {
    await seat();
    childRow("kid", [wrote("r1", "grid")]);
    const shell = document.querySelector<HTMLElement>("[data-board]")!.parentElement!;
    vi.spyOn(shell, "getBoundingClientRect").mockReturnValue({ width: 500, height: 600, top: 0, left: 0, right: 500, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
    await show("kid");
    expect(document.activeElement).toBe(tabRow().querySelector("[data-watch-back]"));
  });

  it("finds a face that opened the view again by its agent on Back, and the thread's composer when it has gone", async () => {
    await seat();
    childRow("kid", []);
    const gone = document.createElement("button");
    gone.setAttribute("data-agent", "kid");
    await show("kid", { from: gone });
    await act(() => fireEvent.click(screen.getByTestId("column-back")));
    expect(document.activeElement).toBe(screen.getByTestId("composer-t1"));
  });

  it("unfolds a folded conversation for the focus-composer key and puts the caret in the subagent's composer", async () => {
    const { composerOnScreen } = await import("../../lib/shownSubagent");
    await seat();
    childRow("kid", [wrote("r1", "grid")]);
    await show("kid");
    act(() => fireEvent.click(screen.getByRole("button", { name: "Conversation" })));
    expect(document.querySelector("[data-chat]")?.hasAttribute("inert")).toBe(true);
    let handed: HTMLElement | null = null;
    act(() => void (handed = composerOnScreen(screen.getByTestId("composer-t1"))));
    expect(handed).toBeNull();
    await act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))));
    expect(document.querySelector("[data-chat]")?.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId("composer-kid"));
  });
});
