// @vitest-environment jsdom
import { registry as linkRegistry } from "../../lib/connection/registry";
import { IDLE_STATUS, type EnvironmentStatus } from "../../lib/connection/types";
/**
 * A meeting's page (docs/agents/work-prep.md): the facts the host read from LifeOS, each row
 * opening where its thing lives, the ways back and out in its header, and Add people. The host
 * and LifeOS stand in; the people are dummies.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyPrepDoc, type PrepPage } from "@shared/contract-work-prep";
import type { ContextChip } from "@shared/work";
import { openWorkView, workViewNow } from "../../lib/workSwitch";
import type { WorkViewProps } from "../views/registry";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];

const at = (hour: number, minute = 0, day = 23): number => new Date(2026, 10, day, hour, minute).getTime();
const NOW = at(9, 30);

const host = vi.hoisted(() => ({
  /** whether the host makes Microsoft forms (`work.msforms.list`'s `offered`) */
  msforms: false,
  surveys: [] as Record<string, unknown>[],
  asked: [] as { method: string; params: Record<string, unknown> }[],
  page: null as unknown,
  fails: null as string | null,
  pushes: [] as ((push: Record<string, unknown>) => void)[],
  /** suggestion ids LifeOS will not file */
  refuses: [] as string[],
  /** a `decide`, or a save of the people, waits on this before it answers */
  slow: null as Promise<void> | null,
  /** what `work.meetings.start` answers */
  meeting: { status: "transcribing", error: null } as { status: string; error: string | null },
  /** a follow-up thread is already at work, with no meeting of its own */
  busyFollow: false,
}));
const uploads = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[], maxBytes: 200 * 1024 * 1024 }));
vi.mock("../../lib/attachmentUpload", async (original) => ({
  ...(await original<object>()),
  attachmentSettings: async () => ({ maxBytes: uploads.maxBytes }),
  blobSource: async (blob: Blob) => ({ size: blob.size, sha256: "0".repeat(64), read: async () => "" }),
  uploadFile: async (opts: Record<string, unknown> & { onProgress?: (p: { sent: number; total: number }) => void }) => {
    uploads.sent.push({ threadEnv: opts.threadEnv, sessionId: opts.sessionId, name: opts.name, into: opts.into });
    opts.onProgress?.({ sent: 1, total: 2 });
    return { path: `/work/purdue/${String(opts.name)}` };
  },
}));
const outside = vi.hoisted(() => ({ opened: [] as unknown[] }));
const files = vi.hoisted(() => ({ docs: [] as unknown[][] }));
vi.mock("../files/openFrom", () => ({ openDocInFiles: async (...args: unknown[]) => void files.docs.push(args), openInFiles: async (workspace: unknown, what: unknown) => void outside.opened.push({ workspace, what }) }));
vi.mock("../canvas/openOutside", () => ({ openOutside: async (place: unknown, files: unknown) => void outside.opened.push({ place, files }) }));
const held = vi.hoisted(() => ({ opened: [] as unknown[] }));
vi.mock("../canvas/held", async (original) => ({ ...(await original<object>()), openHeld: (ref: unknown, env: string) => void held.opened.push({ ref, env }) }));
vi.mock("../../lib/connection", async (original) => ({
  ...(await original<object>()),
  registry: {
    environment: () => ({ id: "box", name: "The box" }),
    statusOf: () => ({ transport: "open" }),
    subscribe: () => () => {},
    linkOf: () => ({
      onPush: (fn: (push: Record<string, unknown>) => void) => {
        host.pushes.push(fn);
        return () => void host.pushes.splice(host.pushes.indexOf(fn), 1);
      },
      request: async (method: string, params: Record<string, unknown>) => {
        // The Microsoft forms pillar's asks are kept apart: the page's own are what the other cases count.
        if (method === "work.msforms.list") return { forms: [], offered: host.msforms };
        if (method === "work.msforms.survey") return (host.surveys.push(params), { sessionId: "t-survey" });
        host.asked.push({ method, params });
        if (host.fails) throw new Error(host.fails);
        if (method === "work.prep.people" && host.slow) await host.slow;
        if (method === "work.prep.people") host.page = { ...(host.page as PrepPage), rev: (host.page as PrepPage).rev + 1, doc: { ...emptyPrepDoc(), people: params.people } };
        if (method === "work.prep.followUp" && params.recording) return host.busyFollow ? { sessionId: "t-follow" } : { sessionId: "t-follow", itemId: "it1" };
        if (method === "work.meetings.start") return { meeting: host.meeting };
        if (method === "work.prep.notesDoc" && host.slow) await host.slow;
        if (method === "work.prep.notesDoc") {
          const was = host.page as PrepPage;
          const source = { at: "file" as const, host: "box", path: "/work/purdue/Staff sync notes.docx" };
          host.page = { ...was, rev: was.rev + 1, state: "after", doc: { ...was.doc, notes: { text: was.doc.notes?.text ?? "", at: 1, file: source } }, notesFile: { kind: "document", title: "Staff sync notes.docx", source } };
          return { page: host.page, source, title: "Staff sync notes.docx" };
        }
        if (method === "work.prep.brief" || method === "work.prep.followUp") return { sessionId: method === "work.prep.brief" ? "t-brief" : "t-follow" };
        if (method === "work.prep.ahead") return { on: params.on, offered: true };
        if (method === "work.prep.notes") {
          const was = host.page as PrepPage;
          // the host's rule: a save from a dialog that opened on other words than it holds writes nothing
          const now = was.doc.notes?.text ?? "";
          if (typeof params.base === "string" && now.trim() !== params.base.trim() && now.trim() !== String(params.text).trim()) return { page: was, conflict: true };
          host.page = { ...was, rev: was.rev + 1, doc: { ...was.doc, notes: String(params.text).trim() ? { text: String(params.text).trim(), at: 1 } : null } };
        }
        if (method === "work.prep.decide") {
          if (host.slow) await host.slow;
          const was = host.page as PrepPage;
          const ids = params.taskIds as string[];
          const failed = ids.filter((id) => host.refuses.includes(id)).map((id) => ({ id, error: "LifeOS did not answer" }));
          const state = params.decision === "accept" ? "filed" : "rejected";
          const tasks = was.doc.after!.tasks.map((t) => (ids.includes(t.id) && !host.refuses.includes(t.id) ? { ...t, state, ...(state === "filed" ? { lifeosTaskId: `task-${t.id}` } : {}) } : t));
          host.page = { ...was, rev: was.rev + 1, doc: { ...was.doc, after: { ...was.doc.after!, tasks } } };
          return { page: host.page, failed };
        }
        return { page: await host.page };
      },
    }),
  },
}));
const lifeos = vi.hoisted(() => ({ asked: [] as { name: string; args: Record<string, unknown> }[], loading: false }));
/** The threads this window holds, by id, with their status. */
const threads = vi.hoisted(() => ({ status: {} as Record<string, string> }));
vi.mock("../../lib/tcserver/store", async (original) => ({
  ...(await original<object>()),
  useSessionMetaValue: (id: string | null | undefined, read: (meta: { status: string }) => unknown) => (id && threads.status[id] ? read({ status: threads.status[id]! }) : undefined),
}));
const native = vi.hoisted(() => ({ opened: [] as string[] }));
vi.mock("../../lib/native", async (original) => ({ ...(await original<object>()), openUrl: (url: string) => (native.opened.push(url), Promise.resolve()) }));
vi.mock("../shell/lifeos", async (original) => ({
  ...(await original<object>()),
  useLifeosQuery: (_session: unknown, name: string, args: Record<string, unknown>) => {
    lifeos.asked.push({ name, args });
    if (name === "mail:faces") return { status: "ready", value: [] };
    if (name === "people:directory" && lifeos.loading) return { status: "loading" };
    if (name === "people:directory")
      return {
        status: "ready",
        value: [
          { _id: "p1", name: "Maya Chen", emails: ["maya@x.test"] },
          { _id: "p3", name: "Dana Reyes", emails: ["dana@x.test"] },
          { _id: "p4", name: "Sam Whitaker", emails: ["sam@x.test"] },
        ],
      };
    return { status: "loading" };
  },
}));

const { View, Head, Title, Kept, PageVerbs, PrepPageBody } = await import("./PrepView");
const { resetPrep } = await import("./data");
const { workOpenPort } = await import("../../lib/workSwitch");
const { forgetOffered } = await import("../msforms/offer");
// The dialogs are a chunk of their own: here before the first press, as a hover would have it.
await import("./PrepDialogs");

const facts = (over: Partial<PrepPage> = {}): PrepPage => ({
  workspaceId: "ws",
  sector: "purdue",
  event: { id: "ev1", title: "Staff sync", startsAt: at(14), endsAt: at(14, 45), allDay: false, location: "RecWell 204", leaveAt: at(13, 40) },
  people: [
    { name: "Maya Chen", address: "maya@x.test", personId: "p1", mail: { id: "m1", subject: "Bracket for Friday", at: at(7, 30), unread: true } },
    { name: "Tom Beck", address: "tom@x.test", personId: "p2", declined: true },
    { name: "Outside Person", address: "out@elsewhere.test" },
  ],
  morePeople: 2,
  invited: ["maya@x.test", "tom@x.test", "out@elsewhere.test"],
  tasks: [
    { id: "t1", title: "Send the seat list", dueAt: at(9, 0, 25), why: "asked", who: "Maya Chen" },
    { id: "t2", title: "Staff handbook update" },
  ],
  files: [{ title: "Join", url: "https://school.zoom.us/j/1" }],
  last: { eventId: "ev0", title: "Staff sync", startsAt: at(14, 0, 16), decided: [{ text: "Scrims move to Thursdays" }], open: [{ text: "Who drives the van", ref: { table: "mailThreads", id: "m9" } }, { text: "Fix the run of show", ref: { table: "docs", id: "d4" } }], tasks: [{ id: "t9", title: "Order jerseys" }] },
  doc: emptyPrepDoc(),
  rev: 0,
  state: "none",
  briefSessionId: null,
  followSessionId: null,
  briefUntil: null,
  followUntil: null,
  briefStartedAt: null,
  followStartedAt: null,
  drafts: [],
  notesFile: null,
  aheadOn: false,
  aheadOffered: true,
  problems: [],
  ...over,
});

let started: ContextChip[];
const props = (): WorkViewProps =>
  ({ env: "box", workspace: { id: "ws", environmentId: "box" }, sector: "purdue", lifeos: { client: {}, state: "connected" }, startThread: (c: ContextChip) => void started.push(c) }) as never;
const tree = (p: WorkViewProps = props()) => (
  <>
    {/* The frame's own heading, where it puts a caret left on nothing (WorkViewPage). */}
    <div data-testid="title" data-view-heading="" tabIndex={-1}>
      <Title {...p} />
    </div>
    <div data-testid="head">
      <Head {...p} />
    </div>
    <View {...p} />
    {/* Add people is the frame's, beside the body (WorkViewPage `Kept`). */}
    <Kept {...p} />
  </>
);
const mount = async () => {
  openWorkView({ workspaceId: "ws", view: "prep", event: "ev1" });
  const view = render(tree());
  await act(async () => {});
  return view;
};
const section = (name: string) => within(screen.getByRole("region", { name }));
const rowsOf = (name: string) => section(name).getAllByRole("listitem").map((r) => r.textContent);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  started = [];
  host.asked = [];
  host.msforms = false;
  host.surveys = [];
  forgetOffered();
  host.fails = null;
  host.page = facts();
  host.pushes = [];
  host.refuses = [];
  host.slow = null;
  host.meeting = { status: "transcribing", error: null };
  host.busyFollow = false;
  uploads.sent = [];
  outside.opened = [];
  uploads.maxBytes = 200 * 1024 * 1024;
  held.opened = [];
  lifeos.asked = [];
  lifeos.loading = false;
  threads.status = {};
  localStorage.clear();
  resetPrep();
});
afterEach(() => {
  cleanup();
  openWorkView(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the page of facts", () => {
  it("reads the meeting from the workspace's host and says when, where and when to leave", async () => {
    await mount();
    expect(host.asked).toEqual([{ method: "work.prep.page", params: { workspaceId: "ws", eventId: "ev1" } }]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Staff sync");
    // "leave 1:40 PM" is one fact on one line: no space in it the line may break at.
    expect(screen.getByText("Today, 2:00 to 2:45 PM, RecWell 204, leave 1:40 PM").textContent).toContain("leave\u00a01:40\u00a0PM");
  });

  it("draws each section that has something, in the page's order, and none that has nothing", async () => {
    await mount();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Last time, Nov 16", "People", "Tasks", "Files and links"]);
    expect(rowsOf("People")).toEqual(["MCMaya ChenBracket for Friday7:30 AM", "TBTom BeckDeclined", "OPOutside Person"]);
    expect(section("People").getByText("and 2 more")).toBeTruthy();
    expect(rowsOf("Tasks")).toEqual(["Send the seat listAsked by Maya ChenWed", "Staff handbook update"]);
    expect(rowsOf("Files and links")).toEqual(["Joinschool.zoom.us"]);
    expect(rowsOf("Last time, Nov 16")).toEqual(["Scrims move to Thursdays", "Who drives the vanLeft open", "Fix the run of showLeft open", "Order jerseysStill to do"]);

    cleanup();
    resetPrep();
    host.page = facts({ tasks: [], files: [], last: null, morePeople: 0 });
    await mount();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["People"]);
  });

  it("opens each row where its thing lives", async () => {
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    await mount();
    // Each press leaves the page for where the thing lives; the page is opened again for the next.
    const press = async (region: string, name: RegExp) => {
      await act(async () => openWorkView({ workspaceId: "ws", view: "prep", event: "ev1" }));
      fireEvent.click(section(region).getByRole("button", { name }));
    };
    // a person: their newest mail, or their page in People when there is none
    await press("People", /Maya Chen/);
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "mail", mail: "m1" });
    await press("People", /Tom Beck/);
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "people", person: "p2" });
    await press("Tasks", /Send the seat list/);
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "tasks", task: "t1" });
    await press("Files and links", /Join/);
    expect(opened).toHaveBeenCalledWith("https://school.zoom.us/j/1", "_blank", "noopener,noreferrer");
    // last time: a line with a reference opens it, a line without one is plain words, and the label opens that page
    await press("Last time, Nov 16", /Who drives the van/);
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "mail", mail: "m9" });
    // a document opens in a Files tab of its own
    await press("Last time, Nov 16", /Fix the run of show/);
    expect(files.docs).toEqual([["ws", { id: "d4" }]]);
    await act(async () => openWorkView({ workspaceId: "ws", view: "prep", event: "ev1" }));
    // someone who is not one of the sector's people opens nothing
    expect(section("People").queryByRole("button", { name: /Outside Person/ })).toBeNull();
    expect(section("Last time, Nov 16").queryByRole("button", { name: /Scrims move/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Last time, Nov 16" }));
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "prep", event: "ev0" });
  });

  it("moves between its rows with the arrow keys", async () => {
    await mount();
    const maya = section("People").getByRole("button", { name: /Maya Chen/ });
    maya.focus();
    fireEvent.keyDown(maya, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toContain("Tom Beck");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(maya);
  });
});

describe("a page with no one on it", () => {
  it("says so in one line and offers Add people", async () => {
    host.page = facts({ people: [], invited: [], morePeople: 0, tasks: [], files: [], last: null });
    await mount();
    expect(section("People").getByText("No one is listed on this meeting")).toBeTruthy();
    // an empty state under the heading, not an item of the list
    expect(section("People").queryAllByRole("listitem")).toEqual([]);
    await act(async () => fireEvent.click(section("People").getByRole("button", { name: "Add people" })));
    expect(await screen.findByRole("dialog", { name: "Add people" })).toBeTruthy();
  });
});

describe("Add people", () => {
  // Council round 4, sitting B (Opus, the meeting's page 1): at 400px every address was cut with no way to read it.
  it("says a cut name and address whole in the row's tip, on the box's focus, only while one is cut", async () => {
    const { tooltipChunk, warmTooltips } = await import("../../components/ui/tooltip");
    await act(async () => {
      await tooltipChunk.load();
      warmTooltips();
    });
    const wide = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("truncate") && (this.textContent ?? "").includes("@") ? 300 : 100;
    });
    const box = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    try {
      await mount();
      await act(async () => fireEvent.click(within(screen.getByTestId("head")).getByRole("button", { name: "More" })));
      await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Add people…" })));
      const dialog = await screen.findByRole("dialog", { name: "Add people" });
      const row = [...dialog.querySelectorAll<HTMLElement>("[data-pick-row]")].find((r) => r.textContent?.includes("@"))!;
      expect(row.hasAttribute("data-base-ui-tooltip-trigger")).toBe(true);
      // Round 3 of area P: the address stands under the name on its edge, never 4px after it in a smaller face.
      const words = row.querySelector<HTMLElement>("[data-person-words]")!;
      expect(words.className).toContain("flex-col");
      expect(words.lastElementChild!.textContent).toContain("@");
      expect(words.lastElementChild!.className).toContain("text-xs");
      await act(async () => {
        row.querySelector<HTMLElement>('[role="checkbox"]')!.focus();
        await new Promise((r) => setTimeout(r, 50));
      });
      const tip = document.querySelector('[data-slot="tooltip-content"]')?.textContent ?? "";
      expect(tip).toContain("@");
    } finally {
      wide.mockRestore();
      box.mockRestore();
    }
  });
});

describe("what does not load", () => {
  it("shows bones while the page is read, in the page's place", async () => {
    let land: (v: unknown) => void = () => {};
    host.page = new Promise((resolve) => (land = resolve));
    openWorkView({ workspaceId: "ws", view: "prep", event: "ev1" });
    const { container } = render(<View {...props()} />);
    expect(container.querySelector("[aria-busy]")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    land(null);
  });

  it("names a part that failed in one line with Retry, and keeps the rest", async () => {
    host.page = facts({ tasks: [], problems: ["tasks"] });
    await mount();
    expect(screen.getByRole("status").textContent).toContain("Tasks did not load");
    expect(rowsOf("People")).toHaveLength(3);
    host.page = facts();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(host.asked.filter((a) => a.method === "work.prep.page")).toHaveLength(2);
    expect(screen.queryByRole("status")).toBeNull();
    expect(rowsOf("Tasks")).toHaveLength(2);
  });

  it("says the whole page did not load in the host's words, with Retry", async () => {
    host.fails = "That event is not in Purdue’s sector.";
    await mount();
    expect(screen.getByText("This page did not load")).toBeTruthy();
    expect(screen.getByText("That event is not in Purdue’s sector.")).toBeTruthy();
    // the retry's read is on its way: the line stays with Retry spinning in place, held (council round 12), never bones
    let land: () => void = () => {};
    host.fails = null;
    const was = host.page;
    host.page = new Promise((resolve) => (land = () => resolve(was)));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(screen.getByText("This page did not load")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" }).querySelector("[data-busy]")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" }).hasAttribute("disabled")).toBe(true);
    await act(async () => land());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Staff sync");
  });

  it("hands the caret on after a Retry takes its own button away: to the view's heading when the read worked, to Retry when the whole page failed again", async () => {
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => (fn(0), 0));
    host.fails = "The host did not answer in time";
    await mount();
    // the whole page fails again: the bones took the button's place, and Retry is back under the caret
    const first = screen.getByRole("button", { name: "Retry" });
    first.focus();
    await act(async () => fireEvent.click(first));
    await act(async () => {});
    expect(screen.getByText("This page did not load")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Retry" }));
    // it works: the page is there, and the caret is on the view's heading, never on nothing
    host.fails = null;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    await act(async () => {});
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Staff sync");
    expect(document.activeElement).toBe(screen.getByTestId("title"));
    // the same for the state line's Retry over a page still shown
    host.fails = "The host did not answer in time";
    await push({ push: "work.prep", workspaceId: "ws", eventId: "ev1", rev: 4 });
    const line = screen.getByRole("button", { name: "Retry" });
    line.focus();
    host.fails = null;
    await act(async () => fireEvent.click(line));
    await act(async () => {});
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("title"));
    vi.unstubAllGlobals();
  });

  it("says a refresh failed while the page it had still shows, and Retry spins until the read is in", async () => {
    await mount();
    host.fails = "The host did not answer in time";
    await push({ push: "work.prep", workspaceId: "ws", eventId: "ev1", rev: 4 });
    expect(screen.getByRole("status").textContent).toContain("This page did not refresh");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Staff sync");
    host.fails = null;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reads the page again when the host says its rev moved, and not for another meeting's push", async () => {
    await mount();
    const push = (p: Record<string, unknown>) => act(async () => host.pushes.forEach((fn) => fn(p)));
    await push({ push: "work.prep", workspaceId: "ws", eventId: "other", rev: 5 });
    await push({ push: "work.prep", workspaceId: "ws", eventId: "ev1", rev: 0 });
    expect(host.asked).toHaveLength(1);
    host.page = facts({ rev: 1, event: { ...facts().event, title: "Staff sync, moved" } });
    await push({ push: "work.prep", workspaceId: "ws", eventId: "ev1", rev: 1 });
    expect(host.asked).toHaveLength(2);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Staff sync, moved");
  });
});

describe("a dialog left open", () => {
  it("is closed when the page goes, so the next meeting's page never opens under it", async () => {
    const view = await mount();
    await act(async () => fireEvent.click(within(screen.getByTestId("head")).getByRole("button", { name: "More" })));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Add people…" })));
    expect(await screen.findByRole("dialog", { name: "Add people" })).toBeTruthy();
    view.unmount();
    await mount();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Agenda's place", () => {
  it("is put back to today when he leaves a meeting's page for anywhere but Agenda", async () => {
    const { agendaPlace } = await import("../agenda/place");
    const far = agendaPlace.get().day + 7 * 86_400_000;
    let view = await mount();
    act(() => agendaPlace.set({ view: "week", day: far, adding: null }));
    // back to Agenda: where he was
    act(() => openWorkView({ workspaceId: "ws", view: "agenda" }));
    view.unmount();
    expect(agendaPlace.get()).toMatchObject({ view: "week", day: far });
    // away to Mail: the visit is over
    view = await mount();
    act(() => openWorkView({ workspaceId: "ws", view: "mail" }));
    view.unmount();
    expect(agendaPlace.get()).toMatchObject({ view: "list" });
    expect(agendaPlace.get().day).not.toBe(far);
  });
});

describe("the header", () => {
  it("leads back to Agenda and names the meeting", async () => {
    await mount();
    expect(screen.getByTestId("title").textContent).toBe("AgendaStaff sync");
    fireEvent.click(screen.getByRole("button", { name: "Back to Agenda" }));
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "agenda" });
  });

  it("keeps Start thread and Add people in More", async () => {
    await mount();
    await act(async () => fireEvent.click(within(screen.getByTestId("head")).getByRole("button", { name: "More" })));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Start thread" })));
    expect(started).toEqual([{ kind: "event", label: "Staff sync", ref: { at: "lifeos", table: "events", id: "ev1" } }]);
    await act(async () => fireEvent.click(within(screen.getByTestId("head")).getByRole("button", { name: "More" })));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Add people…" })));
    expect(await screen.findByRole("dialog", { name: "Add people" })).toBeTruthy();
  });
});

// Council round 1 (R1-B23): a verb held for the link is disabled in place, its tip the link's words.
describe("a held verb", () => {
  it("says why Brief me and Follow up are off while the host's link is down", () => {
    const noop = () => {};
    const verbs = { busy: null, thread: false, brief: "brief" as const, notes: false, rest: 0, ahead: null, onBrief: noop, onFollowUp: noop, onOpenThread: noop, onNotes: noop, onAddPeople: noop, onThread: noop, onDismissRest: noop, onAhead: noop };
    const { rerender } = render(<PageVerbs {...verbs} verb="brief" hostHeld heldWords="The box is not connected" />);
    const brief = screen.getByRole<HTMLButtonElement>("button", { name: "Brief me" });
    expect(brief.disabled).toBe(true);
    expect(brief.closest("[data-held]")).toBeTruthy();
    rerender(<PageVerbs {...verbs} verb="followUp" hostHeld heldWords="The box is not connected" />);
    expect(screen.getByRole("button", { name: "Follow up" }).closest("[data-held]")).toBeTruthy();
    rerender(<PageVerbs {...verbs} verb="followUp" />);
    expect(screen.getByRole("button", { name: "Follow up" }).closest("[data-held]")).toBeNull();
  });
});

describe("Add people", () => {
  const open = async () => {
    await mount();
    await act(async () => fireEvent.click(within(screen.getByTestId("head")).getByRole("button", { name: "More" })));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Add people…" })));
    return within(await screen.findByRole("dialog", { name: "Add people" }));
  };

  it("lists the sector's people who are not on the event, searches them, and keeps the ticked with the page", async () => {
    const dialog = await open();
    expect(lifeos.asked).toContainEqual({ name: "people:directory", args: { sector: "purdue" } });
    // Maya is on the event itself
    expect(dialog.getAllByRole("checkbox").map((c) => c.getAttribute("aria-label"))).toEqual(["Dana Reyes", "Sam Whitaker"]);
    fireEvent.change(dialog.getByLabelText("Search people"), { target: { value: "sam" } });
    expect(dialog.getAllByRole("checkbox").map((c) => c.getAttribute("aria-label"))).toEqual(["Sam Whitaker"]);
    fireEvent.click(dialog.getByRole("checkbox", { name: "Sam Whitaker" }));
    fireEvent.change(dialog.getByLabelText("Search people"), { target: { value: "" } });
    expect(dialog.getByRole("checkbox", { name: "Sam Whitaker" }).getAttribute("aria-checked")).toBe("true");
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Save" })));
    expect(host.asked.at(-1)).toEqual({ method: "work.prep.people", params: { workspaceId: "ws", eventId: "ev1", people: [{ name: "Sam Whitaker", address: "sam@x.test", personId: "p4" }] } });
  });

  it("adds someone LifeOS does not know by the name he typed, and unticks one added before", async () => {
    host.page = facts({ doc: { ...emptyPrepDoc(), people: [{ name: "Dana Reyes", address: "dana@x.test", personId: "p3" }] } });
    const dialog = await open();
    expect(dialog.getByRole("checkbox", { name: "Dana Reyes" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(dialog.getByRole("checkbox", { name: "Dana Reyes" }));
    fireEvent.change(dialog.getByLabelText("Search people"), { target: { value: "Priya Raman" } });
    fireEvent.click(dialog.getByRole("button", { name: "Add “Priya Raman” by name" }));
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Save" })));
    expect(host.asked.at(-1)!.params.people).toEqual([{ name: "Priya Raman" }]);
  });

  it("keeps a name he typed in the list, ticked, and Return in the search adds it and never saves", async () => {
    const dialog = await open();
    expect((dialog.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    const search = dialog.getByLabelText("Search people");
    fireEvent.change(search, { target: { value: "Jordan Ellis" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect((search as HTMLInputElement).value).toBe("");
    expect(dialog.getByRole("checkbox", { name: "Jordan Ellis" }).getAttribute("aria-checked")).toBe("true");
    expect(host.asked.some((a) => a.method === "work.prep.people")).toBe(false);
    // unticked, he is still in the list to tick again; typed again, the list has him and offers no second add
    fireEvent.click(dialog.getByRole("checkbox", { name: "Jordan Ellis" }));
    fireEvent.change(search, { target: { value: "jordan ellis" } });
    expect(dialog.queryByRole("button", { name: /by name/ })).toBeNull();
    expect(dialog.getByRole("checkbox", { name: "Jordan Ellis" }).getAttribute("aria-checked")).toBe("false");
    // Save is for a change: nothing differs from what the page keeps
    expect((dialog.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("has Return tick the one person a search shows, add no stray name for a part of a name, and never save", async () => {
    const dialog = await open();
    const search = dialog.getByLabelText("Search people");
    fireEvent.change(search, { target: { value: "sam" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(dialog.getByRole("checkbox", { name: "Sam Whitaker" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.change(search, { target: { value: "" } });
    expect(dialog.getAllByRole("checkbox").map((c) => c.getAttribute("aria-label"))).toEqual(["Dana Reyes", "Sam Whitaker"]);
    // Return on the empty field, with a change waiting, still does not save
    const sent = fireEvent.keyDown(search, { key: "Enter" });
    expect(sent).toBe(false);
    expect(host.asked.some((a) => a.method === "work.prep.people")).toBe(false);
  });

  it("draws the directory's bones under whoever is already added while it is read", async () => {
    lifeos.loading = true;
    host.page = facts({ doc: { ...emptyPrepDoc(), people: [{ name: "Dana Reyes", address: "dana@x.test", personId: "p3" }] } });
    const dialog = await open();
    expect(dialog.getByRole("checkbox", { name: "Dana Reyes" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Add people" }).querySelector("[aria-busy]")).not.toBeNull();
  });

  it("offers no Add by name for someone the calendar already lists, typed by their address or their name", async () => {
    const dialog = await open();
    const search = dialog.getByLabelText("Search people");
    for (const typed of ["maya@x.test", "Maya Chen", "out@elsewhere.test"]) {
      fireEvent.change(search, { target: { value: typed } });
      expect(dialog.queryByRole("button", { name: /by name/ }), typed).toBeNull();
      expect(dialog.getByText("No matches")).toBeTruthy();
      // and Return adds nothing
      fireEvent.keyDown(search, { key: "Enter" });
      expect(dialog.queryAllByRole("checkbox"), typed).toHaveLength(0);
    }
    fireEvent.change(search, { target: { value: "Jordan Ellis" } });
    expect(dialog.getByRole("button", { name: "Add “Jordan Ellis” by name" })).toBeTruthy();
  });

  it("offers no Add by name for one of the list's own people typed whole, by name or by address: their row is the one to tick", async () => {
    const dialog = await open();
    const search = dialog.getByLabelText("Search people");
    for (const typed of ["sam@x.test", "SAM  whitaker"]) {
      fireEvent.change(search, { target: { value: typed } });
      expect(dialog.getAllByRole("checkbox").map((c) => c.getAttribute("aria-label")), typed).toEqual(["Sam Whitaker"]);
      expect(dialog.queryByRole("button", { name: /by name/ }), typed).toBeNull();
    }
  });

  it("holds the list still while Save is on its way: no tick and no typed name moves it, and the search keeps its caret", async () => {
    const dialog = await open();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Sam Whitaker" }));
    let answer: () => void = () => {};
    host.slow = new Promise<void>((resolve) => (answer = resolve));
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Save" })));
    const search = dialog.getByLabelText("Search people") as HTMLInputElement;
    // read only, not disabled: a refusal leaves him where he was
    expect(search.readOnly).toBe(true);
    expect(search.disabled).toBe(false);
    fireEvent.click(dialog.getByText("Dana Reyes"));
    const dana = dialog.getByRole("checkbox", { name: "Dana Reyes" });
    expect(dana.getAttribute("aria-checked")).toBe("false");
    expect(dana.getAttribute("aria-disabled") ?? (dana as HTMLButtonElement).disabled).toBeTruthy();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(dialog.getByRole("checkbox", { name: "Sam Whitaker" }).getAttribute("aria-checked")).toBe("true");
    await act(async () => answer());
    await act(async () => {});
    expect(host.asked.filter((a) => a.method === "work.prep.people")).toEqual([{ method: "work.prep.people", params: { workspaceId: "ws", eventId: "ev1", people: [{ name: "Sam Whitaker", address: "sam@x.test", personId: "p4" }] } }]);
  });

  it("says why when the host refuses, and keeps the dialog open", async () => {
    const dialog = await open();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Sam Whitaker" }));
    host.fails = "only the owner changes a meeting’s page";
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Save" })));
    expect(dialog.getByText("Only the owner changes a meeting’s page")).toBeTruthy();
  });
});

describe("the body alone", () => {
  it("draws from a page and holds no query, so the preview shows what the app shows", () => {
    render(<PrepPageBody page={facts()} faces={new Map()} now={NOW} onRetry={() => {}} onAddPeople={() => {}} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Staff sync");
    expect(host.asked).toEqual([]);
  });

  it("says what a booking's visitor answered, as text, with the way back to the booking", async () => {
    const page = { ...facts(), meet: { kind: "booking", id: "b_1", title: "Intro call", answers: [{ label: "Which team are you with?", text: "Ridgeline varsity" }, { label: "Anything else?", text: "<b>Not markup</b>" }] } } as PrepPage;
    render(<PrepPageBody page={page} faces={new Map()} now={NOW} onRetry={() => {}} onAddPeople={() => {}} />);
    const section = screen.getByRole("region", { name: "From Intro call" });
    expect([...section.querySelectorAll("[data-prep-answer]")].map((a) => a.textContent)).toEqual(["Which team are you with?Ridgeline varsity", "Anything else?<b>Not markup</b>"]);
    expect(section.querySelector("b")).toBeNull();
    await act(async () => fireEvent.click(within(section).getByRole("button", { name: "From Intro call" })));
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "scheduling" });
    const { placeOf } = await import("../meet/place");
    expect(placeOf("ws")).toEqual({ poll: null, page: null, booking: "b_1" });
  });

  it("names who booked and joins the call named for its kind, with Copy link; an unproven address reads as what they say", async () => {
    const page = { ...facts(), meet: { kind: "booking", id: "b_1", title: "Intro call", answers: [] } } as PrepPage;
    const join = "https://teams.microsoft.com/l/meetup-join/stand-in";
    const meeting = { eventId: "e1", kind: "booking", id: "b_1", title: "Intro call", who: { name: "Riley Moss", email: "riley@x.test", confirmed: false, personId: "p9" }, answers: [], place: { kind: "video", video: "teams" }, join, joinKind: "teams", written: true, stands: true } as const;
    const { rerender } = render(<PrepPageBody page={page} faces={new Map()} now={NOW} onRetry={() => {}} onAddPeople={() => {}} meeting={meeting} />);
    const section = within(screen.getByRole("region", { name: "From Intro call" }));
    expect(section.getAllByRole("listitem")[0]?.textContent).toBe("Booked by Riley Mosssays they are riley@x.test");
    await act(async () => fireEvent.click(section.getByRole("button", { name: /Booked by Riley Moss/ })));
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "people", person: "p9" });
    fireEvent.click(screen.getByRole("button", { name: "Join Teams meeting" }));
    expect(native.opened).toEqual([join]);
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
    // No link yet: the booking sheet's words, and no Join.
    rerender(<PrepPageBody page={page} faces={new Map()} now={NOW} onRetry={() => {}} onAddPeople={() => {}} meeting={{ ...meeting, join: undefined, joinKind: undefined }} />);
    expect(screen.queryByRole("button", { name: "Join Teams meeting" })).toBeNull();
    expect(document.querySelector("[data-prep-join]")?.textContent).toBe("The link will follow");
  });

  it("reads who booked only for a meeting a booking or a pick made", async () => {
    host.page = { ...facts(), meet: { kind: "booking", id: "b_1", title: "Intro call", answers: [] } };
    await mount();
    expect(lifeos.asked.filter((a) => a.name === "meet:ofEvent")).toEqual([{ name: "meet:ofEvent", args: { eventId: "ev1" } }]);
    cleanup();
    resetPrep();
    lifeos.asked.length = 0;
    host.page = facts();
    await mount();
    expect(lifeos.asked.some((a) => a.name === "meet:ofEvent")).toBe(false);
  });

  it("draws nothing of meeting pickers on a page with no poll or booking behind it", () => {
    render(<PrepPageBody page={facts()} faces={new Map()} now={NOW} onRetry={() => {}} onAddPeople={() => {}} />);
    expect(screen.queryByRole("region", { name: /^From / })).toBeNull();
  });
});

// ── The brief (P2), prepare ahead (P3) and after the meeting (P4) ──

const head = () => within(screen.getByTestId("head"));
const push = (p: Record<string, unknown>) => act(async () => host.pushes.forEach((fn) => fn(p)));
const menuRows = async (): Promise<HTMLElement[]> => {
  await act(async () => fireEvent.click(head().getByRole("button", { name: "More" })));
  const menu = await screen.findByRole("menu");
  return [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
};
const more = async (item: string) => {
  const row = (await menuRows()).find((r) => r.textContent === item);
  if (!row) throw new Error(`More has no “${item}”`);
  await act(async () => fireEvent.click(row));
};
const moreRows = async (): Promise<string[]> => {
  const rows = (await menuRows()).map((r) => r.textContent ?? "");
  await act(async () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" }));
  return rows;
};
const BRIEF = { matters: [{ text: "Maya needs the seat list by Wednesday.", ref: { table: "mailThreads" as const, id: "m1" } }, { text: "Tom declined; someone else carries the venue form." }], agreed: [], files: [], at: 5, by: "t-brief" };
const briefed = (over: Partial<PrepPage> = {}) => facts({ doc: { ...emptyPrepDoc(), brief: BRIEF }, rev: 2, state: "briefed", briefSessionId: "t-brief", ...over });

describe("Brief me", () => {
  it("keeps the meeting page and holds Brief me until the host link returns", async () => {
    let status: EnvironmentStatus = { ...IDLE_STATUS, transport: "open" };
    const statusOf = vi.spyOn(linkRegistry, "statusOf").mockReturnValue(status);
    try {
      const view = await mount();
      const brief = () => head().getByRole<HTMLButtonElement>("button", { name: "Brief me" });
      expect(brief().disabled).toBe(false);
      status = { ...status, transport: "reconnecting" };
      statusOf.mockReturnValue(status);
      view.rerender(tree());
      expect(brief().disabled).toBe(true);
      fireEvent.click(brief());
      expect(host.asked.some((a) => a.method === "work.prep.brief")).toBe(false);
      status = { ...status, transport: "open" };
      statusOf.mockReturnValue(status);
      view.rerender(tree());
      expect(brief().disabled).toBe(false);
    } finally {
      statusOf.mockRestore();
    }
  });
  it("opens the brief being written from More, though a follow-up thread stands too", async () => {
    const opened: string[] = [];
    workOpenPort.set((id) => void opened.push(id));
    host.page = facts({ rev: 2, state: "after", briefSessionId: "t-brief", briefUntil: NOW + 600_000, briefStartedAt: NOW - 60_000, followSessionId: "t-follow", doc: { ...emptyPrepDoc(), notes: { text: "Ask Dana about the van.", at: 1 } } });
    await mount();
    await more("Open thread");
    expect(opened).toEqual(["t-brief"]);
    workOpenPort.set(null);
  });

  it("shows the brief being written, and offers no second Brief me, while notes kept early hold the header", async () => {
    host.page = facts({ rev: 2, state: "after", briefSessionId: "t-brief", briefUntil: NOW + 600_000, briefStartedAt: NOW - 60_000, doc: { ...emptyPrepDoc(), notes: { text: "Ask Dana about the van.", at: 1 } } });
    await mount();
    expect(head().getByRole("button", { name: "Follow up" })).toBeTruthy();
    expect(document.querySelector('[data-writing="The brief is being written"]')).toBeTruthy();
    expect(await moreRows()).not.toContain("Brief me");
    expect(await moreRows()).toContain("Open thread");
  });

  it("stays in More before the meeting once notes kept early take the header's place", async () => {
    host.page = facts({ rev: 1, state: "after", doc: { ...emptyPrepDoc(), notes: { text: "Ask Dana about the van.", at: 1 } } });
    await mount();
    expect(head().getByRole("button", { name: "Follow up" })).toBeTruthy();
    await more("Brief me");
    await vi.waitFor(() => expect(host.asked.some((a) => a.method === "work.prep.brief")).toBe(true));
  });

  it("starts the thread on the host and stays on the page, which says Preparing where the brief will be", async () => {
    const opened: string[] = [];
    workOpenPort.set((id) => void opened.push(id));
    await mount();
    expect(document.querySelector('[data-writing="The brief is being written"]')).toBeNull();
    host.page = facts({ rev: 1, state: "working", briefSessionId: "t-brief", briefUntil: NOW + 600_000 });
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Brief me" })));
    expect(host.asked.map((a) => a.method)).toEqual(["work.prep.page", "work.prep.brief", "work.prep.page"]);
    // still the page: no thread was opened for him
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "prep", event: "ev1" });
    expect(opened).toEqual([]);
    expect(head().queryByRole("button", { name: "Brief me" })).toBeNull();
    expect(document.querySelector('[data-writing="The brief is being written"]')).toBeTruthy();
    // Preparing opens the thread
    fireEvent.click(head().getByRole("button", { name: "Preparing" }));
    expect(opened).toEqual(["t-brief"]);
    workOpenPort.set(null);
  });

  it("draws the brief when the thread writes it: body text with no heading, a line with a reference pressable", async () => {
    host.page = facts({ rev: 1, state: "working", briefSessionId: "t-brief", briefUntil: NOW + 600_000 });
    await mount();
    host.page = briefed();
    await push({ push: "work.prep", workspaceId: "ws", eventId: "ev1", rev: 2 });
    const brief = within(screen.getByRole("region", { name: "What matters" }));
    expect(document.querySelector('[data-writing="The brief is being written"]')).toBeNull();
    expect(brief.queryByRole("heading")).toBeNull();
    expect(brief.getByText("Tom declined; someone else carries the venue form.").tagName).toBe("P");
    // lines that land on an open page rise in a step apart; a page opened with its brief does not replay it
    expect(brief.getByText("Tom declined; someone else carries the venue form.").parentElement!.className).toBe("step-land");
    fireEvent.click(brief.getByRole("button", { name: "Maya needs the seat list by Wednesday." }));
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "mail", mail: "m1" });
    // once briefed the header holds no verb; More holds Prepare again and Open thread
    await act(async () => openWorkView({ workspaceId: "ws", view: "prep", event: "ev1" }));
    expect(head().getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More"]);
    expect(await moreRows()).toEqual(["Open thread", "Prepare again", "Add people…", "Add notes…", "Start thread", "Prepare meetings each morning"]);
    cleanup();
    resetPrep();
    await mount();
    expect(screen.getByText("Tom declined; someone else carries the venue form.").parentElement!.className).toBe("");
  });

  it("stops saying Preparing once the brief has landed, though its thread still runs, and says it again for a Prepare again", async () => {
    threads.status = { "t-brief": "running" };
    host.page = facts({ rev: 1, state: "working", briefSessionId: "t-brief", briefStartedAt: 4 });
    await mount();
    expect(head().getByRole("button", { name: "Preparing" })).toBeTruthy();
    // the brief is written (at 5, after the start at 4): the thread is saying its last words, and the page is done waiting
    host.page = briefed({ briefStartedAt: 4 });
    await push({ push: "work.prep", workspaceId: "ws", eventId: "ev1", rev: 2 });
    expect(head().queryByRole("button", { name: "Preparing" })).toBeNull();
    expect(head().getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More"]);
    // Prepare again starts a run later than the brief that stands
    host.page = briefed({ rev: 3, briefStartedAt: 6 });
    await push({ push: "work.prep", workspaceId: "ws", eventId: "ev1", rev: 3 });
    expect(head().getByRole("button", { name: "Preparing" })).toBeTruthy();
  });

  it("offers Brief me again when its thread stopped without writing, and that press starts a new thread whatever the host's clock says", async () => {
    // the host still counts the thread as working (it cannot read a thread's status); this window holds the thread and knows it stopped
    host.page = facts({ rev: 1, state: "working", briefSessionId: "t-brief", briefUntil: NOW + 600_000 });
    threads.status = { "t-brief": "error" };
    await mount();
    expect(document.querySelector('[data-writing="The brief is being written"]')).toBeNull();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Brief me" })));
    expect(host.asked.find((a) => a.method === "work.prep.brief")!.params).toEqual({ workspaceId: "ws", eventId: "ev1", restart: true });
  });

  it("counts a thread that is starting as at work, and asks for no restart of one it does not hold", async () => {
    host.page = facts({ rev: 1, state: "working", briefSessionId: "t-brief", briefUntil: NOW + 600_000 });
    threads.status = { "t-brief": "starting" };
    await mount();
    expect(head().getByRole("button", { name: "Preparing" })).toBeTruthy();
    cleanup();
    resetPrep();
    threads.status = {};
    host.page = facts({ rev: 1, state: "none", briefSessionId: "t-brief" });
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Brief me" })));
    expect(host.asked.find((a) => a.method === "work.prep.brief")!.params).toEqual({ workspaceId: "ws", eventId: "ev1" });
  });

  it("says why when the host does not start the thread", async () => {
    await mount();
    host.fails = "Work is off on this host";
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Brief me" })));
    await act(async () => {});
    expect(head().getByRole("button", { name: "Brief me" })).toBeTruthy();
  });
});

describe("Prepare ahead", () => {
  it("is offered once under his first brief, and Turn on makes the routine in this window's time zone", async () => {
    host.page = briefed();
    await mount();
    const offer = () => document.querySelector("[data-prep-offer]");
    // the switch by the one name More gives it
    expect(offer()?.textContent).toContain("Prepare meetings each morning");
    await act(async () => fireEvent.click(within(offer() as HTMLElement).getByRole("button", { name: "Turn on" })));
    await vi.waitFor(() => expect(offer()).toBeNull());
    expect(host.asked.find((a) => a.method === "work.prep.ahead")!.params).toEqual({ workspaceId: "ws", on: true, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
    expect(offer()).toBeNull();
    // never again in this workspace, whatever the page says next time
    cleanup();
    resetPrep();
    await mount();
    expect(offer()).toBeNull();
  });

  it("is dismissed for good, and is never drawn for a sector it is withheld from or once it is on", async () => {
    host.page = briefed();
    await mount();
    await act(async () => fireEvent.click(within(document.querySelector("[data-prep-offer]") as HTMLElement).getByRole("button", { name: "Dismiss" })));
    expect(document.querySelector("[data-prep-offer]")).toBeNull();
    expect(host.asked.some((a) => a.method === "work.prep.ahead")).toBe(false);

    for (const page of [briefed({ aheadOffered: false }), briefed({ aheadOn: true })]) {
      cleanup();
      resetPrep();
      localStorage.clear();
      host.page = page;
      await mount();
      expect(document.querySelector("[data-prep-offer]")).toBeNull();
    }
    // Purdue's More has no check row either
    cleanup();
    resetPrep();
    host.page = briefed({ aheadOffered: false });
    await mount();
    expect(await moreRows()).not.toContain("Prepare meetings each morning");
  });

  it("hands the caret to More when an answer takes the offer away", async () => {
    host.page = briefed();
    await mount();
    const dismiss = within(document.querySelector("[data-prep-offer]") as HTMLElement).getByRole("button", { name: "Dismiss" });
    dismiss.focus();
    await act(async () => fireEvent.click(dismiss));
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("More"));
  });

  it("keeps the offer when the host does not take the switch", async () => {
    host.page = briefed();
    await mount();
    host.fails = "Routines are not running on this host.";
    await act(async () => fireEvent.click(within(document.querySelector("[data-prep-offer]") as HTMLElement).getByRole("button", { name: "Turn on" })));
    await act(async () => {});
    host.fails = null;
    expect(document.querySelector("[data-prep-offer]")).not.toBeNull();
    expect((within(document.querySelector("[data-prep-offer]") as HTMLElement).getByRole("button", { name: "Turn on" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("is a check row in More that turns the routine on and off", async () => {
    host.page = briefed({ aheadOn: true });
    await mount();
    await more("Prepare meetings each morning");
    expect(host.asked.find((a) => a.method === "work.prep.ahead")!.params).toMatchObject({ workspaceId: "ws", on: false });
  });
});

const OVER = at(16);
const outcome = (over: Partial<PrepPage> = {}) =>
  facts({
    rev: 5,
    state: "after",
    briefSessionId: "t-brief",
    followSessionId: "t-follow",
    doc: {
      ...emptyPrepDoc(),
      brief: BRIEF,
      notes: { text: "Seat list to Maya Wed.\nDana drives the van.", at: 9 },
      after: {
        summary: [{ text: "The van is settled." }],
        decisions: [{ text: "Dana drives the van" }],
        questions: [{ text: "When the form is signed" }],
        tasks: [
          { id: "s1", title: "Send Maya the seat list", due: at(9, 0, 25), state: "proposed" },
          { id: "s2", title: "Confirm jersey sizes", who: "Tom Beck", state: "proposed" },
          { id: "s3", title: "Old idea", state: "rejected" },
        ],
        at: 10,
      },
    },
    drafts: [{ outboxId: "ob1", subject: "Staff sync follow-up", to: ["Maya Chen", "Tom Beck"] }],
    ...over,
  });

describe("after the meeting", () => {
  beforeEach(() => vi.setSystemTime(OVER));

  it("offers Add notes once it is over, then Follow up once notes stand", async () => {
    await mount();
    expect(head().getByRole("button", { name: "Add notes" })).toBeTruthy();
    // the header holds it, so More does not say it twice
    expect(await moreRows()).toEqual(["Add people…", "Start thread", "Prepare meetings each morning"]);
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    expect((dialog.getByRole("button", { name: "Follow up" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Dana drives the van." } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Follow up" })));
    expect(host.asked.slice(1).map((a) => [a.method, a.params.text])).toEqual([["work.prep.notes", "Dana drives the van."], ["work.prep.followUp", undefined], ["work.prep.page", undefined]]);
  });

  it("offers Make a follow-up survey where the host makes Microsoft forms, and its press starts the thread and opens it", async () => {
    host.msforms = true;
    const opened: string[] = [];
    workOpenPort.set((id) => void opened.push(id));
    await mount();
    expect(await moreRows()).toEqual(["Add people…", "Start thread", "Make a follow-up survey", "Prepare meetings each morning"]);
    await more("Make a follow-up survey");
    expect(host.surveys).toEqual([{ workspaceId: "ws", event: "ev1" }]);
    expect(opened).toEqual(["t-survey"]);
    workOpenPort.set(null);
  });

  it("keeps what he typed when the dialog is closed any other way, and starts nothing", async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Half a thought" } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Cancel" })));
    await vi.waitFor(() => expect(host.asked.some((a) => a.method === "work.prep.notes" && a.params.text === "Half a thought")).toBe(true));
    expect(host.asked.some((a) => a.method === "work.prep.followUp")).toBe(false);
    // the header's verb is Follow up now, and the notes are on the page
    await vi.waitFor(() => expect(head().getByRole("button", { name: "Follow up" })).toBeTruthy());
    expect(within(screen.getByRole("region", { name: "Notes" })).getByText("Half a thought")).toBeTruthy();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Follow up" })));
    expect(host.asked.at(-2)!.method).toBe("work.prep.followUp");
  });

  it("leads with the outcome: the summary, his notes, what was decided, the tasks, the open questions and the mail, then the rest as it was", async () => {
    host.page = outcome();
    await mount();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Notes", "Decided", "To do", "Open questions", "Mail", "Brief", "Last time, Nov 16", "People", "Tasks", "Files and links"]);
    expect(screen.getByText("The van is settled.")).toBeTruthy();
    // a rejected suggestion is gone; who and when are one muted line
    // who a task falls to is its muted line; when it is due trails the row, as under Tasks
    expect(rowsOf("To do")).toEqual(["Send Maya the seat listWed", "Confirm jersey sizesTom Beck"]);
    expect(rowsOf("Mail")).toEqual(["Follow-up to Maya Chen and Tom BeckWaiting in the Outbox"]);
    // an outcome stands: the header holds no verb
    expect(head().getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More"]);
  });

  it("starts suggested tasks unticked, counts the ticks on the one button, and files only what he ticked", async () => {
    host.page = outcome();
    await mount();
    const todo = () => section("To do");
    expect(todo().getAllByRole("checkbox").map((c) => c.getAttribute("aria-checked"))).toEqual(["false", "false"]);
    expect(todo().queryByRole("button", { name: /^Add/ })).toBeNull();
    fireEvent.click(todo().getByRole("checkbox", { name: "Send Maya the seat list" }));
    expect(todo().getByRole("button", { name: "Add 1 task" })).toBeTruthy();
    fireEvent.click(todo().getByRole("button", { name: "Tick all" }));
    expect(todo().getByRole("button", { name: "Add 2 tasks" })).toBeTruthy();
    fireEvent.click(todo().getByRole("button", { name: "Untick all" }));
    expect(todo().queryByRole("button", { name: /^Add/ })).toBeNull();
    // the whole row takes the pointer
    fireEvent.click(todo().getByText("Confirm jersey sizes"));
    await act(async () => fireEvent.click(todo().getByRole("button", { name: "Add 1 task" })));
    expect(host.asked.at(-1)).toEqual({ method: "work.prep.decide", params: { workspaceId: "ws", eventId: "ev1", taskIds: ["s2"], decision: "accept" } });
    // filed: no tick, and the row opens the task's sheet
    const rows = todo().getAllByRole("listitem");
    expect(rows.map((r) => r.getAttribute("data-task-state"))).toEqual(["proposed", "filed"]);
    expect(todo().getAllByRole("checkbox")).toHaveLength(1);
    fireEvent.click(todo().getByRole("button", { name: /Confirm jersey sizes/ }));
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "tasks", task: "task-s2" });
  });

  it("names a filing that failed in one line, leaves Retry as the one way to try it again, and keeps the line until the answer is in", async () => {
    host.page = outcome();
    host.refuses = ["s1"];
    await mount();
    fireEvent.click(section("To do").getByRole("button", { name: "Tick all" }));
    await act(async () => fireEvent.click(section("To do").getByRole("button", { name: "Add 2 tasks" })));
    // a short word that always fits, never the task's name: the row under To do holds the title and why, where it wraps
    expect(screen.getByRole("status").textContent).toContain("A task was not added");
    expect(screen.getByRole("status").textContent).not.toContain("Send Maya the seat list");
    expect(screen.getByRole("status").textContent).not.toContain("LifeOS did not answer");
    expect(section("To do").getAllByRole("listitem")[0]!.textContent).toContain("LifeOS did not answer");
    expect(section("To do").getAllByRole("listitem")[1]!.textContent).not.toContain("LifeOS did not answer");
    expect(section("To do").getAllByRole("listitem").map((r) => r.getAttribute("data-task-state"))).toEqual(["proposed", "filed"]);
    // Retry owns it: its tick is spent, it cannot be ticked again, and no second button says the same thing
    const box = () => section("To do").getByRole("checkbox", { name: "Send Maya the seat list" });
    expect(box().getAttribute("aria-checked")).toBe("false");
    expect(box().getAttribute("aria-disabled") ?? (box() as HTMLButtonElement).disabled).toBeTruthy();
    fireEvent.click(section("To do").getByText("Send Maya the seat list"));
    expect(box().getAttribute("aria-checked")).toBe("false");
    expect(section("To do").queryByRole("button", { name: /^Add/ })).toBeNull();
    expect(section("To do").queryByRole("button", { name: "Tick all" })).toBeNull();
    // a Retry that fails again keeps the line: it never blinks away while the host is asked
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(screen.getByRole("status").textContent).toContain("A task was not added");
    host.refuses = [];
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(host.asked.at(-1)!.params).toMatchObject({ taskIds: ["s1"], decision: "accept" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("holds every tick still while a filing is in flight, a press on a row's words among them", async () => {
    let answer: () => void = () => {};
    host.page = outcome();
    await mount();
    fireEvent.click(section("To do").getByRole("checkbox", { name: "Confirm jersey sizes" }));
    const was = host.page;
    // the host takes its time over this one
    const slow = new Promise<void>((resolve) => (answer = resolve));
    const request = host.slow;
    host.slow = slow;
    await act(async () => fireEvent.click(section("To do").getByRole("button", { name: "Add 1 task" })));
    fireEvent.click(section("To do").getByText("Send Maya the seat list"));
    expect(section("To do").getByRole("checkbox", { name: "Send Maya the seat list" }).getAttribute("aria-checked")).toBe("false");
    await act(async () => answer());
    await act(async () => {});
    host.slow = request;
    expect(was).toBeTruthy();
    expect(section("To do").getAllByRole("listitem").map((r) => r.getAttribute("data-task-state"))).toEqual(["proposed", "filed"]);
  });

  it("puts the caret on the task it filed when the button he pressed goes", async () => {
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => (fn(0), 0));
    host.page = outcome();
    await mount();
    fireEvent.click(section("To do").getByRole("checkbox", { name: "Confirm jersey sizes" }));
    fireEvent.click(section("To do").getByRole("checkbox", { name: "Send Maya the seat list" }));
    const add = section("To do").getByRole("button", { name: "Add 2 tasks" });
    add.focus();
    await act(async () => fireEvent.click(add));
    await act(async () => {});
    expect(document.activeElement?.textContent).toContain("Send Maya the seat list");
    vi.unstubAllGlobals();
  });

  it("runs a Retry pressed while Add is filing once that answer is in: the press is never lost, and the two never overlap", async () => {
    host.page = outcome();
    host.refuses = ["s1"];
    await mount();
    fireEvent.click(section("To do").getByRole("checkbox", { name: "Send Maya the seat list" }));
    await act(async () => fireEvent.click(section("To do").getByRole("button", { name: "Add 1 task" })));
    expect(screen.getByRole("status").textContent).toContain("A task was not added");
    // Add files the other task, and the host takes its time
    let answer: () => void = () => {};
    host.slow = new Promise<void>((resolve) => (answer = resolve));
    host.refuses = [];
    fireEvent.click(section("To do").getByRole("checkbox", { name: "Confirm jersey sizes" }));
    await act(async () => fireEvent.click(section("To do").getByRole("button", { name: "Add 1 task" })));
    const decides = () => host.asked.filter((a) => a.method === "work.prep.decide").map((a) => a.params.taskIds);
    expect(decides()).toEqual([["s1"], ["s2"]]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    // not sent beside the filing in flight
    expect(decides()).toEqual([["s1"], ["s2"]]);
    host.slow = null;
    await act(async () => answer());
    await act(async () => {});
    expect(decides()).toEqual([["s1"], ["s2"], ["s1"]]);
    expect(section("To do").getAllByRole("listitem").map((r) => r.getAttribute("data-task-state"))).toEqual(["filed", "filed"]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("puts the caret on Retry when LifeOS took none of what he added, and on the task once a Retry files it", async () => {
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => (fn(0), 0));
    host.page = outcome();
    host.refuses = ["s1"];
    await mount();
    fireEvent.click(section("To do").getByRole("checkbox", { name: "Send Maya the seat list" }));
    const add = section("To do").getByRole("button", { name: "Add 1 task" });
    add.focus();
    await act(async () => fireEvent.click(add));
    await act(async () => {});
    // Add went with its one tick: the line that names the task holds the way on
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Retry" }));
    host.refuses = [];
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    await act(async () => {});
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.activeElement?.textContent).toContain("Send Maya the seat list");
    vi.unstubAllGlobals();
  });

  it("holds the outcome's place with bones while the follow-up thread works, as a brief's is held", async () => {
    host.page = facts({ rev: 3, state: "after", followSessionId: "t-follow", doc: { ...emptyPrepDoc(), notes: { text: "Dana drives.", at: 1 } } });
    threads.status = { "t-follow": "running" };
    await mount();
    expect(head().getByRole("button", { name: "Following up" })).toBeTruthy();
    expect(document.querySelector('[data-writing="The outcome is being written"]')).toBeTruthy();
    host.page = outcome();
    await push({ push: "work.prep", workspaceId: "ws", eventId: "ev1", rev: 5 });
    expect(document.querySelector('[data-writing="The outcome is being written"]')).toBeNull();
  });

  it("stops saying Following up once the outcome has landed, though the thread is still drafting the mail", async () => {
    threads.status = { "t-follow": "running" };
    host.page = outcome({ followStartedAt: 9, drafts: [] });
    await mount();
    expect(head().queryByRole("button", { name: "Following up" })).toBeNull();
    expect(head().getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More"]);
    expect(await moreRows()).toContain("Open thread");
  });

  it("reads the page again when the Outbox says something is held: the follow-up's mail comes with no write of the page", async () => {
    host.page = outcome({ drafts: [] });
    await mount();
    expect(screen.queryByRole("region", { name: "Mail" })).toBeNull();
    host.page = outcome();
    await push({ push: "work.outbox", waiting: 1, unreviewed: 0 });
    expect(rowsOf("Mail")).toHaveLength(1);
    // a page with no follow-up thread has no mail to look for
    cleanup();
    resetPrep();
    host.page = facts();
    await mount();
    const asked = host.asked.length;
    await push({ push: "work.outbox", waiting: 1, unreviewed: 0 });
    expect(host.asked).toHaveLength(asked);
  });

  it("dismisses the rest from More, and the mail row opens the Outbox on its draft and sends nothing", async () => {
    host.page = outcome();
    await mount();
    await more("Dismiss the rest");
    expect(host.asked.at(-1)!.params).toMatchObject({ taskIds: ["s1", "s2"], decision: "reject" });
    expect(screen.queryByRole("region", { name: "To do" })).toBeNull();
    fireEvent.click(section("Mail").getByRole("button", { name: /Follow-up to Maya Chen and Tom Beck/ }));
    expect(held.opened).toEqual([{ ref: { at: "lifeos", table: "outbox", id: "ob1" }, env: "box" }]);
    // every call the page made is one of prep's own: nothing sends
    expect([...new Set(host.asked.map((a) => a.method))].sort()).toEqual(["work.prep.decide", "work.prep.page"]);
  });

  it("folds his notes by what is drawn, not by a guess: two lines once the outcome stands, six while they lead, Show all only when they run past", async () => {
    // jsdom lays nothing out: a line is 22px, and a clamp holds its count of them.
    const lines = (el: HTMLElement) => (el.textContent ?? "").split("\n").length;
    const clampOf = (el: HTMLElement) => (el.className.includes("line-clamp-2") ? 2 : el.className.includes("line-clamp-6") ? 6 : Infinity);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
      return lines(this) * 22;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return Math.min(lines(this), clampOf(this)) * 22;
    });
    const nine = Array.from({ length: 9 }, (_, i) => `Line ${i + 1}`).join("\n");
    host.page = outcome({ doc: { ...outcome().doc, notes: { text: nine, at: 9 } } });
    await mount();
    expect(section("Notes").getByText(/Line 1/).className).toContain("line-clamp-2");
    fireEvent.click(section("Notes").getByRole("button", { name: "Show all" }));
    expect(section("Notes").getByText(/Line 1/).className).not.toContain("line-clamp");
    expect(section("Notes").getByRole("button", { name: "Show less" })).toBeTruthy();
    // while they lead the page: six lines, and four short ones need no Show all
    cleanup();
    resetPrep();
    host.page = facts({ rev: 2, state: "after", doc: { ...emptyPrepDoc(), notes: { text: "One\nTwo\nThree\nFour", at: 9 } } });
    await mount();
    expect(section("Notes").getByText(/One/).className).toContain("line-clamp-6");
    expect(section("Notes").queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("keeps the Notes dialog open on his words when Cancel's save is refused, and opens it again on them when Escape's is", async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    let dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Half a thought" } });
    host.fails = "Work is off on this host";
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Cancel" })));
    await act(async () => {});
    // still here, with why (the meeting's computer named), and nothing typed lost
    dialog = within(screen.getByRole("dialog", { name: "Notes" }));
    expect(dialog.getByText("Work is off on the box. Turn it on in Settings, Work.")).toBeTruthy();
    expect((dialog.getByLabelText("Notes") as HTMLTextAreaElement).value).toBe("Half a thought");
    // Escape leaves at once; the save it sends is refused too, so the dialog comes back on his words
    await act(async () => fireEvent.keyDown(screen.getByRole("dialog", { name: "Notes" }), { key: "Escape" }));
    await vi.waitFor(() => expect(within(screen.getByRole("dialog", { name: "Notes" })).getByText(/The notes were not kept: Work is off on the box/)).toBeTruthy());
    expect((within(screen.getByRole("dialog", { name: "Notes" })).getByLabelText("Notes") as HTMLTextAreaElement).value).toBe("Half a thought");
    // once the host answers, Cancel keeps them and the dialog goes
    host.fails = null;
    await act(async () => fireEvent.click(within(screen.getByRole("dialog", { name: "Notes" })).getByRole("button", { name: "Cancel" })));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(screen.getByRole("region", { name: "Notes" })).getByText("Half a thought")).toBeTruthy();
  });

  it("opens again after Cancel, and after Follow up from More's Edit notes…", async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    await act(async () => fireEvent.click(within(await screen.findByRole("dialog", { name: "Notes" })).getByRole("button", { name: "Cancel" })));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // nothing typed, nothing kept: the header still says Add notes, and it opens again
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Dana drives the van." } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Follow up" })));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await more("Edit notes…");
    expect((within(await screen.findByRole("dialog", { name: "Notes" })).getByLabelText("Notes") as HTMLTextAreaElement).value).toBe("Dana drives the van.");
  });

  it("asks for a new follow-up from the dialog too, when the window knows the old thread stopped", async () => {
    host.page = facts({ rev: 3, state: "after", followSessionId: "t-follow", doc: { ...emptyPrepDoc(), notes: { text: "Dana drives.", at: 1 } } });
    threads.status = { "t-follow": "error" };
    await mount();
    await more("Edit notes…");
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Dana drives. Tom brings the form." } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Follow up" })));
    expect(host.asked.find((a) => a.method === "work.prep.followUp")!.params).toEqual({ workspaceId: "ws", eventId: "ev1", restart: true });
  });

  /** Council round 8 (walk, after Sol Tasks 1): the session dropped with Add people open, and the page took the dialog with it. */
  it("keeps Add people and what he searched through a session that drops: the session's line in the directory's place", async () => {
    const view = await mount();
    await more("Add people…");
    fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "Dana" } });
    const down = { ...props(), lifeos: { environmentId: "box", sector: "purdue", client: null, state: "unreachable", unanswered: true } } as never;
    await act(async () => view.rerender(tree(down)));
    const dialog = within(screen.getByRole("dialog", { name: "Add people" }));
    expect((dialog.getByLabelText("Search people") as HTMLInputElement).value).toBe("Dana");
    expect(document.querySelector('[data-session-down="unanswered"]')).toBeTruthy();
    expect(dialog.queryByText(/People did not load/)).toBeNull();
  });

  it("opens a refused draft again only on its own meeting's page, and never over another dialog", async () => {
    const { reopenNotes } = await import("./PrepDialogs");
    await mount();
    await act(async () => reopenNotes.current?.("ws", "another-meeting"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await more("Add people…");
    await act(async () => reopenNotes.current?.("ws", "ev1"));
    expect(screen.getByRole("dialog", { name: "Add people" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Notes" })).toBeNull();
  });

  it("keeps his words in the dialog when another window kept other notes since it opened, and puts them in place only on a second save", async () => {
    host.page = facts({ rev: 2, state: "after", doc: { ...emptyPrepDoc(), notes: { text: "Line one.", at: 1 } } });
    await mount();
    await more("Edit notes…");
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    // the other window keeps a line meanwhile
    host.page = { ...(host.page as PrepPage), rev: 3, doc: { ...emptyPrepDoc(), notes: { text: "Line one.\nFrom the other window.", at: 2 } } };
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Line one.\nMine." } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Cancel" })));
    expect(await dialog.findByText(/changed in another window/)).toBeTruthy();
    expect((host.page as PrepPage).doc.notes?.text).toBe("Line one.\nFrom the other window.");
    expect((dialog.getByLabelText("Notes") as HTMLTextAreaElement).value).toBe("Line one.\nMine.");
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Cancel" })));
    await vi.waitFor(() => expect((host.page as PrepPage).doc.notes?.text).toBe("Line one.\nMine."));
  });

  it("holds his words for this meeting when he leaves a dialog whose notes another window changed meanwhile", async () => {
    host.page = facts({ rev: 2, state: "after", doc: { ...emptyPrepDoc(), notes: { text: "Line one.", at: 1 } } });
    await mount();
    await more("Edit notes…");
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    host.page = { ...(host.page as PrepPage), rev: 3, doc: { ...emptyPrepDoc(), notes: { text: "Line one.\nFrom the other window.", at: 2 } } };
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Line one.\nMine." } });
    await act(async () => openWorkView({ workspaceId: "ws", view: "agenda" }));
    await act(async () => {});
    expect((host.page as PrepPage).doc.notes?.text).toBe("Line one.\nFrom the other window.");
    await act(async () => openWorkView({ workspaceId: "ws", view: "prep", event: "ev1" }));
    await act(async () => {});
    const back = within(await screen.findByRole("dialog", { name: "Notes" }));
    expect((back.getByLabelText("Notes") as HTMLTextAreaElement).value).toBe("Line one.\nMine.");
    expect(back.getByText(/changed in another window/)).toBeTruthy();
  });

  it("keeps what he typed when the page goes from under the dialog, and opens it again on his words when the host did not take them", async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Dana drives the van." } });
    // he opens another view with the dialog still open: no close of its own runs
    await act(async () => openWorkView({ workspaceId: "ws", view: "agenda" }));
    await act(async () => {});
    expect(host.asked.at(-1)).toEqual({ method: "work.prep.notes", params: { workspaceId: "ws", eventId: "ev1", text: "Dana drives the van.", base: "" } });
    // typed again, and this time the host refuses: the words wait for him on this meeting's page
    await act(async () => openWorkView({ workspaceId: "ws", view: "prep", event: "ev1" }));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    await more("Edit notes…");
    const again = within(await screen.findByRole("dialog", { name: "Notes" }));
    fireEvent.change(again.getByLabelText("Notes"), { target: { value: "Dana drives the van. Tom brings the forms." } });
    host.fails = "The host did not answer in time";
    await act(async () => openWorkView({ workspaceId: "ws", view: "agenda" }));
    await act(async () => {});
    host.fails = null;
    await act(async () => openWorkView({ workspaceId: "ws", view: "prep", event: "ev1" }));
    await act(async () => {});
    const back = within(await screen.findByRole("dialog", { name: "Notes" }));
    expect((back.getByLabelText("Notes") as HTMLTextAreaElement).value).toBe("Dana drives the van. Tom brings the forms.");
    expect(back.getByText(/The notes were not kept/)).toBeTruthy();
  });

  it("says in its own words when the notes are too long to keep, sends nothing, and stays open on them", async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    const long = "x".repeat(60_001);
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: long } });
    const asked = host.asked.length;
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Follow up" })));
    expect(dialog.getByText("These notes are too long to keep (60,000 characters at most). Shorten them, or clear the field and use the transcript file.")).toBeTruthy();
    // Cancel keeps first, so it says the same and stays; nothing was sent to be refused in the host's words
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Cancel" })));
    expect(screen.getByRole("dialog", { name: "Notes" })).toBeTruthy();
    expect(host.asked).toHaveLength(asked);
    expect((dialog.getByLabelText("Notes") as HTMLTextAreaElement).value).toHaveLength(60_001);
    // shortened, it goes
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Dana drives the van." } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Follow up" })));
    expect(host.asked.map((a) => a.method).slice(asked)).toEqual(expect.arrayContaining(["work.prep.notes", "work.prep.followUp"]));
  });

  it("never carries a dialog to another meeting's page", async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    expect(await screen.findByRole("dialog", { name: "Notes" })).toBeTruthy();
    host.page = facts({ event: { ...facts().event, id: "ev2", title: "Budget review" } });
    await act(async () => openWorkView({ workspaceId: "ws", view: "prep", event: "ev2" }));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Budget review");
  });
});

describe("a recording or a transcript as the notes", () => {
  beforeEach(() => vi.setSystemTime(OVER));
  const openNotes = async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    return within(await screen.findByRole("dialog", { name: "Notes" }));
  };
  const choose = async (dialog: ReturnType<typeof within>, file: File) => {
    await act(async () => fireEvent.change(dialog.getByLabelText("A recording or transcript"), { target: { files: [file] } }));
    await act(async () => {});
  };
  const m4a = () => new File(["x".repeat(64)], "Staff sync.m4a", { type: "audio/mp4" });

  it("starts the follow-up with an empty meeting, sends the file to that thread's host, and has the meetings pillar read it there", async () => {
    const dialog = await openNotes();
    expect(dialog.getByRole("button", { name: "Use a recording or transcript" })).toBeTruthy();
    expect(dialog.getByLabelText("A recording or transcript").getAttribute("accept")).toBe("audio/*,video/*,.vtt,.srt,.txt,.docx");
    await choose(dialog, m4a());
    expect(host.asked.slice(1).map((a) => a.method)).toEqual(["work.prep.followUp", "work.meetings.start", "work.prep.page", "work.prep.page"]);
    expect(host.asked[1]!.params).toEqual({ workspaceId: "ws", eventId: "ev1", recording: { name: "Staff sync.m4a" } });
    // into the workspace's own folder on the thread's host, as a dropped file goes
    expect(uploads.sent).toEqual([{ threadEnv: "box", sessionId: "t-follow", name: "Staff sync.m4a", into: "workspace" }]);
    expect(host.asked[2]!.params).toEqual({ itemId: "it1", source: { at: "file", host: "box", path: "/work/purdue/Staff sync.m4a" } });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps what he typed beside the file", async () => {
    const dialog = await openNotes();
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Dana drives." } });
    await choose(dialog, m4a());
    expect(host.asked.slice(1, 3).map((a) => [a.method, a.params.text])).toEqual([["work.prep.notes", "Dana drives."], ["work.prep.followUp", undefined]]);
  });

  it("says so in the dialog when the host cannot transcribe, and stays open for typed notes", async () => {
    host.meeting = { status: "failed", error: "The transcriber is not installed on box." };
    const dialog = await openNotes();
    await choose(dialog, m4a());
    expect(dialog.getByText("The transcriber is not installed on box.")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Notes" })).toBeTruthy();
    // the file is no notes: the host is told to forget this upload's own meeting, and keeps the words it holds
    expect(host.asked.find((a) => a.method === "work.prep.notes")!.params).toEqual({ workspaceId: "ws", eventId: "ev1", text: "", dropFile: true, itemId: "it1" });
    expect((dialog.getByLabelText("Notes") as HTMLTextAreaElement).disabled).toBe(false);
  });

  it("starts nothing for a file over the host's limit, or while another follow-up is at work", async () => {
    uploads.maxBytes = 10;
    const dialog = await openNotes();
    await choose(dialog, m4a());
    expect(dialog.getByText(/Staff sync\.m4a is 64 B, over this host’s 10 B limit/)).toBeTruthy();
    expect(host.asked.some((a) => a.method === "work.prep.followUp")).toBe(false);
    uploads.maxBytes = 1000;
    host.busyFollow = true;
    await choose(dialog, m4a());
    expect(dialog.getByText("A follow-up is already at work on this meeting. Open its thread from More.")).toBeTruthy();
    expect(uploads.sent).toEqual([]);
  });

  it("says on the page when the host could not read the recording, however long after the dialog closed", async () => {
    host.page = facts({ rev: 3, state: "after", followSessionId: "t-follow", doc: { ...emptyPrepDoc(), notes: { text: "", at: 1, meetingItemId: "it1" } }, notesFile: { kind: "meeting", itemId: "it1", title: "Staff sync.m4a", error: "The transcriber is not installed on box." } });
    await mount();
    expect(rowsOf("Notes")).toEqual(["Staff sync.m4aThe transcriber is not installed on box."]);
  });

  it("words the host's missing-transcriber sentence once, the computer named, with Open Settings where this window may set it up", async () => {
    const sentence = "ffmpeg, sherpa-onnx and parakeet-tdt-v2 are not installed on this host; run scripts/work-tools/install.ts.";
    const notesFile = { kind: "meeting" as const, itemId: "it1", title: "Staff sync.m4a", error: sentence };
    host.page = facts({ rev: 3, state: "after", followSessionId: "t-follow", doc: { ...emptyPrepDoc(), notes: { text: "", at: 1, meetingItemId: "it1" } }, notesFile });
    await mount();
    expect(rowsOf("Notes")).toEqual(["Staff sync.m4aThe transcriber is not set up on the box."]);
    cleanup();
    // The body draws the press it is handed under that row, and only for a reason that has one.
    const setUp = vi.fn();
    const page = host.page as PrepPage;
    const { unmount } = render(<PrepPageBody page={page} faces={new Map()} now={NOW} host="the box" onSetUp={setUp} onRetry={() => {}} onAddPeople={() => {}} />);
    fireEvent.click(section("Notes").getByRole("button", { name: "Open Settings" }));
    expect(setUp).toHaveBeenCalledOnce();
    unmount();
    render(<PrepPageBody page={page} faces={new Map()} now={NOW} host="the box" onRetry={() => {}} onAddPeople={() => {}} />);
    expect(section("Notes").queryByRole("button", { name: "Open Settings" })).toBeNull();
  });

  it("reads the page again when the meetings pillar says its recording was read or could not be, and for no other meeting", async () => {
    const reading = { kind: "meeting" as const, itemId: "it1", title: "Staff sync.m4a" };
    host.page = facts({ rev: 3, state: "after", followSessionId: "t-follow", doc: { ...emptyPrepDoc(), notes: { text: "", at: 1, meetingItemId: "it1" } }, notesFile: reading });
    await mount();
    expect(rowsOf("Notes")).toEqual(["Staff sync.m4a"]);
    expect(head().getByRole("button", { name: "Follow up" })).toBeTruthy();
    const asked = host.asked.length;
    await push({ push: "work.meetings", itemId: "other", sessionId: "t-x", rev: 2, status: "failed" });
    await push({ push: "work.meetings", itemId: "it1", sessionId: "t-follow", rev: 2, status: "transcribing" });
    expect(host.asked).toHaveLength(asked);
    // the transcription failed with no write of the page: the same rev, a new Notes row
    host.page = { ...(host.page as PrepPage), notesFile: { ...reading, error: "The transcriber is not installed on box." } };
    await push({ push: "work.meetings", itemId: "it1", sessionId: "t-follow", rev: 3, status: "failed" });
    expect(host.asked).toHaveLength(asked + 1);
    expect(rowsOf("Notes")).toEqual(["Staff sync.m4aThe transcriber is not installed on box."]);
    // a recording that could not be read is no notes to follow up from: the header asks for notes
    expect(head().queryByRole("button", { name: "Follow up" })).toBeNull();
    expect(head().getByRole("button", { name: "Add notes" })).toBeTruthy();
  });

  it("lets why a recording could not be read wrap on its row, and names a kept notes document as the notes with Follow up", async () => {
    const why = "It stopped when Work was turned off on box. The recording is fine: pick it again to read it.";
    host.page = facts({ rev: 3, state: "after", followSessionId: "t-follow", doc: { ...emptyPrepDoc(), notes: { text: "", at: 1, meetingItemId: "it1" } }, notesFile: { kind: "meeting", itemId: "it1", title: "Staff sync.m4a", error: why } });
    await mount();
    const line = section("Notes").getByText(why);
    expect(line.className).toContain("text-pretty");
    expect(line.className).not.toContain("truncate");
    // a file's own name still gives way
    expect(section("Notes").getByText("Staff sync.m4a").className).toContain("truncate");
    // with his notes document kept beside it, the document is the notes: the row names it, says what became of the recording, and the header follows up from it
    cleanup();
    resetPrep();
    const source = { at: "file" as const, host: "box", path: "/work/purdue/Staff sync notes.docx" };
    host.page = facts({ rev: 3, state: "after", followSessionId: "t-follow", doc: { ...emptyPrepDoc(), notes: { text: "", at: 1, meetingItemId: "it1", file: source } }, notesFile: { kind: "document", title: "Staff sync notes.docx", source, error: `Staff sync.m4a could not be read: ${why}` } });
    await mount();
    expect(rowsOf("Notes")).toEqual([`Staff sync notes.docxStaff sync.m4a could not be read: ${why}`]);
    expect(head().getByRole("button", { name: "Follow up" })).toBeTruthy();
  });

  it("names the recording on the page, and its row opens the thread it shows beside", async () => {
    const opened: string[] = [];
    workOpenPort.set((id) => void opened.push(id));
    host.page = facts({ rev: 3, state: "after", followSessionId: "t-follow", doc: { ...emptyPrepDoc(), notes: { text: "", at: 1, meetingItemId: "it1" } }, notesFile: { kind: "meeting", itemId: "it1", title: "Staff sync.vtt" } });
    await mount();
    // the file by its name alone: the heading says what it is
    expect(rowsOf("Notes")).toEqual(["Staff sync.vtt"]);
    fireEvent.click(section("Notes").getByRole("button", { name: /Staff sync\.vtt/ }));
    expect(opened).toEqual(["t-follow"]);
    workOpenPort.set(null);
  });
});

describe("notes written in a document", () => {
  beforeEach(() => vi.setSystemTime(OVER));

  it("opens nothing when he went to another meeting of the same job while the host made the document", async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    let answer: () => void = () => {};
    host.slow = new Promise<void>((resolve) => (answer = resolve));
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Write in a document" })));
    // another meeting's page, in the same job and the same view: no new choice of view, but not this meeting
    await act(async () => openWorkView({ workspaceId: "ws", view: "prep", event: "ev2" }));
    host.slow = null;
    await act(async () => answer());
    await act(async () => {});
    expect(host.asked.some((a) => a.method === "work.prep.notesDoc")).toBe(true);
    expect(outside.opened).toEqual([]);
  });

  it("lets Follow up start from the document alone, with nothing typed in the field", async () => {
    const source = { at: "file" as const, host: "box", path: "/work/purdue/Staff sync notes.docx" };
    host.page = facts({ rev: 2, state: "after", doc: { ...emptyPrepDoc(), notes: { text: "", at: 1, file: source } }, notesFile: { kind: "document", title: "Staff sync notes.docx", source } });
    await mount();
    await more("Edit notes…");
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    const go = dialog.getByRole("button", { name: "Follow up" }) as HTMLButtonElement;
    expect(go.disabled).toBe(false);
    await act(async () => fireEvent.click(go));
    await vi.waitFor(() => expect(host.asked.some((a) => a.method === "work.prep.followUp")).toBe(true));
  });

  it("makes the notes document on the host, opens it in a Files tab of the meeting's own workspace, and the header's verb becomes Follow up", async () => {
    // pressed two days after the meeting: the document is dated by the meeting's day
    vi.setSystemTime(at(16, 0, 25));
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Write in a document" })));
    await vi.waitFor(() => expect(outside.opened).toHaveLength(1));
    // dated by the meeting's own day, not the day he pressed it
    expect(host.asked.find((a) => a.method === "work.prep.notesDoc")!.params).toEqual({ workspaceId: "ws", eventId: "ev1", today: "2026-11-23" });
    // in place, in this meeting's workspace on its host: never the job that happens to be in front
    const source = { at: "file", host: "box", path: "/work/purdue/Staff sync notes.docx" };
    expect(outside.opened).toEqual([{ workspace: { id: "ws", environmentId: "box" }, what: { ref: source, name: "Staff sync notes.docx" } }]);
    // no follow-up started: the document is his to write in first
    expect(host.asked.some((a) => a.method === "work.prep.followUp")).toBe(false);
    await act(async () => openWorkView({ workspaceId: "ws", view: "prep", event: "ev1" }));
    await vi.waitFor(() => expect(head().getByRole("button", { name: "Follow up" })).toBeTruthy());
    expect(rowsOf("Notes")).toEqual(["Staff sync notes.docx"]);
    // the row opens the document again until a follow-up thread holds it
    fireEvent.click(section("Notes").getByRole("button", { name: /Staff sync notes/ }));
    await vi.waitFor(() => expect(outside.opened).toHaveLength(2));
  });

  it("spins beside Write in a document while the document is made, and never on Follow up", async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Dana drives the van." } });
    let answer: () => void = () => {};
    host.slow = new Promise<void>((resolve) => (answer = resolve));
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Write in a document" })));
    // beside the verb, not inside it: the resting verb keeps no room for a spinner
    const spinner = dialog.getByRole("status", { name: "Making the notes document" });
    const verb = dialog.getByRole("button", { name: "Write in a document" });
    expect(verb.nextElementSibling).toBe(spinner);
    expect(verb.querySelector("[data-slot=busy-label]")).toBeNull();
    expect((verb as HTMLButtonElement).disabled).toBe(true);
    expect(dialog.getByRole("button", { name: "Follow up" }).querySelector("[data-slot=busy-label]")?.getAttribute("data-busy") ?? null).toBeNull();
    expect((dialog.getByRole("button", { name: "Follow up" }) as HTMLButtonElement).disabled).toBe(true);
    host.slow = null;
    await act(async () => answer());
    await act(async () => {});
  });

  it("says why in the dialog when the host has no template for it", async () => {
    await mount();
    await act(async () => fireEvent.click(head().getByRole("button", { name: "Add notes" })));
    const dialog = within(await screen.findByRole("dialog", { name: "Notes" }));
    host.fails = "“Meeting notes” is not on this host any more";
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Write in a document" })));
    expect(await dialog.findByText("“Meeting notes” is not on this host any more")).toBeTruthy();
    expect(outside.opened).toEqual([]);
  });
});
