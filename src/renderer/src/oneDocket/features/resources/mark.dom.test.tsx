// @vitest-environment jsdom
/**
 * The Resources tab's dot and the fold control's (mark.tsx), against hosts that answer what the test says: nothing
 * for what was there before he first looked, a dot for a resource made since, cleared by having the face before him
 * and kept across a restart; a resource made while he looks raises none; no timer asks.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaneVisibilityContext } from "../../../hooks/paneVisibility";
import { sessionStore } from "../../../lib/tcserver/store";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { resourcesSeenTo } from "../master/faceMemory";
import { ResourcesMark, ResourcesUnseen, resetResourceNews, useNewerResources } from "./mark";
import { askOne } from "./useMade";

vi.mock("./useMade", async (original) => ({ ...(await original<typeof import("./useMade")>()), askOne: vi.fn() }));

const asks = vi.mocked(askOne);
/** What the master's computers hold now: the times its resources were made. Null: no computer answers. */
let made: number[] | null = [];
const meta = (over: Partial<SessionMeta>) => act(() => sessionStore.adopt({ id: "m1", environmentId: "local", status: "watching", archived: false, isMaster: true, workspaceId: "w1", projectId: null, createdAt: 1, updatedAt: 1, ...over } as SessionMeta, { created: true }));
/** A thread of the batch starts or ends a turn: the tab's signal. */
const turn = (status: SessionMeta["status"]) => meta({ id: "t1", isMaster: false, masterId: "m1", status });
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const dot = () => document.querySelector("[data-slot=unread-mark]");

function Tab({ front, shown = true }: { front: boolean; shown?: boolean }) {
  return (
    <PaneVisibilityContext.Provider value={shown}>
      <button type="button">
        Resources
        <ResourcesMark masterId="m1" environmentId="local" front={front} />
      </button>
      <output data-testid="newer">{useNewerResources("m1", "local")}</output>
    </PaneVisibilityContext.Provider>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
  sessionStore.reset();
  resetResourceNews();
  made = [];
  asks.mockReset();
  asks.mockImplementation(async (at, ask) => ({ at, environmentId: ask.environmentId, list: made ? { rows: made.map((madeAt) => ({ madeAt })) as never, counts: {} } : null, ...(made ? {} : { why: "offline" as const }) }));
  meta({});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the Resources tab's dot", () => {
  it("raises nothing for what the master held before he first looked, and keeps how far he is", async () => {
    made = [40, 100];
    render(<Tab front={false} />);
    await settle();
    expect(dot()).toBeNull();
    expect(screen.getByRole("button", { name: "Resources" })).toBeTruthy();
    expect(resourcesSeenTo("w1", "m1")).toBe(100);
    // Asked for the newest unpinned few, by the master's scope.
    expect(asks.mock.calls[0]!.slice(1)).toEqual([{ environmentId: "local", scope: { master: "m1" } }, [], "", undefined, { pinned: false, limit: 5 }]);
  });

  it("shows for a resource made since, says so in the tab's name, and clears when he has the face before him", async () => {
    made = [100];
    const view = render(<Tab front={false} />);
    await settle();
    made = [100, 200];
    turn("running");
    await settle(15_000);
    expect(dot()).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resources: a new resource" })).toBeTruthy();
    expect(resourcesSeenTo("w1", "m1")).toBe(100);

    // He opens the face, a moment after the last ask: the dot goes and what the hosts already said is seen at once.
    view.rerender(<Tab front />);
    expect(dot()).toBeNull();
    expect(resourcesSeenTo("w1", "m1")).toBe(200);

    // He leaves: it stays cleared.
    view.rerender(<Tab front={false} />);
    await settle(15_000);
    expect(dot()).toBeNull();
    expect(screen.getByRole("button", { name: "Resources" })).toBeTruthy();
  });

  it("asks the hosts the moment he opens the face, so a resource made since the last ask is before him and seen", async () => {
    made = [100];
    const view = render(<Tab front={false} />);
    await settle();
    await settle(5_000);
    made = [100, 250];
    const before = asks.mock.calls.length;
    view.rerender(<Tab front />);
    await settle();
    expect(asks.mock.calls.length).toBe(before + 1);
    expect(resourcesSeenTo("w1", "m1")).toBe(250);
    expect(screen.getByTestId("newer").textContent).toBe("1");
    view.rerender(<Tab front={false} />);
    await settle(15_000);
    expect(dot()).toBeNull();
  });

  it("raises nothing for a resource made while he looks, and tells the face to read its list again", async () => {
    made = [100];
    const view = render(<Tab front />);
    await settle();
    expect(screen.getByTestId("newer").textContent).toBe("0");
    made = [100, 300];
    turn("running");
    await settle(15_000);
    expect(screen.getByTestId("newer").textContent).toBe("1");
    expect(resourcesSeenTo("w1", "m1")).toBe(300);
    view.rerender(<Tab front={false} />);
    await settle(15_000);
    expect(dot()).toBeNull();
  });

  it("holds across a restart: a resource made while the window was closed still shows, one he saw does not", async () => {
    made = [100];
    const first = render(<Tab front />);
    await settle();
    first.unmount();
    // The window forgets; its return record does not.
    resetResourceNews();
    made = [100, 400];
    const again = render(<Tab front={false} />);
    await settle();
    expect(dot()).toBeTruthy();
    again.unmount();
    resetResourceNews();
    window.localStorage.setItem("probe", "1");
    made = [100];
    render(<Tab front={false} />);
    await settle();
    expect(dot()).toBeNull();
  });

  it("keeps the mark for a master that lives in a project and carries no workspace of its own, as most of his do", async () => {
    meta({ workspaceId: null });
    made = [100];
    const first = render(<Tab front={false} />);
    await settle();
    // Kept under the same empty key the page keeps the face he left under.
    expect(resourcesSeenTo("", "m1")).toBe(100);
    first.unmount();
    resetResourceNews();
    made = [100, 400];
    render(<Tab front={false} />);
    await settle();
    expect(dot()).toBeTruthy();
  });

  it("raises nothing for a new resource he already opened, on this computer or another: the host keeps that mark", async () => {
    made = [100];
    render(<Tab front={false} />);
    await settle();
    asks.mockImplementation(async (at, ask) => ({ at, environmentId: ask.environmentId, list: { rows: [{ madeAt: 100 }, { madeAt: 200, seen: true }] as never, counts: {} } }));
    turn("running");
    await settle(15_000);
    expect(dot()).toBeNull();
    // One he has not opened still shows.
    asks.mockImplementation(async (at, ask) => ({ at, environmentId: ask.environmentId, list: { rows: [{ madeAt: 100 }, { madeAt: 200, seen: true }, { madeAt: 300, seen: false }] as never, counts: {} } }));
    turn("idle");
    await settle(15_000);
    expect(dot()).toBeTruthy();
  });

  it("learns nothing and calls nothing seen while no computer answers", async () => {
    made = null;
    render(<Tab front />);
    await settle();
    expect(dot()).toBeNull();
    expect(resourcesSeenTo("w1", "m1")).toBeNull();
  });

  it("asks on a signal, never on a timer, and once for two signals in a moment", async () => {
    made = [100];
    render(<Tab front />);
    await settle();
    // Mounted with the face in front: the mount and the opening are one ask.
    expect(asks).toHaveBeenCalledTimes(1);
    await settle(10 * 60_000);
    expect(asks).toHaveBeenCalledTimes(1);
    // Three turns in a burst: one ask, once the batch has settled and the gap has passed.
    turn("running");
    turn("idle");
    turn("running");
    await settle(1_000);
    expect(asks).toHaveBeenCalledTimes(1);
    await settle(15_000);
    expect(asks).toHaveBeenCalledTimes(2);
  });

  it("asks nothing and sees nothing on a page that is not shown", async () => {
    made = [100];
    const view = render(<Tab front shown={false} />);
    await settle(60_000);
    expect(asks).not.toHaveBeenCalled();
    expect(resourcesSeenTo("w1", "m1")).toBeNull();
    // Shown again: it asks.
    view.rerender(<Tab front shown />);
    await settle();
    expect(asks).toHaveBeenCalledTimes(1);
  });

  it("puts the same dot on the fold control from the same record, without asking again", async () => {
    made = [100];
    render(
      <>
        <Tab front={false} />
        <button type="button">
          Faces
          <ResourcesUnseen masterId="m1" environmentId="local" />
        </button>
      </>,
    );
    await settle();
    expect(screen.getByRole("button", { name: "Faces" })).toBeTruthy();
    made = [100, 200];
    turn("running");
    await settle(15_000);
    // Its words stand in a hidden piece the page joins into the control's name (MasterPage.tsx `FoldSays`).
    const control = screen.getByRole("button", { name: "Faces" });
    expect(control.querySelector("[data-fold-says]")!.textContent).toBe("a new resource");
    expect(control.querySelectorAll("[data-slot=unread-mark]")).toHaveLength(1);
    expect(asks).toHaveBeenCalledTimes(2);
  });
});
