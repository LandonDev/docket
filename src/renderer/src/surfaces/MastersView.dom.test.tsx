// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MastersState } from "@shared/mastersRules";
import { runAgainWords } from "./threads/master/boardModel";
import { ORDER_NEEDS_UPDATE, ORDER_WAITS_ON_QUESTION } from "@shared/batchWords";

const h = vi.hoisted(() => ({
  state: { hosts: [], masters: [], ready: true } as MastersState,
  now: 0,
  acks: [] as string[],
  sent: [] as { id: string; text: string; order: boolean }[],
  may: true,
  held: null as string | null,
  provisional: [] as string[],
  refuse: null as string | null,
}));
vi.mock("../lib/masters", () => ({ useMasters: () => ({ state: h.state, now: h.now }) }));
vi.mock("../lib/native", async (original) => ({ ...(await original<typeof import("../lib/native")>()), masters: { watch: () => undefined, ack: (hostId: string, id: string, only?: string) => void h.acks.push([hostId, id, only].filter(Boolean).join(":")) } }));
vi.mock("../lib/linkMay", () => ({ capsMay: () => h.may }));
vi.mock("../lib/connection/degraded", async (original) => ({ ...(await original<typeof import("../lib/connection/degraded")>()), useHostHeld: () => h.held }));
vi.mock("../lib/tcserver/commands", () => ({
  queueOrder: async (id: string, text: string) => {
    if (h.refuse) throw new Error(h.refuse);
    h.sent.push({ id, text, order: true });
  },
}));
vi.mock("../lib/tcserver/store", async (original) => {
  const actual = await original<typeof import("../lib/tcserver/store")>();
  return { ...actual, sessionStore: { ready: async () => {}, get: () => null, provisional: (id: string, key: string) => void h.provisional.push(`${key}:${id}`) }, useSessionMeta: () => null };
});
// the window's own buttons belong to the frame's tests
vi.mock("../chrome/WindowControls", () => ({ WindowControls: () => null }));
vi.mock("../chrome/TitleBar", () => ({ OverlayNav: () => null }));

import { MastersPage, MastersView, ProjectMark } from "./MastersView";
import fixtures, { FIXTURE_NOW, rowsOf, STATES } from "./MastersView.fixtures";

beforeEach(() => {
  h.now = FIXTURE_NOW;
  h.state = { hosts: [{ id: "box", name: "The box", up: true }], masters: [], ready: true };
  h.acks.length = 0;
  h.sent.length = 0;
  h.provisional.length = 0;
  h.may = true;
  h.held = null;
  h.refuse = null;
});
afterEach(cleanup);

/** The list's region while its bones show. */
const loading = (): Element | null => document.querySelector('[data-region][data-bones][aria-busy="true"]');
const fixture = (name: string) => fixtures.find((f) => f.name.startsWith(name))!;
const masters = (): HTMLElement[] => screen.queryAllByRole("listitem");
const text = (el: Element | null | undefined): string => el?.textContent ?? "";
const part = (el: Element, name: string): string => text(el.querySelector(`[data-row-${name}]`));
const stops = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-roving-key]")];

describe("the Masters page", () => {
  it("a master with nothing for him is two lines: its title, and its status with that status's age", () => {
    render(<MastersPage {...fixture("Two masters").props} />);
    const [first, second] = masters();
    expect(masters().length).toBe(2);
    expect(part(first, "title")).toBe("Docket Philosophy");
    expect(part(first, "line")).toBe("A3 is in its last review round and F4 is landing; twenty-one lanes are in.");
    expect(part(first, "when")).toBe("4 min ago");
    // Grounded: the status is under its title, and its age under the row's mark, each in its own column's second line.
    const col = (el: Element, name: string): string => el.querySelector(`[data-row-${name}]`)!.className;
    expect(col(first, "title")).toMatch(/\bcol-start-2 row-start-1\b/);
    expect(col(first, "line")).toMatch(/\bcol-start-2 row-start-2\b/);
    expect(col(first, "when")).toMatch(/\bcol-start-1\b/);
    expect(col(first, "when")).toMatch(/\brow-start-2\b/);
    // Nothing shares the status's line but its own column neighbours: a status with no finish beside it runs to the row's end.
    expect(col(second, "line")).toContain("col-span-2");
    expect(col(first, "line")).not.toContain("col-span-2");
    expect(part(first, "project")).toBe("Docket");
    expect(part(second, "title")).toBe("Update 39 Master");
    // nothing under either: no need, no count, no thread
    expect(document.querySelectorAll("[data-need], [data-sub-master]").length).toBe(0);
    expect(first.querySelectorAll("button").length).toBe(1);
  });

  it("says when a working master's batch will be done under its workspace, on that column's edge, the time in medium weight; a master with no time says none", () => {
    render(<MastersPage {...fixture("Two masters").props} />);
    const [first, second] = masters();
    const finish = first.querySelector("[data-row-finish]")!;
    // 1:30 AM and a hundred minutes: 3:10 AM on this device's clock.
    expect(finish.textContent).toBe("Done about 3:10 AM");
    expect(finish.querySelector(".font-medium")?.textContent).toBe("3:10 AM");
    expect(finish.className).toContain("text-foreground");
    // The workspace's column, one line down: never on the status's line beside its age.
    expect(first.querySelector("[data-row-project]")!.parentElement!.className).toMatch(/\bcol-start-3 row-start-1\b/);
    expect(finish.className).toMatch(/\bcol-start-3 row-start-2\b/);
    expect(finish.parentElement).toBe(first.querySelector("[data-row-title]")!.parentElement);
    expect(within(first).getByRole("button", { name: "Docket Philosophy, working, A3 is in its last review round and F4 is landing; twenty-one lanes are in., Done about 3:10 AM, 4 min ago" })).toBeTruthy();
    expect(second.querySelector("[data-row-finish]")).toBeNull();
  });

  it("a finish beside something that waits on him says it holds only once he has acted: needs you first, under it on its edge, in amber", () => {
    const two = fixture("Two masters").props;
    const need = { key: "box:m1:n1", id: "n1", title: "Enter Apple's code", at: FIXTURE_NOW - 3 * 60_000 } as (typeof two.rows)[number]["needs"][number];
    const asks = { ...two, rows: two.rows.map((row) => (row.eta ? { ...row, needs: [need] } : row)) };
    render(<MastersPage {...asks} />);
    const [first] = masters();
    const said = first.querySelector("[data-row-needs-first]")!;
    expect(said.textContent).toBe("needs you first");
    expect(said.className).toContain("text-warning");
    // Under the finish on the workspace's column: the third line, the fourth when the finish is also late.
    expect(said.className).toMatch(/\bcol-start-3\b/);
    expect(said.className).toMatch(/\brow-start-3\b/);
    expect(within(first).getByRole("button", { name: /, Done about 3:10 AM, needs you first, 4 min ago$/ })).toBeTruthy();
    cleanup();
    // With nothing for him the finish is the plain promise it was.
    render(<MastersPage {...two} />);
    expect(masters()[0].querySelector("[data-row-needs-first]")).toBeNull();
  });

  it("says how late a finish is under it, muted, in a board row's words, and no finish once its moment has passed", () => {
    const two = fixture("Two masters").props;
    const with_ = (eta: (was: NonNullable<(typeof two.rows)[number]["eta"]>) => NonNullable<(typeof two.rows)[number]["eta"]>) => ({ ...two, rows: two.rows.map((row) => (row.eta ? { ...row, eta: eta(row.eta) } : row)) });
    render(<MastersPage {...with_((eta) => ({ ...eta, slip: 45 * 60_000 }))} />);
    const [first] = masters();
    expect(first.querySelector("[data-row-finish]")!.textContent).toBe("Done about 3:10 AM");
    const late = first.querySelector("[data-row-late]")!;
    expect(late.textContent).toBe("45 min late");
    expect(late.className).toContain("text-muted-foreground");
    expect(late.className).not.toMatch(/warning|destructive|hidden|truncate/);
    // Under the finish, on the same edge: the slip is whole on screen at every width, and never beside the time.
    expect(late.className).toMatch(/\bcol-start-3 row-start-3\b/);
    expect(first.querySelector("[data-row-finish]")!.className).not.toMatch(/truncate|whitespace-nowrap/);
    expect(within(first).getByRole("button", { name: /, Done about 3:10 AM, 45 min later than planned, 4 min ago$/ })).toBeTruthy();
    cleanup();
    // A time from before a sleep: nothing is said until the host answers.
    render(<MastersPage {...with_((eta) => ({ ...eta, at: FIXTURE_NOW - 15 * 60_000 }))} />);
    expect(masters()[0].querySelector("[data-row-finish]")).toBeNull();
    expect(within(masters()[0]).getByRole("button").getAttribute("aria-label") ?? "").not.toContain("Done about");
  });

  it("reads a row's cut again when a finish comes to stand under its workspace: the status has less room in a row no wider or narrower", () => {
    const two = fixture("Two masters").props;
    const bare = { ...two, rows: two.rows.map(({ eta: _eta, ...row }) => row) };
    // jsdom lays nothing out: the status is cut only while a finish stands in the end column beside it.
    const wide = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-row-line") && this.closest("[data-master]")?.querySelector("[data-row-finish]") ? 500 : 0;
    });
    const room = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-row-line") ? 300 : 0;
    });
    try {
      const view = render(<MastersPage {...bare} />);
      const open = () => masters()[0].querySelector<HTMLElement>("[data-row-open]")!;
      expect(open().dataset.rowCut).toBeUndefined();
      view.rerender(<MastersPage {...two} />);
      expect(masters()[0].querySelector("[data-row-finish]")).toBeTruthy();
      // The tooltip that says the status whole is on from that render.
      expect(open().dataset.rowCut).toBe("true");
      view.rerender(<MastersPage {...bare} />);
      expect(open().dataset.rowCut).toBeUndefined();
    } finally {
      wide.mockRestore();
      room.mockRestore();
    }
  });

  it("says no finish for a master on a host out of reach: its time is from when it was last heard", () => {
    render(<MastersPage {...fixture("A host out of reach").props} />);
    expect(masters().find((m) => m.dataset.master === "mac1")!.querySelector("[data-row-finish]")).toBeNull();
    cleanup();
    // In reach, the same master says it.
    render(<MastersPage {...fixture("Twenty").props} />);
    expect(masters().find((m) => m.dataset.master === "mac1")!.querySelector("[data-row-finish]")?.textContent).toMatch(/^Done about \d{1,2}:\d\d AM$/);
  });

  it("is sorted by need, with no headings: what only he can do, then working, then still, then finished", () => {
    render(<MastersPage {...fixture("Eight:").props} />);
    expect(masters().map((m) => `${m.dataset.tier} ${part(m, "title")}`)).toEqual([
      "needs iOS batch 2",
      "needs Release train",
      "working Docket Philosophy",
      "working SkyV3 Master",
      "working Update 39 Master",
      "quiet Crew pay",
      "quiet Work workspaces",
      "finished Mobile follow up",
    ]);
    expect(screen.queryAllByRole("heading").length).toBe(0);
  });

  it("lists under a master only what only he can do, each on one line with one press", () => {
    render(<MastersPage {...fixture("Eight:").props} />);
    const ios = masters()[0];
    const lines = [...ios.querySelectorAll<HTMLElement>("[data-need]")];
    expect(lines.map((n) => `${n.dataset.needKind}: ${text(n.querySelector(".truncate"))}`)).toEqual(["item: Enter Apple's codePush notifications, on the Mac", "thread: Pricing surveyNeeds your answer", "step: Screenshot pass failed"]);
    // one control a line: the line itself, or Run again and nothing else
    expect(lines.map((n) => [...n.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent))).toEqual([["Enter Apple's code, Push notifications, on the Mac"], ["Pricing survey, Needs your answer"], ["Run again"]]);
    // the status is still the master's own words, said once
    expect(part(ios, "line")).toBe("The gate runs on the merged tree. I need the code Apple sent you.");
  });

  it("a failed step's Run again is described by its line, which is no press of its own", () => {
    render(<MastersPage {...fixture("Eight:").props} />);
    const line = document.querySelector<HTMLElement>('[data-need-kind="step"]')!;
    const press = within(line).getByRole("button", { name: "Run again" });
    expect(document.getElementById(press.getAttribute("aria-describedby")!)!.textContent).toBe("Screenshot pass failed");
    expect(line.querySelector("[data-row-open]")).toBeNull();
    // where he may not press it, the line opens the master as the others do
    cleanup();
    const onOpen = vi.fn();
    render(<MastersPage {...fixture("Eight:").props} press={() => null} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: "Screenshot pass failed" }));
    expect(onOpen).toHaveBeenCalledWith({ hostId: "box", id: "ios" }, true);
  });

  it("no line wraps: a title, a status and what he must do each stay on one line at every width", () => {
    render(<MastersPage {...fixture("Eight in the window").props} />);
    for (const el of document.querySelectorAll("[data-row-title], [data-row-line], [data-need] .truncate")) {
      expect(el.className, text(el)).toContain("truncate");
      expect(el.className, text(el)).not.toMatch(/line-clamp|whitespace-normal/);
    }
  });

  it("a sub-master shows under its master, one step in, only because it needs him", () => {
    render(<MastersPage {...fixture("Eight:").props} />);
    const train = masters()[1];
    const sub = train.querySelector<HTMLElement>("[data-sub-master]")!;
    expect(sub.dataset.subMaster).toBe("watch");
    // Its mark stands on its master's title's edge: the block steps in by the lead and its gap, and its own lead is the mark alone.
    expect(sub.className).toContain("ps-[7.25rem]");
    expect(sub.querySelector(":scope > div")!.className).toContain("grid-cols-[16px_minmax(0,1fr)_auto]");
    expect(sub.querySelector("[data-need]")!.className).toContain("grid-cols-[16px_minmax(0,1fr)_auto]");
    expect(train.querySelector(":scope > [data-need]")!.className).toContain("grid-cols-[6.5rem_minmax(0,1fr)_auto]");
    expect(within(sub).getByRole("button", { name: "Watch app, needs you" })).toBeTruthy();
    expect(text(sub.querySelector("[data-need]"))).toBe("Pick one of the three watch faces");
    // it is no row of its own
    expect(masters().map((m) => m.dataset.master)).not.toContain("watch");
  });

  it("says a limit, a stuck batch and a finished one in the status's place", () => {
    render(<MastersPage {...fixture("Eight:").props} />);
    const of = (id: string) => masters().find((m) => m.dataset.master === id)!;
    expect(part(of("sky"), "line")).toBe("Personal hit its 5-hour limit");
    expect(of("sky").querySelector("[data-row-when]")).toBeNull();
    expect(part(of("stuck"), "line")).toBe("Blocked: Mileage sheet was stopped");
    expect(of("stuck").querySelector("[data-need]")).toBeNull();
    expect(part(of("refs"), "line")).toBe("Landed Assignments sheet, Game day checklist and 4 more");
    expect(part(of("refs"), "when")).toBe("2 hr ago");
  });

  it("a press on a master opens it; a press on a batch thread that asks opens that thread on its own host", () => {
    const onOpen = vi.fn();
    render(<MastersPage {...fixture("Eight:").props} onOpen={onOpen} />);
    const ios = masters()[0];
    fireEvent.click(within(ios).getAllByRole("button")[0]);
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ hostId: "box", id: "ios" }), true);
    fireEvent.click(within(ios).getByRole("button", { name: "Enter Apple's code, Push notifications, on the Mac" }));
    expect(onOpen).toHaveBeenLastCalledWith({ hostId: "box", id: "ios" }, true);
    fireEvent.click(within(ios).getByRole("button", { name: "Pricing survey, Needs your answer" }));
    expect(onOpen).toHaveBeenLastCalledWith({ hostId: "mac", id: "ios-b" }, false);
    // the sub-master's own press opens the sub-master
    fireEvent.click(screen.getByRole("button", { name: "Watch app, needs you" }));
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ hostId: "box", id: "watch" }), true);
  });

  it("names a master whole for a screen reader: its title, its state, its status and the age", () => {
    render(<MastersPage {...fixture("Two masters").props} />);
    expect(screen.getByRole("button", { name: "Update 39 Master, working, Landing the last three lanes, then the gate., 11 min ago" })).toBeTruthy();
  });

  it("is one tab stop: the first line takes the focus as the page opens and the arrows walk every line, Run again among them", () => {
    render(<MastersPage {...fixture("Eight:").props} />);
    expect(stops().filter((s) => s.tabIndex === 0).map((s) => s.dataset.rovingKey)).toEqual(["box:ios"]);
    expect(document.activeElement).toBe(stops()[0]);
    fireEvent.keyDown(stops()[0], { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("data-roving-key")).toBe("box:ios:item:n1");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    // the failed step's stop is its Run again
    expect(document.activeElement?.textContent).toBe("Run again");
    expect(stops().filter((s) => s.tabIndex === 0).map((s) => s.textContent)).toEqual(["Run again"]);
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement?.getAttribute("data-roving-key")).toBe("box:refs");
    expect(stops().filter((s) => s.tabIndex === 0).length).toBe(1);
  });

  it("when the focused line leaves with a push, the focus goes to the line that took its place", () => {
    const base = fixture("Eight:").props;
    const view = render(<MastersPage {...base} />);
    fireEvent.keyDown(stops()[0], { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("data-roving-key")).toBe("box:ios:item:n1");
    // the master's item is answered: its line is gone
    const without = base.rows.map((row) => (row.id === "ios" ? { ...row, needs: row.needs.filter((n) => n.kind !== "item") } : row));
    act(() => view.rerender(<MastersPage {...base} rows={without} />));
    expect(document.activeElement?.getAttribute("data-roving-key")).toBe("box:ios:thread:mac:ios-b");
    expect(stops().filter((s) => s.tabIndex === 0).map((s) => s.dataset.rovingKey)).toEqual(["box:ios:thread:mac:ios-b"]);
  });

  it("when a line's control is swapped under the same key (Run again gives way as its host drops), the focus stays on that line", () => {
    const base = fixture("Eight:").props;
    const view = render(<MastersPage {...base} />);
    const run = screen.getByRole("button", { name: "Run again" });
    act(() => run.focus());
    expect(document.activeElement).toBe(run);
    act(() => view.rerender(<MastersPage {...base} press={() => null} />));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Screenshot pass failed");
    expect(document.activeElement?.getAttribute("data-roving-key")).toBe("box:ios:step:Screenshot pass");
  });

  it("writes a workspace's name out in the row's tooltip, never cut, and cuts it only in its column", () => {
    const long = "A workspace whose name runs well past its column";
    const { container, unmount } = render(<ProjectMark glyph={null} name={long} whole />);
    expect(container.textContent).toBe(long);
    expect(container.querySelector(".truncate, .sr-only")).toBeNull();
    expect(container.querySelector("[data-tip-project]")!.className).not.toContain("w-40");
    unmount();
    const column = render(<ProjectMark glyph={null} name={long} />);
    expect(column.container.querySelector("[data-row-project] .truncate")).toBeTruthy();
  });

  it("does not take the focus back for a line that leaves after he moved out of the list", () => {
    const base = fixture("Eight:").props;
    const view = render(
      <>
        <input aria-label="elsewhere" />
        <MastersPage {...base} />
      </>,
    );
    fireEvent.keyDown(stops()[0], { key: "ArrowDown" });
    const elsewhere = screen.getByLabelText("elsewhere");
    act(() => elsewhere.focus());
    const without = base.rows.map((row) => (row.id === "ios" ? { ...row, needs: row.needs.filter((n) => n.kind !== "item") } : row));
    act(() =>
      view.rerender(
        <>
          <input aria-label="elsewhere" />
          <MastersPage {...base} rows={without} />
        </>,
      ),
    );
    expect(document.activeElement).toBe(elsewhere);
  });

  it("a host out of reach keeps its masters as last heard: title and lead muted, never by opacity, with its one state's words under its workspace and no age", () => {
    render(<MastersPage {...fixture("A host out of reach").props} />);
    const far = masters().find((m) => m.dataset.master === "mac1")!;
    expect(far.dataset.hostOffline).toBe("true");
    expect(part(far, "when")).toBe("This Mac is offline");
    // One place for them, a fact of the end column like a finish: under the workspace, whole (a long host's name wraps), and under the status in a narrow page.
    expect(far.querySelectorAll(":scope > div:first-child [data-row-when]").length).toBe(1);
    const words = far.querySelector("[data-row-when]")!;
    expect(words.className).toMatch(/\bcol-start-3 row-start-2\b/);
    expect(words.className).not.toMatch(/truncate|whitespace-nowrap/);
    expect(words.parentElement).toBe(far.querySelector("[data-row-title]")!.parentElement);
    expect(far.querySelector("[data-row-title]")!.className).toContain("text-muted-foreground");
    expect(far.querySelector('[data-slot="status-mark"]')!.className).toContain("text-muted-foreground");
    expect(far.className).not.toContain("opacity");
    const near = masters().find((m) => m.dataset.master === "u39")!;
    expect(near.dataset.hostOffline).toBeUndefined();
    expect(near.querySelector(":scope > div [data-row-when]")!.textContent).toBe("11 min ago");
    expect(near.querySelector(":scope > div [data-row-when]")!.className).toMatch(/\bcol-start-1\b/);
    expect(near.querySelector('[data-slot="status-mark"]')!.className).not.toContain("text-muted-foreground");
  });

  it("what sits on a host out of reach says so on its own line, under a master in reach: a sub-master, and a batch thread that asks", () => {
    render(<MastersPage {...fixture("A host out of reach").props} />);
    const near = masters().find((m) => m.dataset.master === "u39")!;
    const sub = near.querySelector<HTMLElement>("[data-sub-master]")!;
    expect(sub.dataset.subMaster).toBe("far-sub");
    expect(sub.dataset.hostOffline).toBe("true");
    expect(part(sub, "when")).toBe("This Mac is offline");
    expect(within(sub).getByRole("button", { name: "Packaged proof, needs you, This Mac is offline" })).toBeTruthy();
    // what it asks is as last heard too: its own line takes the muted ink
    expect(sub.querySelector("[data-need] .truncate")!.className).toContain("text-muted-foreground");
    // the survey runs on the Mac: its line says the link is down, not that it waits on him as if he could answer
    const ios = masters().find((m) => m.dataset.master === "ios")!;
    const survey = ios.querySelector<HTMLElement>('[data-need-kind="thread"]')!;
    expect(survey.dataset.hostOffline).toBe("true");
    expect(within(survey).getByRole("button", { name: "Pricing survey, This Mac is offline" })).toBeTruthy();
    // in reach, neither says anything of its host
    cleanup();
    render(<MastersPage {...fixture("Eight:").props} />);
    expect(document.querySelector("[data-sub-master] [data-row-when]")).toBeNull();
    expect(document.querySelector("[data-need][data-host-offline]")).toBeNull();
  });

  it("draws bones before any host has answered, and one empty state when no master is at work", () => {
    const { unmount } = render(<MastersPage {...fixture("Before any host").props} />);
    expect(loading()).toBeTruthy();
    // the bones are no rows: nothing in them is listed or takes the focus
    expect(masters().length).toBe(0);
    expect(screen.queryByText("No masters at work")).toBeNull();
    unmount();
    render(<MastersPage {...fixture("No masters at work").props} />);
    expect(screen.getByText("No masters at work")).toBeTruthy();
    expect(screen.getByText("Masters show here while they work or need you")).toBeTruthy();
    expect(masters().length).toBe(0);
  });

  it("holds twenty, each a row of its own", () => {
    render(<MastersPage {...fixture("Twenty").props} />);
    expect(masters().length).toBe(20);
    // a row that needs nothing never grows past its two lines: nothing but its open control
    for (const m of masters().filter((m) => m.dataset.tier !== "needs")) expect(m.querySelectorAll("button").length).toBe(1);
  });
});

describe("MastersView", () => {
  const view = (onOpenThread = vi.fn(), onClose = vi.fn()) => {
    const drawn = render(<MastersView onClose={onClose} onToggleSidebar={() => undefined} onOpenThread={onOpenThread} />);
    return { onOpenThread, onClose, ...drawn };
  };

  beforeEach(() => {
    h.state = STATES.EIGHT;
  });

  it("is a region named Masters under its own header, with the rows the shared rules give", () => {
    view();
    const region = screen.getByRole("region", { name: "Masters" });
    expect(within(region).getByRole("heading", { level: 1 }).textContent).toBe("Masters");
    expect(masters().map((m) => m.dataset.master)).toEqual(rowsOf(STATES.EIGHT).map((r) => r.id));
  });

  it("a press on a master sees its failure, closes the page and opens the master on its host", () => {
    const { onOpenThread, onClose } = view();
    fireEvent.click(screen.getByRole("button", { name: /^iOS batch 2, needs you/ }));
    expect(h.acks).toEqual(["box:ios"]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenThread).toHaveBeenCalledWith("ios", "box");
  });

  it("a press on a batch thread opens the thread and sees nothing of the master's", () => {
    const { onOpenThread } = view();
    fireEvent.click(screen.getByRole("button", { name: "Pricing survey, Needs your answer" }));
    expect(h.acks).toEqual([]);
    expect(onOpenThread).toHaveBeenCalledWith("ios-b", "mac");
  });

  it("Run again is his word to the master, as the board sends it; it leaves the page open and marks the failure seen, so the line goes", async () => {
    const { onClose } = view();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Run again" })));
    expect(h.sent).toEqual([{ id: "ios", text: runAgainWords("Screenshot pass"), order: true }]);
    // the window held no row for the master yet: a provisional one on its host stands for it
    expect(h.provisional).toEqual(["box:ios"]);
    // the step's failure alone is seen: a failed turn he has not looked at would still call him
    expect(h.acks).toEqual(["box:ios:step"]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a host that takes no orders, or a master waiting on a question: nothing goes, the line stays, and the master opens", async () => {
    for (const words of [ORDER_NEEDS_UPDATE, ORDER_WAITS_ON_QUESTION]) {
      h.refuse = words;
      const { onOpenThread, unmount } = view();
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Run again" })));
      expect(h.sent).toEqual([]);
      expect(h.acks).toEqual(["box:ios"]);
      expect(onOpenThread).toHaveBeenCalledWith("ios", "box");
      unmount();
      h.acks.length = 0;
    }
  });

  it("offers no Run again where his key may not send: the line opens the master instead", () => {
    h.may = false;
    const { onOpenThread } = view();
    expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Screenshot pass failed" }));
    expect(onOpenThread).toHaveBeenCalledWith("ios", "box");
  });

  it("offers no Run again for a master whose host is out of reach, and holds it while this window's own link is away", () => {
    h.state = { ...STATES.EIGHT, hosts: [{ id: "box", name: "The box", up: false }, STATES.EIGHT.hosts[1]] };
    const first = view();
    expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
    first.unmount();
    h.state = STATES.EIGHT;
    h.held = "The box is offline";
    view();
    const press = screen.getByRole("button", { name: "Run again" }) as HTMLButtonElement;
    expect(press.disabled).toBe(true);
    expect(press.closest("[data-held]")).toBeTruthy();
  });

  it("shows bones until the main process says every host in reach has answered", () => {
    h.state = { hosts: [{ id: "box", name: "The box", up: true }], masters: [], ready: false };
    view();
    expect(loading()).toBeTruthy();
  });
});
