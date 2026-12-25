// @vitest-environment jsdom
/**
 * One Docket's master page (MasterPage.tsx): the master's transcript beside the board, first of the faces and
 * mounted only while its face is in front; bound faces join it under one segmented toggle; every tab leads with a
 * glyph slot, and a tab's sign stands in it in the glyph's place, so no sign takes room or moves a neighbour; the
 * Transcript tab's sign while the master works or watches, and from his own
 * press; the wash where the transcript lives when he sends with it out of view; the face he left kept per master and
 * window (faceMemory.ts); bones while a face's code loads; narrow, the board's tab named Board whether its log shows
 * or not, for every master; one pane at any width while a file stands beside the page, on Transcript, with the
 * master's field one element throughout.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { lazy, useEffect, type ReactNode } from "react";
import { MotionGlobalConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newSession } from "../../../lib/session";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { sessionStore } from "../../../lib/tcserver/store";
import { useSplit } from "../../../surfaces/threads/SplitShell";
import { ItemBeside } from "../../../lib/threads/itemBeside";
import { focusComposer } from "../../../lib/shownSubagent";
import { resetWorkLog, setWorkLogShown } from "../../../lib/threads/workLog";
import { faceOf, keepBesidePick, keepFace, NO_FACE } from "./faceMemory";
import { bindMasterPage, bindRunPlan, bindSideFace, type SideFace } from "./faces";
import { MasterPage } from "./MasterPage";
import { PaneVisibilityContext } from "../../../hooks/paneVisibility";
import { requestTranscriptJump, takeTranscriptJump } from "../../../lib/transcriptJump";
import { masterFacesPort } from "../../../lib/threads/masterFacesPort";

function Page({ masterId = "m1", toTranscript = 0, beside = false, transcript = <div data-testid="transcript">The master's transcript</div> }: { masterId?: string; toTranscript?: number; beside?: boolean; transcript?: ReactNode }) {
  const split = useSplit(64);
  return (
    <ItemBeside value={beside}>
      <MasterPage
        masterId={masterId}
        environmentId="local"
        workspaceId="w1"
        title="Offline mode"
        actions={null}
        held={null}
        split={split}
        board={<div data-testid="board">The board and its work log</div>}
        foot={(under) => <textarea data-composer-input data-under={under} aria-label="Master's message" />}
        transcript={transcript}
        toTranscript={toTranscript}
        onCovered={() => {}}
      />
    </ItemBeside>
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
/** A tab's glyph slot, and the sign in it: the slot always holds the tab's glyph; the sign's wrapper is empty at rest. */
const boxOf = (tab: HTMLElement) => tab.querySelector<HTMLElement>("[data-tab-mark]")!;
const signOf = (tab: HTMLElement) => boxOf(tab).querySelector<HTMLElement>("[data-tab-sign]")!;
/**
 * Everything of the row that takes room, with what stands inside each sign's wrapper left out: each tab's classes and
 * text, its elements in order with their classes, the slot's glyph, and the pill's classes. jsdom lays nothing out,
 * so "a sign adds no width and moves no sibling" is read here as: with a sign and without, this is the same string.
 */
const frame = (list: HTMLElement): string => {
  const copy = list.cloneNode(true) as HTMLElement;
  for (const sign of copy.querySelectorAll("[data-tab-sign]")) sign.replaceChildren();
  for (const slot of copy.querySelectorAll("[data-live]")) slot.removeAttribute("data-live");
  for (const tab of copy.querySelectorAll("[role=tab]")) for (const name of tab.getAttributeNames()) if (name !== "class" && name !== "role") tab.removeAttribute(name);
  return copy.innerHTML;
};

/** The master's own state as a host's push leaves it in the window's store. */
const push = (status: SessionMeta["status"], over: Partial<SessionMeta> = {}) =>
  act(() => sessionStore.adopt({ id: "m1", environmentId: "local", status, archived: false, workspaceId: "w1", projectId: null, createdAt: 1, updatedAt: 1, ...over } as SessionMeta, { created: true }));

beforeEach(() => {
  keepBesidePick("m1", null);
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

    it("stands in the tab's glyph slot in the glyph's place: the slot, the tab and the row take the same room in all three states", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      const view = render(<Page />);
      const list = pane(view).querySelector<HTMLElement>("[data-slot=tabs-list]")!;
      const rest = frame(list);
      // A 14px slot that never shrinks, drawn before the name; its glyph is always in it, hidden from a screen reader.
      expect(box(view).className).toContain("size-3.5 shrink-0");
      expect(box(view).className).toContain("order-first");
      expect(box(view).querySelector("[data-tab-glyph]")!.getAttribute("aria-hidden")).toBe("true");
      expect(box(view).querySelector("[data-tab-glyph] svg")).toBeTruthy();
      // At rest the sign's wrapper is :empty (no node at all): the stylesheet shows the glyph on that.
      expect(signOf(tab(view)).childNodes).toHaveLength(0);
      for (const status of ["running", "watching", "idle"] as const) {
        push(status);
        expect([status, frame(list)]).toEqual([status, rest]);
        // The name is the tab's text; the slot and the send's wash are its only elements: a sign never stands outside the slot.
        expect([...tab(view).children].map((child) => child.getAttributeNames().find((name) => name.startsWith("data-")))).toEqual(["data-tab-mark", "data-send-wash"]);
        expect(tab(view).querySelectorAll("[data-slot=status-mark]")).toHaveLength(status === "idle" ? 0 : 1);
        expect(signOf(tab(view)).childNodes.length > 0).toBe(status !== "idle");
      }
    });

    it("leaves the pill alone: it is the whole tab in every state, with no width of its own", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "transcript" });
      const view = render(<Page />);
      const pill = () => pane(view).querySelector<HTMLElement>("[data-slot=tabs-indicator]")!.className;
      const rest = pill();
      expect(rest).toContain("w-(--active-tab-width)");
      expect(rest).not.toContain("calc(");
      push("running");
      expect(pill()).toBe(rest);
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
        expect(screen.getAllByRole("tab").slice(0, 3).map((t) => t.textContent)).toEqual(["Transcript: working", "Board", "Sister"]);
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
    it("gives every tab the same glyph slot, whatever sign it holds, and a sign on one tab moves nothing on the others", () => {
      let works = false;
      let made = false;
      bind("sister", { ...sister, Mark: () => (works ? <span data-testid="she-works" /> : null) });
      bind("resources", { ...resources, Mark: ({ front }) => (made && !front ? <span data-testid="new-resource" /> : null) });
      keepFace("w1", "m1", { open: true, face: "sister" });
      const view = render(<Page />);
      const list = pane(view).querySelector<HTMLElement>("[data-slot=tabs-list]")!;
      const tabs = within(pane(view)).getAllByRole("tab");
      expect(tabs.map((each) => boxOf(each).getAttribute("data-tab-mark"))).toEqual(["transcript", "sister", "resources"]);
      // One slot, one room: the three tabs differ in nothing but their glyph and what stands in the slot.
      expect(new Set(tabs.map((each) => boxOf(each).className)).size).toBe(1);
      expect(new Set(tabs.map((each) => each.className)).size).toBe(1);
      expect(tabs.every((each) => !!boxOf(each).querySelector("[data-tab-glyph] svg"))).toBe(true);
      const rest = frame(list);
      // Every combination he can meet: her sign, a new resource, the master's turn, and all at once.
      const combos: [boolean, boolean, SessionMeta["status"]][] = [[true, false, "idle"], [false, true, "idle"], [true, true, "idle"], [false, false, "running"], [true, false, "running"], [true, true, "watching"], [false, false, "idle"]];
      for (const [she, resource, status] of combos) {
        works = she;
        made = resource;
        push(status);
        view.rerender(<Page />);
        expect([she, resource, status, frame(list)]).toEqual([she, resource, status, rest]);
        expect(!!signOf(tabs[1]!).querySelector("[data-testid=she-works]")).toBe(she);
        expect(!!signOf(tabs[2]!).querySelector("[data-testid=new-resource]")).toBe(resource);
      }
      // Her working mark shows with her own face in front; a new resource never with its own.
      works = true;
      made = true;
      view.rerender(<Page />);
      act(() => fireEvent.click(tabs[2]!));
      expect(signOf(tabs[2]!).childNodes).toHaveLength(0);
      expect(signOf(tabs[1]!).querySelector("[data-testid=she-works]")).toBeTruthy();
    });

    it("writes the slot after the name, so a tab's name reads the name first and then its sign", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      push("running");
      const view = render(<Page />);
      const tab = within(pane(view)).getByRole("tab", { name: "Transcript: working" });
      expect(tab.textContent).toBe("Transcript: working");
      expect(tab.firstChild!.nodeType).toBe(Node.TEXT_NODE);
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

    it("narrow, the board's tab leads with a glyph slot too, and holds no sign", () => {
      bind("sister", sister);
      const real = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = () => ({ width: 390, height: 760, x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 760, toJSON: () => ({}) });
      try {
        render(<Page />);
        const row = screen.getAllByRole("tab").slice(0, 3);
        expect(row.map((each) => boxOf(each).getAttribute("data-tab-mark"))).toEqual(["transcript", "log", "sister"]);
        expect(new Set(row.map((each) => boxOf(each).className)).size).toBe(1);
        expect(new Set(row.map((each) => each.className)).size).toBe(1);
        expect(signOf(row[1]!).childNodes).toHaveLength(0);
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
      expect(signOf(tab(view)).childNodes).toHaveLength(0);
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

    it("lets nothing in a slot move until this master's page has stood a moment, and again after he switches masters", () => {
      vi.useFakeTimers();
      try {
        bind("sister", sister);
        keepFace("w1", "m1", { open: true, face: "sister" });
        keepFace("w1", "m2", { open: true, face: "sister" });
        const view = render(<Page />);
        const live = () => within(pane(view)).getAllByRole("tab").map((each) => boxOf(each).hasAttribute("data-live"));
        // Just opened: a sign read now (her view, the hosts' answer) draws at once.
        expect(live()).toEqual([false, false]);
        act(() => void vi.advanceTimersByTime(1100));
        expect(live()).toEqual([false, false]);
        act(() => void vi.advanceTimersByTime(200));
        expect(live()).toEqual([true, true]);
        // Another master in the same page: its signs are how it stands, not news.
        view.rerender(<Page masterId="m2" />);
        expect(live()).toEqual([false, false]);
        act(() => void vi.advanceTimersByTime(1300));
        expect(live()).toEqual([true, true]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("grows a sign in by the stylesheet alone, on the wrapper going from empty to not: no class comes or goes with it", () => {
      bind("sister", sister);
      keepFace("w1", "m1", { open: true, face: "sister" });
      open();
      const view = render(<Page />);
      const sign = () => signOf(tab(view));
      const rest = [sign().className, boxOf(tab(view)).querySelector("[data-tab-glyph]")!.className];
      // The wrapper is small and clear while empty; the glyph answers the same rule.
      expect(rest[0]).toContain("empty:scale-25");
      expect(rest[0]).toContain("empty:opacity-0");
      expect(rest[1]).toContain("group-has-[[data-tab-sign]:empty]/slot:opacity-100");
      // Both move only on a page that has stood, and only for a state's mark: the unread dot comes and goes at once.
      expect(rest[0]).toContain("group-data-[live]/slot:has-[[data-slot=status-mark]]:transition-[opacity,scale]");
      expect(rest[1]).toContain("group-data-[live]/slot:group-has-[[data-slot=status-mark]]/slot:transition-[opacity,scale]");
      const moves = rest.join(" ").split(" ").filter((name) => name.endsWith("transition-[opacity,scale]"));
      expect(moves.every((name) => name.startsWith("group-data-[live]/slot:"))).toBe(true);
      // Only a state's mark coming moves anything: a sign that goes, mark or dot, leaves at once and the glyph is back at once.
      expect(moves.every((name) => name.includes("[data-slot=status-mark]"))).toBe(true);
      // Less motion: a fade, and nothing scales.
      expect(rest.every((classes) => classes.includes("motion-reduce:scale-100!"))).toBe(true);
      press();
      expect(sign().querySelector("[data-slot=status-mark]")).toBeTruthy();
      expect([sign().className, boxOf(tab(view)).querySelector("[data-tab-glyph]")!.className]).toEqual(rest);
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

  it("brings the transcript forward for a place in it asked for elsewhere, and waits while the page is covered", () => {
    bind("resources", resources);
    keepFace("w1", "m1", { open: true, face: "resources" });
    const draw = (shown: boolean) => (
      <PaneVisibilityContext.Provider value={shown}>
        <Page />
      </PaneVisibilityContext.Provider>
    );
    const view = render(draw(true));
    act(() => requestTranscriptJump("another", 4));
    expect(screen.getByTestId("resources")).toBeTruthy();
    view.rerender(draw(false));
    act(() => requestTranscriptJump("m1", 41));
    expect(screen.getByTestId("resources")).toBeTruthy();
    view.rerender(draw(true));
    expect(screen.getByTestId("transcript")).toBeTruthy();
    // The transcript takes the place itself.
    expect(takeTranscriptJump("m1")?.seq).toBe(41);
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

  describe("while a file stands beside the page", () => {
    const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
    const press = (name: string | RegExp) => act(() => fireEvent.click(tab(name)));
    const front = () => screen.getAllByRole("tab").find((each) => each.getAttribute("aria-selected") === "true")?.textContent;
    const field = () => screen.getByLabelText<HTMLTextAreaElement>("Master's message");
    const both = () => (bind("sister", sister), bind("resources", resources));
    const onePane = (view: ReturnType<typeof render>) => !!view.container.querySelector("[data-one-pane]");

    it("turns the two panes into one on Transcript, with one row of tabs and no fold control", () => {
      both();
      keepFace("w1", "m1", { open: true, face: "sister" });
      const view = render(<Page />);
      expect(onePane(view)).toBe(false);
      view.rerender(<Page beside />);
      expect(onePane(view)).toBe(true);
      expect(screen.getAllByRole("tab").map((each) => each.textContent)).toEqual(["Transcript", "Board", "Sister", "Resources"]);
      expect(front()).toBe("Transcript");
      expect(screen.getByTestId("transcript")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Transcript, Sister/ })).toBeNull();
      expect(screen.queryByRole("separator")).toBeNull();
    });

    it("keeps the tab he picks through a push and a second file, and starts on Transcript again only for the next first one", () => {
      both();
      const view = render(<Page beside />);
      press("Resources");
      push("running");
      // A second file, or another of its tabs: the page still has something beside it, and nothing here changes.
      view.rerender(<Page beside />);
      expect(front()).toBe("Resources");
      press("Board");
      expect(front()).toBe("Board");
      expect(screen.queryByTestId("transcript")).toBeNull();
      // Into a thread of the batch and back, the file still there: the page is drawn again on what he picked.
      view.unmount();
      const again = render(<Page beside />);
      expect(front()).toBe("Board");
      again.rerender(<Page />);
      again.rerender(<Page beside />);
      expect(front()).toBe("Transcript: working");
    });

    it("gives the two panes back as he left them, face and fold, whatever he picked beside the file", () => {
      both();
      for (const left of [{ open: true, face: "sister" }, { open: false, face: "resources" }] as const) {
        keepFace("w1", "m1", left);
        const view = render(<Page />);
        view.rerender(<Page beside />);
        press("Resources");
        press("Board");
        expect(faceOf("w1", "m1")).toEqual(left);
        view.rerender(<Page />);
        expect(onePane(view)).toBe(false);
        expect(pane(view).hasAttribute("inert")).toBe(!left.open);
        expect(!!screen.queryByTestId("sister")).toBe(left.open);
        expect(faceOf("w1", "m1")).toEqual(left);
        cleanup();
      }
    });

    it("keeps one field: his draft and the caret stay as the file opens and closes, and he can write on Transcript and Board alone", () => {
      both();
      keepFace("w1", "m1", { open: true, face: "sister" });
      const view = render(<Page />);
      const was = field();
      act(() => was.focus());
      fireEvent.change(was, { target: { value: "Land the cap" } });
      was.setSelectionRange(4, 4);
      expect(was.dataset.under).toBe("board");
      view.rerender(<Page beside />);
      expect(field()).toBe(was);
      expect([document.activeElement === was, was.value, was.selectionStart]).toEqual([true, "Land the cap", 4]);
      expect([was.dataset.under, was.closest("[inert]")]).toEqual(["transcript", null]);
      press("Board");
      expect([was.dataset.under, was.closest("[inert]")]).toEqual(["tab", null]);
      press("Sister");
      expect(was.closest("[inert]")).not.toBeNull();
      press("Transcript");
      expect(was.closest("[inert]")).toBeNull();
      view.rerender(<Page />);
      expect(field()).toBe(was);
      expect(was.value).toBe("Land the cap");
    });

    it("never mounts the transcript again as the file opens and closes", () => {
      const mounts = vi.fn();
      const Transcript = () => (useEffect(() => mounts(), []), <div data-testid="transcript" />);
      keepFace("w1", "m1", { open: true, face: "transcript" });
      const view = render(<Page transcript={<Transcript />} />);
      const was = screen.getByTestId("transcript");
      view.rerender(<Page transcript={<Transcript />} beside />);
      view.rerender(<Page transcript={<Transcript />} />);
      expect(screen.getByTestId("transcript")).toBe(was);
      expect(mounts).toHaveBeenCalledTimes(1);
    });

    it("leaves him in the sister's field when a file opens while he types there", () => {
      bind("sister", { Body: () => <textarea aria-label="Ask the sister" /> });
      keepFace("w1", "m1", { open: true, face: "sister" });
      const view = render(<Page />);
      const hers = screen.getByLabelText("Ask the sister");
      act(() => hers.focus());
      view.rerender(<Page beside />);
      expect(screen.getByLabelText("Ask the sister")).toBe(hers);
      expect(document.activeElement).toBe(hers);
      // Leaving the field moves nothing: the pane stays where it opened.
      act(() => hers.blur());
      expect(front()).toBe("Sister");
    });

    it("gives the caret back when a file's editor takes the focus as it loads, and leaves his own press in the file alone", async () => {
      both();
      render(
        <>
          <Page beside />
          <div data-canvas-pane>
            <input aria-label="Cell" />
          </div>
        </>,
      );
      const cell = screen.getByLabelText("Cell");
      act(() => field().focus());
      await act(async () => cell.focus());
      expect(document.activeElement).toBe(field());
      await act(async () => (fireEvent.pointerDown(cell), cell.focus()));
      expect(document.activeElement).toBe(cell);
    });

    it("brings the transcript forward for a line of the log, and says the signs on its one row", () => {
      both();
      push("watching");
      const view = render(<Page beside />);
      press("Board");
      expect(tab("Transcript: watching")).toBeTruthy();
      expect(screen.getByTestId("sister-mark")).toBeTruthy();
      view.rerender(<Page beside toTranscript={1} />);
      expect(front()).toBe("Transcript: watching");
    });

    it("brings the transcript forward for a place asked for in Resources, and leaves the face he left as it was", () => {
      both();
      keepFace("w1", "m1", { open: true, face: "sister" });
      const view = render(<Page beside />);
      press("Resources");
      act(() => requestTranscriptJump("another", 4));
      expect(front()).toBe("Resources");
      act(() => requestTranscriptJump("m1", 41));
      expect(front()).toBe("Transcript");
      expect(screen.getByTestId("transcript")).toBeTruthy();
      expect(faceOf("w1", "m1")).toEqual({ open: true, face: "sister" });
      // The transcript takes the place itself; the file closed, his two panes are as he left them.
      expect(takeTranscriptJump("m1")?.seq).toBe(41);
      view.rerender(<Page />);
      expect(screen.getByTestId("sister")).toBeTruthy();
    });

    it("brings its covered field back for words put in his draft from the file", async () => {
      both();
      render(<Page beside />);
      press("Resources");
      act(() => focusComposer(field()));
      await joined();
      expect(front()).toBe("Transcript");
      expect(document.activeElement).toBe(field());
    });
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
