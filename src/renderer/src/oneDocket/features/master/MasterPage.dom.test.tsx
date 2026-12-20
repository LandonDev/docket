// @vitest-environment jsdom
/**
 * One Docket's master page (MasterPage.tsx): the master's transcript beside the board, mounted only while its face is
 * in front; bound faces join it under one segmented toggle, each mark on its tab while another face is in front; the
 * face he left kept per master and window (faceMemory.ts); bones while a face's code loads; narrow, the board's tab
 * named for the work log while it shows, for every master.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { lazy } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSplit } from "../../../surfaces/threads/SplitShell";
import { resetWorkLog, setWorkLogShown } from "../../../lib/threads/workLog";
import { faceOf, keepFace, NO_FACE } from "./faceMemory";
import { bindMasterPage, bindRunPlan, bindSideFace, type SideFace } from "./faces";
import { MasterPage } from "./MasterPage";
import { masterFacesPort } from "../../../lib/threads/masterFacesPort";

function Page({ masterId = "m1", toTranscript = 0 }: { masterId?: string; toTranscript?: number }) {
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
        transcript={<div data-testid="transcript">The master's transcript</div>}
        toTranscript={toTranscript}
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
  resetWorkLog();
});
afterEach(() => {
  cleanup();
  while (releases.length) releases.pop()!();
});

const pane = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>("[data-chat]")!;

describe("the master page", () => {
  it("with no face bound holds the master's transcript beside the board under its name, mounted only while open", () => {
    const view = render(<Page />);
    expect(screen.getByTestId("board")).toBeTruthy();
    expect(pane(view).hasAttribute("inert")).toBe(true);
    expect(screen.queryByTestId("transcript")).toBeNull();
    act(() => fireEvent.click(screen.getByRole("button", { name: "Transcript" })));
    expect(screen.getByTestId("transcript")).toBeTruthy();
    expect(screen.getByTestId("board")).toBeTruthy();
    expect(within(pane(view)).getByText("Transcript")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(faceOf("w1", "m1")).toEqual({ open: true, face: "transcript" });
    act(() => fireEvent.click(screen.getByRole("button", { name: "Transcript" })));
    expect(screen.queryByTestId("transcript")).toBeNull();
  });

  it("puts one bound face and the transcript under one toggle; the transcript mounts only while its face is in front, and is the face he left", () => {
    bind("sister", sister);
    const view = render(<Page />);
    expect(pane(view).hasAttribute("inert")).toBe(true);
    act(() => fireEvent.click(screen.getByRole("button", { name: "Sister and Transcript" })));
    expect(pane(view).hasAttribute("inert")).toBe(false);
    expect(screen.getByTestId("sister").textContent).toBe("Asking about m1");
    expect(screen.queryByTestId("transcript")).toBeNull();
    act(() => fireEvent.click(within(pane(view)).getByRole("tab", { name: "Transcript" })));
    expect(screen.getByTestId("transcript")).toBeTruthy();
    expect(screen.queryByTestId("sister")).toBeNull();
    expect(faceOf("w1", "m1")).toEqual({ open: true, face: "transcript" });
    cleanup();
    render(<Page />);
    expect(screen.getByTestId("transcript")).toBeTruthy();
  });

  it("brings the transcript forward when the board asks for a moment of it, and not on a page drawn after the ask", () => {
    bind("sister", sister);
    keepFace("w1", "m1", { open: true, face: "sister" });
    const view = render(<Page toTranscript={3} />);
    expect(screen.getByTestId("sister")).toBeTruthy();
    view.rerender(<Page toTranscript={4} />);
    expect(screen.getByTestId("transcript")).toBeTruthy();
    expect(screen.getByTestId("board")).toBeTruthy();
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

  it("narrow, names the board's tab for the work log while it shows and Board while it is hidden, on every master", () => {
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = () => ({ width: 390, height: 760, x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 760, toJSON: () => ({}) });
    try {
      render(<Page />);
      expect(screen.getAllByRole("tab", { name: "Work log" }).length).toBeGreaterThan(0);
      act(() => setWorkLogShown(false));
      expect(screen.queryByRole("tab", { name: "Work log" })).toBeNull();
      expect(screen.getAllByRole("tab", { name: "Board" }).length).toBeGreaterThan(0);
      cleanup();
      render(<Page masterId="m2" />);
      expect(screen.getAllByRole("tab", { name: "Board" }).length).toBeGreaterThan(0);
      expect(screen.getAllByRole("tab", { name: "Transcript" }).length).toBeGreaterThan(0);
    } finally {
      Element.prototype.getBoundingClientRect = real;
    }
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
    const control = screen.getByRole("button", { name: "Sister and Transcript: a new answer" });
    expect(control.querySelectorAll("[data-slot=unread-mark]")).toHaveLength(1);
    act(() => fireEvent.click(control));
    expect(view.container.querySelector("[data-view-header] [data-slot=unread-mark]")).toBeNull();
    expect(screen.getByRole("button", { name: "Sister and Transcript" })).toBeTruthy();
    fresh = false;
    act(() => fireEvent.click(screen.getByRole("button", { name: "Sister and Transcript" })));
    expect(screen.getByRole("button", { name: "Sister and Transcript" }).querySelector("[data-slot=unread-mark]")).toBeNull();
  });

  it("with both faces bound, folded, the control names all three and carries her mark", () => {
    bind("sister", { ...sister, Unseen: () => <><span className="sr-only">: a new answer</span><span data-slot="unread-mark" /></> });
    bind("resources", resources);
    render(<Page />);
    expect(screen.getByRole("button", { name: "Sister, Resources and Transcript: a new answer" }).querySelectorAll("[data-slot=unread-mark]")).toHaveLength(1);
    // The folded pane stays mounted but inert: its tabs are out of reach, so the control carries the mark.
    for (const tab of screen.getAllByRole("tab")) expect(tab.closest("[inert]")).not.toBeNull();
  });
});
