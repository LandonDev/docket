// @vitest-environment jsdom
/**
 * One Docket's master page (MasterPage.tsx): the master's transcript beside the board, first of the faces and
 * mounted only while its face is in front; bound faces join it under one segmented toggle, each face's mark in its
 * tab's box, which is always there; the Transcript tab's sign while the master works or watches, and from his own
 * press; the wash where the transcript lives when he sends with it out of view; the face he left kept per master and
 * window (faceMemory.ts); bones while a face's code loads; narrow, the board's tab named Board whether its log shows
 * or not, for every master.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { lazy } from "react";
import { MotionGlobalConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newSession } from "../../../lib/session";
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
// Her mark as her build draws it: a dot for an answer unseen, never while her face is before him.
const sister: SideFace = { Body: ({ masterId }) => <div data-testid="sister">Asking about {masterId}</div>, Mark: ({ front }) => (front ? null : <span data-testid="sister-mark" />) };
const resources: SideFace = { Body: () => <div data-testid="resources">Kept</div> };
/** What a face says on the folded control, as its build draws it: the corner dot and its words for the page to join. */
const says = (words: string) => (
  <>
    <span hidden data-fold-says>
      {words}
    </span>
    <span data-slot="unread-mark" />
  </>
);
/** The fold control's name is joined from what stands in it, a moment after it changes; a glyph that left is gone by then. */
const joined = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
/** A face's box on its tab. */
const boxOf = (tab: HTMLElement) => tab.querySelector<HTMLElement>("[data-tab-mark]")!;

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
    const box = (view: ReturnType<typeof render>) => boxOf(tab(view));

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
      const mark = () => box(view).querySelector<HTMLElement>("[data-slot=status-mark]")!;
      // The mark stands in the box, with the kit's glyph box in it.
      expect(mark().closest("[data-tab-mark]")).toBe(box(view));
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
        // The name is the tab's text; the box and the send's wash are its only elements: the sign never stands outside the box.
        expect([...tab(view).children].map((child) => child.getAttributeNames().find((name) => name.startsWith("data-")))).toEqual(["data-tab-mark", "data-send-wash"]);
      }
    });

    it("leaves the pill's width to the stylesheet: the tab in front with an empty box, and a box that is empty only with no sign", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "transcript" });
      const view = render(<Page />);
      // The rule: the pill ends 12px short while the active tab's box is :empty.
      expect(pane(view).querySelector<HTMLElement>("[data-slot=tabs-indicator]")!.className).toContain("group-has-[[data-active]_[data-tab-mark]:empty]/tabs-list:w-[calc(var(--active-tab-width)-0.75rem)]");
      expect(pane(view).querySelector("[data-slot=tabs-list]")!.className).toContain("group/tabs-list");
      expect(tab(view).hasAttribute("data-active")).toBe(true);
      // :empty is no child node at all, text or element.
      expect(box(view).childNodes).toHaveLength(0);
      push("running");
      expect(box(view).childNodes.length).toBeGreaterThan(0);
      push("idle");
      expect(box(view).childNodes).toHaveLength(0);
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

    it("stands after the name where the transcript is the one face; folded, the control says nothing of watching", () => {
      push("watching");
      const view = render(<Page />);
      // Folded and watching: the board's head says the master's state; the control says only what it opens.
      const control = screen.getByRole("button", { name: "Transcript" });
      expect(control.querySelector("[data-slot=status-mark]")).toBeNull();
      act(() => fireEvent.click(control));
      expect(pane(view).querySelector("[data-tab-mark=transcript] [data-state=watching]")).toBeTruthy();
      expect(within(pane(view)).getByText(": watching")).toBeTruthy();
    });
  });

  describe("the three tabs as one control", () => {
    it("gives every face's tab the same box, whatever it holds, and the board's tab on the narrow row none", () => {
      const Working = () => <span data-testid="she-works" />;
      bind("sister", { ...sister, Mark: Working });
      bind("resources", { ...resources, Mark: ({ front }) => (front ? null : <span data-testid="new-resource" />) });
      keepFace("w1", "m1", { open: true, face: "sister" });
      const view = render(<Page />);
      const tabs = within(pane(view)).getAllByRole("tab");
      expect(tabs.map((each) => boxOf(each).getAttribute("data-tab-mark"))).toEqual(["transcript", "sister", "resources"]);
      // One box, one room: the three differ in nothing but what stands in the box.
      expect(new Set(tabs.map((each) => boxOf(each).className)).size).toBe(1);
      expect(tabs.every((each) => each.className.includes("gap-1 pe-1"))).toBe(true);
      // Her working mark shows with her own face in front; a new resource shows on the tab behind.
      expect(boxOf(tabs[1]!).querySelector("[data-testid=she-works]")).toBeTruthy();
      expect(boxOf(tabs[2]!).querySelector("[data-testid=new-resource]")).toBeTruthy();
      act(() => fireEvent.click(tabs[2]!));
      expect(boxOf(tabs[2]!).childNodes).toHaveLength(0);
      expect(boxOf(tabs[1]!).querySelector("[data-testid=she-works]")).toBeTruthy();
    });

    it("tells a face it is in front only while the pane is open on it", () => {
      const fronts: boolean[] = [];
      bind("sister", { ...sister, Mark: ({ front }) => (fronts.push(front), null) });
      keepFace("w1", "m1", { open: false, face: "sister" });
      render(<Page />);
      // Folded on her face: she is not before him.
      expect(fronts.at(-1)).toBe(false);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Transcript and Sister" })));
      expect(fronts.at(-1)).toBe(true);
    });

    it("narrow, the board's tab has no box and the faces' tabs keep theirs", () => {
      bind("sister", sister);
      const real = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = () => ({ width: 390, height: 760, x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 760, toJSON: () => ({}) });
      try {
        render(<Page />);
        const row = screen.getAllByRole("tab").slice(0, 3);
        expect(row.map((each) => each.querySelector("[data-tab-mark]")?.getAttribute("data-tab-mark") ?? null)).toEqual([null, "transcript", "sister"]);
      } finally {
        Element.prototype.getBoundingClientRect = real;
      }
    });
  });

  describe("his send with the transcript out of view", () => {
    /** The master's open session in the window, at rest, as the store holds it while its page shows. */
    const open = (status: SessionMeta["status"] = "idle") => {
      act(() => sessionStore.mutate((prev) => [...prev, { ...newSession("local", "claude", "/w", undefined, undefined, { projectId: null, workspaceId: "w1" }), id: "m1", status, blocks: [] }]));
      push(status);
    };
    /** His press: the window's own mark of it, before any answer from the host (commands.ts `send`, `steer`). */
    const press = (text = "Land it") => act(() => sessionStore.appendOptimisticUser("m1", text));
    /** A send the host refused: the shell's `noteSystem`. */
    const fail = () => act(() => sessionStore.mutate((prev) => prev.map((s) => (s.id === "m1" ? { ...s, busy: false, blocks: [...s.blocks, { id: "not-sent", role: "system" as const, text: "Not sent" }] } : s))));
    const tab = (view: ReturnType<typeof render>) => within(pane(view)).getByRole("tab", { name: /^Transcript/ });
    /** Each wash asked for, with what it was asked: the spinner turns on the same call and is left out. */
    const washes = () => {
      const spy = vi.mocked(HTMLElement.prototype.animate);
      return spy.mock.calls.map((call, i) => ({ on: spy.mock.instances[i] as unknown as HTMLElement, frames: call[0] as Keyframe[], timing: call[1] as KeyframeAnimationOptions })).filter((each) => each.on.hasAttribute("data-send-wash"));
    };

    beforeEach(() => {
      window.localStorage.setItem("docket.motion", "full");
      // The fold control's glyph swaps through the kit's SwapIcon: its leaving glyph goes at once here.
      MotionGlobalConfig.skipAnimations = true;
      HTMLElement.prototype.animate = vi.fn(() => ({ cancel() {} }) as unknown as Animation);
      HTMLElement.prototype.getAnimations = vi.fn(() => []);
    });
    afterEach(() => {
      MotionGlobalConfig.skipAnimations = false;
      delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
      delete (HTMLElement.prototype as Partial<HTMLElement>).getAnimations;
    });

    it("shows working on the Transcript tab from the press, washes it once, and takes the sign off when the send fails", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      open();
      const view = render(<Page />);
      expect(within(pane(view)).getByRole("tab", { name: "Transcript" })).toBe(tab(view));
      expect(washes()).toHaveLength(0);

      press();
      // No answer from the host yet: the meta still says idle.
      expect(sessionStore.metaOf("m1")?.status).toBe("idle");
      expect(within(pane(view)).getByRole("tab", { name: "Transcript: working" })).toBe(tab(view));
      expect(boxOf(tab(view)).querySelector("[data-slot=status-mark]")!.getAttribute("data-state")).toBe("working");
      expect(washes()).toHaveLength(1);
      // The wash is the tab's own, opacity alone, under 300 ms.
      const { on, frames, timing } = washes()[0]!;
      expect(on).toBe(tab(view).querySelector("[data-send-wash]"));
      expect(frames.every((frame) => Object.keys(frame).every((key) => ["opacity", "offset", "easing"].includes(key)))).toBe(true);
      expect(timing.duration).toBeLessThan(300);

      fail();
      expect(within(pane(view)).getByRole("tab", { name: "Transcript" })).toBe(tab(view));
      expect(boxOf(tab(view)).childNodes).toHaveLength(0);
    });

    it("keeps the sign when the host says the turn runs, and washes again for a message sent into the running turn", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      open();
      const view = render(<Page />);
      press();
      push("running");
      expect(within(pane(view)).getByRole("tab", { name: "Transcript: working" })).toBe(tab(view));
      expect(washes()).toHaveLength(1);
      // A steer: the sign is already there; the wash says this one went too.
      press("And then the safety page");
      expect(washes()).toHaveLength(2);
      expect(within(pane(view)).getByRole("tab", { name: "Transcript: working" })).toBe(tab(view));
    });

    it("says working over watching from the press, and nothing for a master that waits on him", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      open("watching");
      const view = render(<Page />);
      expect(within(pane(view)).getByRole("tab", { name: "Transcript: watching" })).toBe(tab(view));
      press();
      expect(within(pane(view)).getByRole("tab", { name: "Transcript: working" })).toBe(tab(view));
      push("waiting");
      expect(within(pane(view)).getByRole("tab", { name: "Transcript" })).toBe(tab(view));
    });

    it("washes nothing with the transcript in front, where his message is before him", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "transcript" });
      open();
      const view = render(<Page />);
      press();
      expect(within(pane(view)).getByRole("tab", { name: "Transcript: working" })).toBe(tab(view));
      expect(washes()).toHaveLength(0);
    });

    it("draws no wash under reduced motion: the sign is the whole change", () => {
      // His own choice of less motion (lib/motion.ts).
      window.localStorage.setItem("docket.motion", "reduced");
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      open();
      const view = render(<Page />);
      press();
      expect(within(pane(view)).getByRole("tab", { name: "Transcript: working" })).toBe(tab(view));
      expect(washes()).toHaveLength(0);
    });

    it("folded, the fold control washes at the press and wears the working mark until the turn ends, and stops on a failed send", async () => {
      bind("sister", sister);
      open();
      const view = render(<Page />);
      const control = () => view.container.querySelector<HTMLElement>("[data-view-header] [data-send-wash]")!.closest("button")!;
      const mark = () => control().querySelector("[data-slot=status-mark]");
      expect(control()).toBe(screen.getByRole("button", { name: "Transcript and Sister" }));
      expect(mark()).toBeNull();

      press();
      await joined();
      expect(control()).toBe(screen.getByRole("button", { name: "Transcript and Sister: working" }));
      // The status vocabulary's own working mark, hidden from a screen reader: the name says it.
      expect([mark()!.getAttribute("data-state"), mark()!.getAttribute("aria-hidden")]).toEqual(["working", "true"]);
      // It took the panel glyph's place: one glyph in the control, not two.
      expect(control().querySelectorAll("svg.lucide")).toHaveLength(0);
      expect(washes().map((each) => each.on)).toContain(control().querySelector("[data-send-wash]"));

      // The host answers: the turn runs, and the mark stays for as long as it does.
      push("running");
      await joined();
      expect(control()).toBe(screen.getByRole("button", { name: "Transcript and Sister: working" }));
      expect(mark()).toBeTruthy();
      // The turn ends behind its batch: the control says nothing of watching.
      push("watching");
      await joined();
      expect(control()).toBe(screen.getByRole("button", { name: "Transcript and Sister" }));
      expect(mark()).toBeNull();

      push("idle");
      press("Again");
      await joined();
      expect(mark()).toBeTruthy();
      fail();
      await joined();
      expect(mark()).toBeNull();
      expect(control()).toBe(screen.getByRole("button", { name: "Transcript and Sister" }));
    });

    it("grows the mark in when it comes by his press, and never at mount or for a state the host brought", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      open();
      const view = render(<Page />);
      const grown = () => boxOf(tab(view)).querySelector("[data-grow]");
      press();
      expect(grown()!.className).toContain("glyph-in");
      fail();
      // The host starts a turn of its own: the mark appears as any state does, with no entrance.
      push("running");
      expect(boxOf(tab(view)).querySelector("[data-slot=status-mark]")).toBeTruthy();
      expect(grown()).toBeNull();
      cleanup();
      // A page drawn over a running turn: nothing animates at mount.
      const again = render(<Page />);
      expect(boxOf(within(pane(again)).getByRole("tab", { name: /^Transcript/ })).querySelector("[data-grow]")).toBeNull();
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

  it("puts her unseen answer on the fold control while the pane is folded, once, and never while it is open", async () => {
    let fresh = true;
    const Unseen = () => (fresh ? says("a new answer") : null);
    bind("sister", { ...sister, Unseen });
    const view = render(<Page />);
    await joined();
    const control = screen.getByRole("button", { name: "Transcript and Sister: a new answer" });
    expect(control.querySelectorAll("[data-slot=unread-mark]")).toHaveLength(1);
    act(() => fireEvent.click(control));
    expect(view.container.querySelector("[data-view-header] [data-slot=unread-mark]")).toBeNull();
    expect(screen.getByRole("button", { name: "Transcript and Sister" })).toBeTruthy();
    fresh = false;
    act(() => fireEvent.click(screen.getByRole("button", { name: "Transcript and Sister" })));
    expect(screen.getByRole("button", { name: "Transcript and Sister" }).querySelector("[data-slot=unread-mark]")).toBeNull();
  });

  it("with both faces bound, folded, the control names all three and joins what each holds unseen into one name", async () => {
    let made = false;
    bind("sister", { ...sister, Unseen: () => says("a new answer") });
    bind("resources", { ...resources, Unseen: () => (made ? says("a new resource") : null) });
    const view = render(<Page />);
    await joined();
    expect(screen.getByRole("button", { name: "Transcript, Sister and Resources: a new answer" }).querySelectorAll("[data-slot=unread-mark]")).toHaveLength(1);
    // A new resource too: each face says its own words, the page joins them once; the dots stand in one corner.
    made = true;
    view.rerender(<Page />);
    await joined();
    expect(screen.getByRole("button", { name: "Transcript, Sister and Resources: a new answer, a new resource" }).querySelectorAll("[data-slot=unread-mark]")).toHaveLength(2);
    // His send on top: the state first, then what is unseen.
    act(() => sessionStore.mutate((prev) => [...prev, { ...newSession("local", "claude", "/w", undefined, undefined, { projectId: null, workspaceId: "w1" }), id: "m1", status: "idle", blocks: [] }]));
    push("idle");
    act(() => sessionStore.appendOptimisticUser("m1", "Go"));
    await joined();
    expect(screen.getByRole("button", { name: "Transcript, Sister and Resources: working, a new answer, a new resource" })).toBeTruthy();
    // The folded pane stays mounted but inert: its tabs are out of reach, so the control carries the mark.
    for (const tab of screen.getAllByRole("tab")) expect(tab.closest("[inert]")).not.toBeNull();
  });
});
