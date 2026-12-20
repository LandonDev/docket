// @vitest-environment jsdom
/**
 * One Docket's master page (MasterPage.tsx): the board alone until a face is bound, with nothing new in the header;
 * one bound face opens beside the log under its name, two under one segmented toggle, each mark on its tab while
 * another face is in front; the face he left kept per master and window (faceMemory.ts); bones while a face's code
 * loads; the transcript in the board's place.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { lazy } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSplit } from "../../../surfaces/threads/SplitShell";
import { faceOf, keepFace, NO_FACE } from "./faceMemory";
import { bindMasterPage, bindRunPlan, bindSideFace, type SideFace } from "./faces";
import { MasterPage } from "./MasterPage";
import { masterFacesPort } from "../../../lib/threads/masterFacesPort";

function Page({ masterId = "m1", showBoard = true }: { masterId?: string; showBoard?: boolean }) {
  const split = useSplit(64);
  return (
    <div ref={split.rootRef}>
      <MasterPage
        masterId={masterId}
        environmentId="local"
        workspaceId="w1"
        title="Offline mode"
        actions={null}
        held={null}
        split={split}
        board={<div data-testid="board">The board and its work log</div>}
        chat={<div data-testid="transcript">The whole transcript</div>}
        showBoard={showBoard}
        onCovered={() => {}}
      />
    </div>
  );
}

const releases: (() => void)[] = [];
const bind = (id: "sister" | "resources", face: SideFace) => releases.push(bindSideFace(id, face));
const sister: SideFace = { Body: ({ masterId }) => <div data-testid="sister">Asking about {masterId}</div>, Mark: () => <span data-testid="sister-mark" /> };
const resources: SideFace = { Body: () => <div data-testid="resources">Kept</div> };

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  while (releases.length) releases.pop()!();
});

const pane = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>("[data-chat]")!;

describe("the master page", () => {
  it("is the board alone while no face is bound: no toggle, no pane, no words of its own", () => {
    const view = render(<Page />);
    expect(screen.getByTestId("board")).toBeTruthy();
    expect(view.container.querySelector("[data-view-header] [aria-pressed]")).toBeNull();
    expect(pane(view).textContent).toBe("");
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("opens one bound face under its name, with no toggle of one", () => {
    bind("sister", sister);
    const view = render(<Page />);
    expect(pane(view).hasAttribute("inert")).toBe(true);
    act(() => fireEvent.click(screen.getByRole("button", { name: "Sister" })));
    expect(pane(view).hasAttribute("inert")).toBe(false);
    expect(screen.getByTestId("sister").textContent).toBe("Asking about m1");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(faceOf("w1", "m1")).toEqual({ open: true, face: "sister" });
  });

  it("puts two faces under one toggle, a mark on the one not in front, and keeps the face he left", () => {
    bind("sister", sister);
    bind("resources", resources);
    keepFace("w1", "m1", { open: true, face: "resources" });
    const view = render(<Page />);
    expect(screen.getByTestId("resources")).toBeTruthy();
    expect(screen.getByTestId("sister-mark")).toBeTruthy();
    act(() => fireEvent.click(within(pane(view)).getByRole("tab", { name: /Sister/ })));
    expect(screen.getByTestId("sister")).toBeTruthy();
    expect(screen.queryByTestId("sister-mark")).toBeNull();
    expect(faceOf("w1", "m1")).toEqual({ open: true, face: "sister" });
    cleanup();
    render(<Page />);
    expect(screen.getByTestId("sister")).toBeTruthy();
  });

  it("keeps each master's face apart", () => {
    bind("sister", sister);
    keepFace("w1", "m1", { open: true, face: "sister" });
    expect(faceOf("w1", "m2")).toEqual(NO_FACE);
    const view = render(<Page masterId="m2" />);
    expect(pane(view).hasAttribute("inert")).toBe(true);
  });

  it("draws bones while a face's code loads", () => {
    bind("sister", { Body: lazy(() => new Promise<never>(() => {})) });
    keepFace("w1", "m1", { open: true, face: "sister" });
    const view = render(<Page />);
    expect(pane(view).querySelector("[aria-busy=true]")).toBeTruthy();
  });

  it("shows the whole transcript in the board's place, never both", () => {
    render(<Page showBoard={false} />);
    expect(screen.getByTestId("transcript")).toBeTruthy();
    expect(screen.queryByTestId("board")).toBeNull();
  });

  it("binds into the shared page's port, and the run plan card into its slot", () => {
    releases.push(bindMasterPage(MasterPage));
    const RunPlan = masterFacesPort.faces!.RunPlan;
    const slot = render(<RunPlan masterId="m1" environmentId="local" />);
    expect(slot.container.querySelector("[data-run-plan-slot]")).toBeNull();
    releases.push(bindRunPlan(({ masterId }) => <div data-testid="plan">Plan of {masterId}</div>));
    slot.rerender(<RunPlan masterId="m1" environmentId="local" />);
    expect(screen.getByTestId("plan").textContent).toBe("Plan of m1");
    releases.pop()!();
    releases.pop()!();
    expect(masterFacesPort.faces).toBeNull();
  });

  it("puts her unseen answer on the fold control while the pane is folded, once, and never while it is open", () => {
    let fresh = true;
    const Unseen = () => (fresh ? <><span className="sr-only">: a new answer</span><span data-slot="unread-mark" /></> : null);
    bind("sister", { ...sister, Unseen });
    const view = render(<Page />);
    const control = screen.getByRole("button", { name: "Sister: a new answer" });
    expect(control.querySelectorAll("[data-slot=unread-mark]")).toHaveLength(1);
    act(() => fireEvent.click(control));
    expect(view.container.querySelector("[data-view-header] [data-slot=unread-mark]")).toBeNull();
    expect(screen.getByRole("button", { name: "Sister" })).toBeTruthy();
    fresh = false;
    act(() => fireEvent.click(screen.getByRole("button", { name: "Sister" })));
    expect(screen.getByRole("button", { name: "Sister" }).querySelector("[data-slot=unread-mark]")).toBeNull();
  });

  it("with both faces bound, folded, the control names both and carries her mark", () => {
    bind("sister", { ...sister, Unseen: () => <><span className="sr-only">: a new answer</span><span data-slot="unread-mark" /></> });
    bind("resources", resources);
    render(<Page />);
    expect(screen.getByRole("button", { name: "Sister and Resources: a new answer" }).querySelectorAll("[data-slot=unread-mark]")).toHaveLength(1);
    // The folded pane stays mounted but inert: its tabs are out of reach, so the control carries the mark.
    for (const tab of screen.getAllByRole("tab")) expect(tab.closest("[inert]")).not.toBeNull();
  });
});
