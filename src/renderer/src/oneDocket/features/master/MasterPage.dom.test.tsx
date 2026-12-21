// @vitest-environment jsdom
/**
 * One Docket's master page (MasterPage.tsx): the master's transcript beside the board, first of the faces and
 * mounted only while its face is in front; bound faces join it under one segmented toggle, each mark on its tab
 * while another face is in front; the Transcript tab's sign while the master works or watches, in a box that is
 * always there; the face he left kept per master and window (faceMemory.ts); bones while a face's code loads;
 * narrow, the board's tab named Board whether its log shows or not, for every master.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { lazy } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { sessionStore } from "../../../lib/tcserver/store";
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

/** The master's own state as a host's push leaves it in the window's store. */
const push = (status: SessionMeta["status"], over: Partial<SessionMeta> = {}) =>
  act(() => sessionStore.adopt({ id: "m1", environmentId: "local", status, archived: false, workspaceId: "w1", projectId: null, createdAt: 1, updatedAt: 1, ...over } as SessionMeta, { created: true }));

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  sessionStore.reset();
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

  it("puts the transcript and one bound face under one toggle; a master with no kept face opens its pane on Transcript, mounted only while in front", () => {
    bind("sister", sister);
    const view = render(<Page />);
    expect(pane(view).hasAttribute("inert")).toBe(true);
    expect(screen.queryByTestId("transcript")).toBeNull();
    act(() => fireEvent.click(screen.getByRole("button", { name: "Transcript and Sister" })));
    expect(pane(view).hasAttribute("inert")).toBe(false);
    expect(screen.getByTestId("transcript")).toBeTruthy();
    expect(screen.queryByTestId("sister")).toBeNull();
    expect(faceOf("w1", "m1")).toEqual({ open: true, face: "transcript" });
    act(() => fireEvent.click(within(pane(view)).getByRole("tab", { name: /Sister/ })));
    expect(screen.getByTestId("sister").textContent).toBe("Asking about m1");
    expect(screen.queryByTestId("transcript")).toBeNull();
    act(() => fireEvent.click(within(pane(view)).getByRole("tab", { name: "Transcript" })));
    expect(screen.getByTestId("transcript")).toBeTruthy();
    cleanup();
    render(<Page />);
    expect(screen.getByTestId("transcript")).toBeTruthy();
  });

  it("reads Transcript, Sister, Resources, and the keys walk the tabs in that order", () => {
    bind("sister", sister);
    bind("resources", resources);
    keepFace("w1", "m1", { open: true, face: "transcript" });
    const view = render(<Page />);
    const tabs = within(pane(view)).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Transcript", "Sister", "Resources"]);
    // The kit's tabs rove: the one the keys stand on is the one in the tab order.
    const at = () => tabs.findIndex((tab) => tab.tabIndex === 0);
    act(() => tabs[0]!.focus());
    expect(at()).toBe(0);
    act(() => void fireEvent.keyDown(tabs[0]!, { key: "ArrowRight" }));
    expect(at()).toBe(1);
    act(() => void fireEvent.keyDown(tabs[1]!, { key: "ArrowRight" }));
    expect(at()).toBe(2);
    act(() => void fireEvent.keyDown(tabs[2]!, { key: "ArrowLeft" }));
    expect(at()).toBe(1);
    act(() => void fireEvent.keyDown(tabs[1]!, { key: "Home" }));
    expect(at()).toBe(0);
  });

  it("keeps the face he left: a kept Sister stays Sister now that Transcript is first", () => {
    bind("sister", sister);
    keepFace("w1", "m1", { open: true, face: "sister" });
    render(<Page />);
    expect(screen.getByTestId("sister")).toBeTruthy();
    expect(screen.queryByTestId("transcript")).toBeNull();
  });

  it("reads a kept face this release lacks as Transcript, and a master with no record as the board alone", () => {
    window.localStorage.clear();
    expect(faceOf("w1", "none")).toEqual({ open: false, face: "transcript" });
    keepFace("w1", "m1", { open: true, face: "gone" as never });
    expect(faceOf("w1", "m1")).toEqual({ open: true, face: "transcript" });
  });

  describe("the Transcript tab's sign", () => {
    const tab = (view: ReturnType<typeof render>) => within(pane(view)).getByRole("tab", { name: /^Transcript/ });
    const box = (view: ReturnType<typeof render>) => tab(view).querySelector<HTMLElement>("[data-transcript-sign]")!;

    it("says working while the master's turn runs, watching while it watches, nothing at rest, and follows the master as it changes", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      const view = render(<Page />);
      // No push yet: at rest.
      expect(tab(view).getAttribute("aria-selected")).toBe("false");
      expect(within(pane(view)).getByRole("tab", { name: "Transcript" })).toBe(tab(view));
      expect(box(view).querySelector("[data-slot=status-mark]")).toBeNull();

      push("running");
      expect(within(pane(view)).getByRole("tab", { name: "Transcript: working" })).toBe(tab(view));
      expect(box(view).querySelector("[data-slot=status-mark]")!.getAttribute("data-state")).toBe("working");

      push("watching");
      expect(within(pane(view)).getByRole("tab", { name: "Transcript: watching" })).toBe(tab(view));
      expect(box(view).querySelector("[data-slot=status-mark]")!.getAttribute("data-state")).toBe("watching");

      push("idle");
      expect(within(pane(view)).getByRole("tab", { name: "Transcript" })).toBe(tab(view));
      expect(box(view).querySelector("[data-slot=status-mark]")).toBeNull();
    });

    it("draws the status mark of each state inside its box, hidden from a screen reader, and the tab's name tells the two apart", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      push("running");
      const view = render(<Page />);
      const mark = () => [...box(view).children].find((child) => child.getAttribute("data-slot") === "status-mark")!;
      // The mark is the box's own child, with the kit's glyph box in it.
      expect([mark().getAttribute("data-state"), mark().getAttribute("aria-hidden"), !!mark().querySelector("[data-slot=status-glyph]")]).toEqual(["working", "true", true]);
      expect(tab(view).textContent).toBe("Transcript: working");
      push("watching");
      expect([mark().getAttribute("data-state"), mark().getAttribute("aria-hidden"), !!mark().querySelector("[data-slot=status-glyph]")]).toEqual(["watching", "true", true]);
      expect(tab(view).textContent).toBe("Transcript: watching");
      // One mark, whatever came before it.
      expect(tab(view).querySelectorAll("[data-slot=status-mark]")).toHaveLength(1);
    });

    it("gives the box and the tab the same classes in all three states, the box the tab's one element", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      const view = render(<Page />);
      const room = () => [box(view).className, tab(view).className];
      const rest = room();
      expect(box(view).className).toContain("size-3.5");
      expect(tab(view).className).toContain("gap-1 pe-1");
      for (const status of ["running", "watching", "idle"] as const) {
        push(status);
        expect([status, ...room()]).toEqual([status, ...rest]);
        // The name is the tab's text, the box its one element: the sign never stands outside it.
        expect([...tab(view).children]).toEqual([box(view)]);
      }
    });

    it("ends the pill 10px after the name while the Transcript tab is in front with no sign, and over the sign once it comes", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "transcript" });
      const view = render(<Page />);
      const pill = () => pane(view).querySelector<HTMLElement>("[data-slot=tabs-indicator]")!.className;
      const hugs = "w-[calc(var(--active-tab-width)-0.75rem)]";
      expect(pill()).toContain(hugs);
      expect(pill()).not.toContain("w-(--active-tab-width)");
      push("running");
      expect(pill()).not.toContain(hugs);
      expect(pill()).toContain("w-(--active-tab-width)");
      push("idle");
      expect(pill()).toContain(hugs);
      // Another face in front: its pill is the kit's own.
      act(() => fireEvent.click(within(pane(view)).getByRole("tab", { name: /Sister/ })));
      expect(pill()).not.toContain(hugs);
    });

    it("shows with the transcript in front too, and on the narrow page's row of tabs", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "transcript" });
      push("running");
      const view = render(<Page />);
      expect(tab(view).getAttribute("aria-selected")).toBe("true");
      expect(box(view).querySelector("[data-state=working]")).toBeTruthy();
      cleanup();
      const real = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = () => ({ width: 390, height: 760, x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 760, toJSON: () => ({}) });
      try {
        render(<Page />);
        const rows = screen.getAllByRole("tab", { name: "Transcript: working" });
        expect(rows.length).toBeGreaterThan(0);
        expect(screen.getAllByRole("tab").slice(0, 3).map((t) => t.textContent)).toEqual(["Board", "Transcript: working", "Sister"]);
      } finally {
        Element.prototype.getBoundingClientRect = real;
      }
    });

    it("stands after the name where the transcript is the one face, and never on the fold control", () => {
      push("watching");
      const view = render(<Page />);
      // Folded: the board's head says the master's state; the control says only what it opens.
      const control = screen.getByRole("button", { name: "Transcript" });
      expect(control.querySelector("[data-slot=status-mark]")).toBeNull();
      act(() => fireEvent.click(control));
      expect(pane(view).querySelector("[data-transcript-sign=watching] [data-state=watching]")).toBeTruthy();
      expect(within(pane(view)).getByText(": watching")).toBeTruthy();
    });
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

  it("narrow, names the board's tab Board whether the work log shows or not, on every master", () => {
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = () => ({ width: 390, height: 760, x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 760, toJSON: () => ({}) });
    try {
      render(<Page />);
      expect(screen.getAllByRole("tab", { name: "Board" }).length).toBeGreaterThan(0);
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
    const control = screen.getByRole("button", { name: "Transcript and Sister: a new answer" });
    expect(control.querySelectorAll("[data-slot=unread-mark]")).toHaveLength(1);
    act(() => fireEvent.click(control));
    expect(view.container.querySelector("[data-view-header] [data-slot=unread-mark]")).toBeNull();
    expect(screen.getByRole("button", { name: "Transcript and Sister" })).toBeTruthy();
    fresh = false;
    act(() => fireEvent.click(screen.getByRole("button", { name: "Transcript and Sister" })));
    expect(screen.getByRole("button", { name: "Transcript and Sister" }).querySelector("[data-slot=unread-mark]")).toBeNull();
  });

  it("with both faces bound, folded, the control names all three and carries her mark", () => {
    bind("sister", { ...sister, Unseen: () => <><span className="sr-only">: a new answer</span><span data-slot="unread-mark" /></> });
    bind("resources", resources);
    render(<Page />);
    expect(screen.getByRole("button", { name: "Transcript, Sister and Resources: a new answer" }).querySelectorAll("[data-slot=unread-mark]")).toHaveLength(1);
    // The folded pane stays mounted but inert: its tabs are out of reach, so the control carries the mark.
    for (const tab of screen.getAllByRole("tab")) expect(tab.closest("[inert]")).not.toBeNull();
  });
});
