// @vitest-environment jsdom
import { registry as linkRegistry } from "../../lib/connection/registry";
import { IDLE_STATUS, type EnvironmentStatus } from "../../lib/connection/types";
import { CLASSIC_WORDS, setLayoutWords } from "../../lib/layoutWords";
/**
 * A Work workspace's Tasks over the shared task client (work-kit/views),
 * answered from memory: the lead and the groups, Start thread with the task
 * as a chip, and Done through the client.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workTestClock } from "../testClock";
import { fakeTasksClient, type Task } from "work-kit/views";
import { keepPlace } from "../shell/place";
import { returnOf } from "../../lib/workReturn";

vi.mock("../../lib/tcserver/store", async (original) => ({
  ...(await original<object>()),
  // The window knows one thread, running: the one a link names for "Send Dana the budget".
  // th2 is at rest, holding a mail for his press; th3 at rest, its send failed.
  useSessionMeta: (id: string | null | undefined) =>
    id === "th1" ? { id: "th1", status: "running" } : id === "th2" ? { id: "th2", status: "idle", workOutcome: { tone: "held", words: "1 mail to send" } } : id === "th3" ? { id: "th3", status: "idle", workOutcome: { tone: "failed", words: "Outlook refused it" } } : null,
}));

// Open a code thread…: the rail lists two code workspaces on a host with Work on, one linked to Purdue.
const code = vi.hoisted(() => ({
  workspaces: [
    { id: "w-site", name: "site", path: "/r/site", git: true, createdAt: 1, environmentId: "env_mac", sector: "purdue" },
    { id: "w-app", name: "app", path: "/r/app", git: true, createdAt: 1, environmentId: "env_mac" },
  ],
  projects: [{ id: "p-api", workspaceId: "w-app", name: "api", mode: "local", branch: "main", cwd: "/r/app", archived: false, createdAt: 1, environmentId: "env_mac" }],
  /** `tasks:get`'s answer; undefined while it loads. */
  detail: { task: { description: "Ask for the east hall" } } as { task: { description: string } } | undefined,
  /** `tasks:get` failed: Convex's useQuery throws it. */
  fail: false,
}));
vi.mock("../../stores/project", async (original) => ({
  ...(await original<object>()),
  useRailRecents: () => [
    { path: "/r/site", openedAt: 2 },
    { path: "/r/app", openedAt: 1 },
  ],
}));
vi.mock("../../lib/tcserver/workspaces", async (original) => ({
  ...(await original<object>()),
  useWorkspaceCatalog: () => ({ loaded: true, workspaces: code.workspaces, projects: code.projects }),
}));
vi.mock("../../lib/workSwitch", async (original) => ({
  ...(await original<object>()),
  useWorkHosts: () => new Set(["env_mac"]),
}));
// The task's notes, as `tasks:get` reads them.
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: () => {
    if (code.fail) throw new Error("LifeOS refused the read");
    return code.detail;
  },
}));

// Start thread on a task of a LifeOS project opens (or makes) its mirror on the host: here, at once.
const mirrors = vi.hoisted(() => ({ open: vi.fn(async (_w: unknown, id: string) => ({ id: `mirror-${id}` })) }));
vi.mock("../shell/actions", async (original) => ({ ...(await original<object>()), openLifeosProject: mirrors.open }));

const { Tasks, dueMidLine, SAMPLE_TASKS } = await import("./TasksView");
const { SAMPLE_TASK_TITLE } = await import("./TaskSheet");
const { formatDue } = await import("work-kit/views/lib/format");
const { newestOpenThread } = await import("./links");
const { workOpenPort } = await import("../../lib/workSwitch");

beforeEach(() => void vi.useFakeTimers({ now, toFake: ["Date"] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
// jsdom draws no layout: the picker's keyboard list scrolls its pick into view.
Element.prototype.scrollIntoView ??= () => {};

const now = workTestClock();
const local = new Date(now);
const due = (days: number, hour: number, minute: number) => new Date(local.getFullYear(), local.getMonth(), local.getDate() + days, hour, minute).getTime();
const rows: Task[] = [
  { _id: "t1", title: "Book the ballroom", sector: "purdue", status: "todo", projectId: "p1", dueAt: due(0, 23, 59) },
  { _id: "t2", title: "Send Dana the budget", sector: "purdue", status: "todo", dueAt: due(3, 12, 0) },
  { _id: "t3", title: "Approve the scrim schedule", sector: "purdue", status: "waiting", waitingOn: "Sam Ortiz" },
];

describe("the Tasks view", () => {
  it("leads with the first of Today, then the groups by name", () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Book the ballroom");
    expect(screen.getByText("Spring LAN")).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["This week", "Waiting"]);
    // Under the Waiting heading the line is who alone: the heading says the rest.
    const waiting = screen.getByRole("region", { name: "Waiting" });
    expect(within(waiting).getByText("Sam Ortiz")).toBeTruthy();
    expect(within(waiting).queryByText("Waiting on Sam Ortiz")).toBeNull();
  });

  it("moves between the rows with ↑ and ↓ from anywhere in a row, across the groups, and leaves the keys alone elsewhere", () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} />);
    const open = (title: string) => screen.getByRole("button", { name: `Open ${title}` });
    open("Send Dana the budget").focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    // This week's row to Waiting's: one list under the lead.
    expect(document.activeElement).toBe(open("Approve the scrim schedule"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(open("Approve the scrim schedule"));
    // From the row's tick, too: the keys land on the open control of the row before.
    screen.getByRole("checkbox", { name: "Mark Approve the scrim schedule done" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(open("Send Dana the budget"));
    // The lead is no row: its presses keep the arrows to themselves.
    const start = within(document.querySelector<HTMLElement>("[data-lead-presses]")!).getByRole("button", { name: "Start thread" });
    start.focus();
    expect(fireEvent.keyDown(start, { key: "ArrowDown" })).toBe(true);
    expect(document.activeElement).toBe(start);
  });

  it("holds the primary press's place with the press itself in bones while the link read is out, on the lead and in the sheet", async () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} useThread={() => undefined} />);
    const presses = document.querySelector<HTMLElement>("[data-lead-presses]")!;
    const bone = presses.querySelector<HTMLElement>("[data-press-bone]")!;
    // The real small button, drawn at rest inside its region's bones, so Done and Snooze keep their place.
    expect(bone.closest("[skullet-loading]")).not.toBeNull();
    expect(bone.closest("[data-region]")!.hasAttribute("data-bones")).toBe(true);
    expect(bone.className).toContain("h-7");
    expect(bone.textContent).toBe("Start thread");
    expect(within(presses).queryByRole("button", { name: "Start thread" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Send Dana the budget" }));
    const sheet = await screen.findByRole("dialog");
    expect(sheet.querySelector("[data-press-bone]")).toBeTruthy();
    expect(within(sheet).queryByRole("button", { name: "Start thread" })).toBeNull();
  });

  it("says a late lead's due day in lower case after Due, as the rows' own label says it alone", () => {
    const late: Task = { _id: "t0", title: "Confirm the bus", sector: "purdue", status: "todo", dueAt: due(-1, 9, 0) };
    render(<Tasks client={fakeTasksClient([late, ...rows])} startThread={() => {}} />);
    expect(screen.getByText("Due yesterday")).toBeTruthy();
    expect(dueMidLine(due(1, 9, 0), now)).toBe("tomorrow");
    expect(dueMidLine(due(0, 15, 0), now, true)).toBe(formatDue(due(0, 15, 0), now));
    // A day alone today is "today", never LifeOS's 9:00.
    expect(dueMidLine(due(0, 9, 0), now)).toBe("today");
    expect(dueMidLine(due(1, 15, 30), now, true)).toMatch(/^tomorrow, 3:30\sPM$/);
  });

  it("keeps the lead's presses on the rows' column when narrow: Open gives way first, the task's menu holds it", () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} />);
    const presses = document.querySelector<HTMLElement>("[data-lead-presses]")!;
    expect(presses.className).toContain("@container/leadpresses");
    const open = [...presses.querySelectorAll("button")].find((b) => b.textContent === "Open")!;
    expect(open.className).toContain("@max-[22rem]/leadpresses:hidden");
    // Start thread, Done and Snooze never give way.
    for (const name of ["Start thread", "Done", "Snooze"]) expect([...presses.querySelectorAll("button")].find((b) => b.textContent === name)!.className).not.toContain("hidden");
  });

  it("draws a one-line row at 32px, so it sits centred among the two-line rows", () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} />);
    const row = screen.getByRole("button", { name: "Open Send Dana the budget" }).closest<HTMLElement>("[role=listitem]")!;
    expect(row.className).toContain("min-h-8");
    expect(row.className).not.toContain("min-h-11");
  });

  // Council round 1 (R1-B13): the tick's press ends where the title starts, so a press on the title opens the row.
  it("reaches the tick's press 8px a side, never into the title 8px on", () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} />);
    const tick = screen.getByRole("checkbox", { name: "Mark Send Dana the budget done" });
    expect(tick.className).toContain("after:-inset-x-2");
    expect(tick.className).not.toContain("after:-inset-x-3");
  });

  it("opens the sheet of a task a person's page asks for", async () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} openTask={{ id: "t3" }} />);
    const dialog = await screen.findByRole("dialog");
    // The sheet reads the task from LifeOS (`tasks:get`): here its notes stand in.
    expect(within(dialog).getByText("Ask for the east hall")).toBeTruthy();
  });

  it("starts a thread with the task as its chip, and nothing else", () => {
    const startThread = vi.fn();
    render(<Tasks client={fakeTasksClient(rows)} startThread={startThread} />);
    fireEvent.click(within(document.querySelector<HTMLElement>("[data-lead-presses]")!).getByRole("button", { name: "Start thread" }));
    expect(startThread).toHaveBeenCalledWith({ kind: "task", label: "Book the ballroom", ref: { at: "lifeos", table: "tasks", id: "t1" } });
  });

  it("files a task of a LifeOS project under the project's mirror, from the lead and from its sheet", async () => {
    const startThread = vi.fn();
    const place = { id: "ws-purdue", environmentId: "box", path: "/w/Purdue" };
    render(<Tasks client={fakeTasksClient(rows)} startThread={startThread} place={place} />);
    fireEvent.click(within(document.querySelector<HTMLElement>("[data-lead-presses]")!).getByRole("button", { name: "Start thread" }));
    await act(async () => {});
    const chip = { kind: "task", label: "Book the ballroom", ref: { at: "lifeos", table: "tasks", id: "t1" } };
    expect(mirrors.open).toHaveBeenCalledWith(place, "p1", "Spring LAN");
    expect(startThread).toHaveBeenCalledWith(chip, { cwd: "/w/Purdue", projectId: "mirror-p1" });
    // A task with no project starts loose, as before.
    fireEvent.click(screen.getByRole("button", { name: "Open Send Dana the budget" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Start thread" }));
    await act(async () => {});
    expect(startThread).toHaveBeenLastCalledWith({ kind: "task", label: "Send Dana the budget", ref: { at: "lifeos", table: "tasks", id: "t2" } });
  });

  it("holds Done in a retained task list and cancels a tick if the link drops during its hold", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now });
    let status: EnvironmentStatus = { ...IDLE_STATUS, transport: "open" };
    const statusOf = vi.spyOn(linkRegistry, "statusOf").mockImplementation((id) => id === "box" ? status : IDLE_STATUS);
    const client = fakeTasksClient(rows);
    const tree = () => <Tasks client={client} place={{ environmentId: "box", id: "w", path: "/w" }} startThread={() => {}} />;
    try {
      const view = render(tree());
      const done = () => screen.getByRole<HTMLButtonElement>("button", { name: "Done" });
      const tick = () => screen.getByRole("checkbox", { name: "Mark Send Dana the budget done" });
      fireEvent.click(tick());
      status = { ...status, transport: "reconnecting" };
      view.rerender(tree());
      // Council round 3, sitting B: a held Done stays a Tab stop (aria-disabled) whose tooltip says why, here and in
      // the sheet; the row's tick says it on hover (`HeldTip`).
      expect(done().getAttribute("aria-disabled")).toBe("true");
      done().focus();
      expect(document.activeElement).toBe(done());
      expect(tick().closest("[data-held]")).toBeTruthy();
      expect(tick().matches('[disabled], [aria-disabled="true"]')).toBe(true);
      await act(async () => void vi.advanceTimersByTime(400));
      expect(client.acts).toEqual([]);
      status = { ...status, transport: "open" };
      view.rerender(tree());
      expect(done().getAttribute("aria-disabled")).not.toBe("true");
      expect(tick().closest("[data-held]")).toBeNull();
      expect(tick().matches('[disabled], [aria-disabled="true"]')).toBe(false);
    } finally {
      statusOf.mockRestore();
      vi.useRealTimers();
    }
  });

  // Council round 2, sitting B (Sol, Tasks 3): a title or project line the column cuts had no way to be read whole.
  it("says a cut title and its line whole in the row's tip, only while one is cut", async () => {
    vi.useRealTimers();
    const { tooltipChunk, warmTooltips } = await import("../../components/ui/tooltip");
    await act(async () => {
      await tooltipChunk.load();
      warmTooltips();
    });
    const wide = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.textContent === "Send Dana the budget" && this.classList.contains("truncate") ? 300 : 100;
    });
    const box = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    try {
      render(<Tasks client={fakeTasksClient(rows)} place={{ environmentId: "box", id: "w", path: "/w" }} startThread={() => {}} />);
      const open = screen.getByRole("button", { name: "Open Send Dana the budget" });
      expect(open.getAttribute("data-slot")).toBe("tooltip-trigger");
      expect(screen.getByRole("button", { name: "Open Approve the scrim schedule" }).hasAttribute("data-base-ui-tooltip-trigger")).toBe(false);
    } finally {
      wide.mockRestore();
      box.mockRestore();
    }
  });

  // Council round 4, sitting B (Sol, Tasks 1): Snooze writes to LifeOS itself, so it stood live while this computer was
  // offline and hid the task before LifeOS could answer.
  it("holds Snooze while this computer is offline, a Tab stop, and gives it back once online", async () => {
    vi.useRealTimers();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      render(<Tasks client={fakeTasksClient(rows)} place={{ environmentId: "box", id: "w", path: "/w" }} startThread={() => {}} />);
      const snooze = () => screen.getByRole("button", { name: "Snooze" });
      expect(snooze().getAttribute("aria-disabled")).toBe("true");
      snooze().focus();
      expect(document.activeElement).toBe(snooze());
      online.mockReturnValue(true);
      act(() => void window.dispatchEvent(new Event("online")));
      expect(snooze().getAttribute("aria-disabled")).not.toBe("true");
    } finally {
      online.mockRestore();
    }
  });

  it("marks a row done after its tick holds, through the client", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now });
    const client = fakeTasksClient(rows);
    render(<Tasks client={client} startThread={() => {}} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Mark Send Dana the budget done" }));
    expect(client.acts).toEqual([]);
    await act(async () => void vi.advanceTimersByTime(400));
    expect(client.acts).toEqual(["complete t2"]);
    vi.useRealTimers();
  });

  it("opens a row through one button over the whole row, so keyboard focus rings the row", () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} />);
    const open = screen.getByRole("button", { name: "Open Send Dana the budget" });
    expect(open.hasAttribute("data-row-open")).toBe(true);
    expect(open.closest("[role=listitem]")?.contains(screen.getByRole("checkbox", { name: "Mark Send Dana the budget done" }))).toBe(true);
    expect(open.contains(screen.getByText("Send Dana the budget"))).toBe(false);
  });

  it("a task a thread works on shows the thread's mark and Open thread in Start's place", () => {
    const opened: string[] = [];
    workOpenPort.set((id) => void opened.push(id));
    const startThread = vi.fn();
    render(<Tasks client={fakeTasksClient(rows)} startThread={startThread} useThread={(id) => (id === "t2" ? "th1" : id === "t3" ? "gone" : null)} />);
    const row = screen.getByRole("button", { name: "Open Send Dana the budget" }).closest("[role=listitem]") as HTMLElement;
    expect(row.querySelector("[data-task-thread=working]")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Open thread" }));
    expect(opened).toEqual(["th1"]);
    expect(startThread).not.toHaveBeenCalled();
    // The lead (Book the ballroom) leads its Open thread with the thread's mark too.
    expect(document.querySelector("[data-lead-thread]")).toBeNull();
    workOpenPort.set(null);
  });

  it("a link to a thread the window holds no meta for yet offers Open thread, never Start, and Open asks the hosts for it first", async () => {
    const opened: string[] = [];
    workOpenPort.set((id) => void opened.push(id));
    const { sessionStore } = await import("../../lib/tcserver/store");
    const ensure = vi.spyOn(sessionStore, "ensureMeta").mockResolvedValue({ id: "gone" } as never);
    const startThread = vi.fn();
    render(<Tasks client={fakeTasksClient(rows)} startThread={startThread} useThread={(id) => (id === "t3" ? "gone" : null)} />);
    const waiting = screen.getByRole("button", { name: "Open Approve the scrim schedule" }).closest("[role=listitem]") as HTMLElement;
    expect(within(waiting).queryByRole("button", { name: "Start thread" })).toBeNull();
    // No mark while its state is unknown.
    expect(waiting.querySelector("[data-task-thread]")).toBeNull();
    fireEvent.click(within(waiting).getByRole("button", { name: "Open thread" }));
    await act(async () => {});
    expect(ensure).toHaveBeenCalledWith("gone");
    expect(opened).toEqual(["gone"]);
    // Its sheet says the same.
    fireEvent.click(screen.getByRole("button", { name: "Open Approve the scrim schedule" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).queryByRole("button", { name: "Start thread" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Open thread" })).toBeTruthy();
    expect(startThread).not.toHaveBeenCalled();
    ensure.mockRestore();
    workOpenPort.set(null);
  });

  it("a link whose thread every host answered without (deleted) is no link: the row and its sheet offer Start again", async () => {
    const { sessionStore } = await import("../../lib/tcserver/store");
    const ensure = vi.spyOn(sessionStore, "ensureMeta").mockResolvedValue(null);
    const listed = vi.spyOn(sessionStore, "everyHostListed").mockReturnValue(true);
    const startThread = vi.fn();
    render(<Tasks client={fakeTasksClient(rows)} startThread={startThread} useThread={(id) => (id === "t3" ? "deleted" : null)} />);
    const row = screen.getByRole("button", { name: "Open Approve the scrim schedule" }).closest("[role=listitem]") as HTMLElement;
    await act(async () => {});
    expect(within(row).queryByRole("button", { name: "Open thread" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Start thread" }));
    expect(startThread).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Open Approve the scrim schedule" }));
    const sheet = await screen.findByRole("dialog");
    await act(async () => {});
    expect(within(sheet).getByRole("button", { name: "Start thread" })).toBeTruthy();
    ensure.mockRestore();
    listed.mockRestore();
  });

  it("marks a task by what its thread left him first, as the project's plan does: the Outbox glyph for held, red for failed", () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} useThread={(id) => (id === "t1" ? "th3" : id === "t2" ? "th2" : null)} />);
    const row = screen.getByRole("button", { name: "Open Send Dana the budget" }).closest("[role=listitem]") as HTMLElement;
    expect(row.querySelector("[data-task-thread=held] [data-outcome=held]")).toBeTruthy();
    expect(document.querySelector("[data-lead-thread=failed]")).toBeTruthy();
  });

  it("offers neither Start nor Open thread while a task's link read has not answered", () => {
    const startThread = vi.fn();
    render(<Tasks client={fakeTasksClient(rows)} startThread={startThread} useThread={() => undefined} />);
    const row = screen.getByRole("button", { name: "Open Send Dana the budget" }).closest("[role=listitem]") as HTMLElement;
    expect(within(row).queryByRole("button", { name: "Start thread" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Open thread" })).toBeNull();
    // The lead keeps the press's place, out of reach, so Done does not move when the answer comes.
    expect(screen.queryByRole("button", { name: "Start thread" })).toBeNull();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    expect(startThread).not.toHaveBeenCalled();
  });
  it("the task's sheet, too, offers neither Start nor Open thread while the link read has not answered", async () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} useThread={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Send Dana the budget" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).queryByRole("button", { name: "Start thread" })).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "Open thread" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("leads the lead task's Open thread with its thread's mark", () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} useThread={(id) => (id === "t1" ? "th1" : null)} />);
    const mark = document.querySelector("[data-lead-thread=working]") as HTMLElement;
    expect(mark).toBeTruthy();
    expect(mark.nextElementSibling?.textContent).toBe("Open thread");
  });

  it("names the newest open link's thread, and none once its links are done", () => {
    expect(newestOpenThread([{ threadId: "a", state: "open", at: 1 }, { threadId: "b", state: "open", at: 2 }, { threadId: "c", state: "done", at: 3 }])).toBe("b");
    expect(newestOpenThread([{ threadId: "c", state: "done", at: 3 }])).toBeNull();
    expect(newestOpenThread(undefined)).toBeNull();
  });

  it("names no kind of thread where a layout brings its own words: the menu, the sheet's foot and the dialog say a thread in a repo", async () => {
    const drop = setLayoutWords({ ...CLASSIC_WORDS, repoThreadItem: "Start a thread in a project…", repoThread: "Start a thread in a project" });
    try {
      render(<Tasks client={fakeTasksClient(rows)} sector="purdue" startThread={vi.fn()} />);
      fireEvent.contextMenu(screen.getByRole("button", { name: "Open Send Dana the budget" }));
      expect(screen.queryByRole("menuitem", { name: "Open a code thread…" })).toBeNull();
      fireEvent.click(await screen.findByRole("menuitem", { name: "Start a thread in a project…" }));
      const dialog = await screen.findByRole("dialog", { name: "Start a thread in a project" });
      expect(dialog.textContent).not.toMatch(/code thread/i);
    } finally {
      drop();
    }
  });

  it("opens a code thread from a row's menu in the workspace picked, the notes as text where it cannot read LifeOS", async () => {
    const startThread = vi.fn();
    render(<Tasks client={fakeTasksClient(rows)} sector="purdue" startThread={startThread} />);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Open Send Dana the budget" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open a code thread…" }));
    const dialog = await screen.findByRole("dialog");
    // The rail's code rows, in its order; the first is the pick, and it has no projects to offer.
    const options = within(dialog).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["site", "app"]);
    expect(options[0]!.getAttribute("aria-selected")).toBe("true");
    expect(within(dialog).queryByText("Project")).toBeNull();
    // The search narrows the list; app is not linked to Purdue, so it is handed the notes.
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Workspace" }), { target: { value: "ap" } });
    expect(within(dialog).getAllByRole("option").map((o) => o.textContent)).toEqual(["app"]);
    expect(within(dialog).getByText("Project")).toBeTruthy();
    fireEvent.submit(dialog.querySelector("form")!);
    expect(startThread).toHaveBeenCalledWith(
      { kind: "task", label: "Send Dana the budget", ref: { at: "lifeos", table: "tasks", id: "t2" }, quote: "Ask for the east hall" },
      { cwd: "/r/app", projectId: null },
    );
  });

  it("waits for the task's notes when Start comes first, then starts with them", async () => {
    const startThread = vi.fn();
    const notes = code.detail;
    code.detail = undefined;
    try {
      const view = render(<Tasks client={fakeTasksClient(rows)} sector="purdue" startThread={startThread} />);
      fireEvent.contextMenu(screen.getByRole("button", { name: "Open Send Dana the budget" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Open a code thread…" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("option", { name: "app" }));
      fireEvent.submit(dialog.querySelector("form")!);
      expect(startThread).not.toHaveBeenCalled();
      code.detail = notes;
      view.rerender(<Tasks client={fakeTasksClient(rows)} sector="purdue" startThread={startThread} />);
      await act(async () => {});
      expect(startThread.mock.calls[0]![0].quote).toBe("Ask for the east hall");
    } finally {
      code.detail = notes;
    }
  });

  it("spins Start alone while it waits for the notes, Cancel live, and after five seconds starts with the title alone", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now, shouldAdvanceTime: true });
    const startThread = vi.fn();
    const notes = code.detail;
    code.detail = undefined;
    try {
      render(<Tasks client={fakeTasksClient(rows)} sector="purdue" startThread={startThread} />);
      fireEvent.contextMenu(screen.getByRole("button", { name: "Open Send Dana the budget" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Open a code thread…" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("option", { name: "app" }));
      fireEvent.submit(dialog.querySelector("form")!);
      const start = within(dialog).getByRole("button", { name: "Start" });
      expect(start.hasAttribute("disabled")).toBe(true);
      expect(start.querySelector("[data-busy]")).not.toBeNull();
      expect(within(dialog).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(false);
      expect(startThread).not.toHaveBeenCalled();
      await act(async () => void vi.advanceTimersByTime(5_000));
      expect(startThread).toHaveBeenCalledOnce();
      expect(startThread.mock.calls[0]![0]).toEqual({ kind: "task", label: "Send Dana the budget", ref: { at: "lifeos", table: "tasks", id: "t2" } });
    } finally {
      code.detail = notes;
      vi.useRealTimers();
    }
  });

  it("starts with the title alone when the notes' read failed", async () => {
    const startThread = vi.fn();
    code.fail = true;
    try {
      render(<Tasks client={fakeTasksClient(rows)} sector="purdue" startThread={startThread} />);
      fireEvent.contextMenu(screen.getByRole("button", { name: "Open Send Dana the budget" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Open a code thread…" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("option", { name: "app" }));
      fireEvent.submit(dialog.querySelector("form")!);
      expect(startThread).toHaveBeenCalledWith({ kind: "task", label: "Send Dana the budget", ref: { at: "lifeos", table: "tasks", id: "t2" } }, { cwd: "/r/app", projectId: null });
    } finally {
      code.fail = false;
    }
  });

  it("gives a code workspace linked to the task's sector the task alone, from the lead's menu too", async () => {
    const startThread = vi.fn();
    render(<Tasks client={fakeTasksClient(rows)} sector="purdue" startThread={startThread} />);
    fireEvent.contextMenu(screen.getByRole("heading", { level: 1 }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open a code thread…" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("option", { name: "site" }));
    fireEvent.submit(dialog.querySelector("form")!);
    expect(startThread).toHaveBeenCalledWith({ kind: "task", label: "Book the ballroom", ref: { at: "lifeos", table: "tasks", id: "t1" } }, { cwd: "/r/site", projectId: null });
  });

  it("starts each group's heading on its rows' title edge, past the tick", () => {
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} />);
    for (const h of screen.getAllByRole("heading", { level: 2 })) expect(h.className).toContain("ps-9");
  });

  it("loads in the list's own shape: the lead's presses, a heading on the title edge, then rows", () => {
    const { container } = render(<Tasks client={{ ...fakeTasksClient(rows), useOpenTasks: () => undefined }} startThread={() => {}} />);
    const bones = container.querySelector("[data-tasks-bones]")!;
    expect(bones.closest("[skullet-loading]")).not.toBeNull();
    expect(container.querySelector("[data-region][data-bones]")).not.toBeNull();
    expect(bones.querySelector("[data-bones-presses]")).not.toBeNull();
    expect(bones.querySelector("[data-bones-heading]")!.className).toContain("ps-9");
    expect(bones.querySelectorAll(`[class~="min-h-8"]`)).toHaveLength(SAMPLE_TASKS.rows.length);
    // Nothing of the drawing is a control or a row to the keyboard or a screen reader.
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("brings the rows in over the bones once the open tasks are read", async () => {
    let open: Task[] | undefined;
    const client = () => ({ ...fakeTasksClient(rows), useOpenTasks: () => open });
    const view = render(<Tasks client={client()} startThread={() => {}} />);
    expect(view.container.querySelector("[skullet-loading]")).not.toBeNull();
    open = rows;
    view.rerender(<Tasks client={client()} startThread={() => {}} />);
    // The content is in the commit its read is; the leaving bones go a tick later.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Book the ballroom");
    await waitFor(() => expect(view.container.querySelector("[skullet-loading]")).toBeNull());
    expect(view.container.querySelector("[data-region][data-bones]")).toBeNull();
  });

  it("draws the sheet of a task asked for by id from the sample until LifeOS reads it, the dialog named by its title alone", async () => {
    const notes = code.detail;
    code.detail = undefined;
    try {
      const view = render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} openTask={{ id: "done-1" }} />);
      const sheet = await screen.findByRole("dialog");
      expect(sheet.querySelector("[skullet-loading]")?.textContent).toContain(SAMPLE_TASK_TITLE);
      expect(within(sheet).queryByRole("heading")).toBeNull();
      code.detail = { task: { _id: "done-1", title: "Print the brackets", sector: "purdue", status: "done", description: "Forty copies" } } as never;
      view.rerender(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} openTask={{ id: "done-1" }} />);
      expect(within(sheet).getByRole("heading", { name: "Print the brackets" })).toBeTruthy();
      await waitFor(() => expect(sheet.querySelector("[skullet-loading]")).toBeNull());
    } finally {
      code.detail = notes;
    }
  });

  it("says no due word under Today that the heading says: a day alone keeps none, a time keeps its time", () => {
    const today: Task[] = [
      ...rows,
      { _id: "t4", title: "Walk the venue", sector: "purdue", status: "todo", dueAt: due(0, 9, 0) },
      { _id: "t5", title: "Call the caterer", sector: "purdue", status: "todo", dueAt: due(0, 15, 30), dueTimed: true },
    ];
    render(<Tasks client={fakeTasksClient(today)} startThread={() => {}} />);
    const group = screen.getByRole("region", { name: "Today" });
    // The heading alone says the day.
    expect(within(group).getAllByText("Today").map((t) => t.tagName)).toEqual(["H2"]);
    expect(within(group).getByText(/^3:30\sPM$/)).toBeTruthy();
  });

  it("moves a task's sheet past midnight on the window's minute clock: Today becomes the day gone", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now });
    const { TaskSheet } = await import("./TaskSheet");
    const task: Task = { _id: "t6", title: "Print the brackets", sector: "purdue", status: "todo", dueAt: due(0, 9, 0) };
    render(<TaskSheet open={{ id: task._id, row: task }} projectOf={() => undefined} onClose={() => {}} onStart={() => {}} onDone={() => {}} onCode={() => {}} />);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Today")).toBeTruthy();
    act(() => void vi.advanceTimersByTime(24 * 60 * 60_000));
    expect(within(dialog).queryByText("Today")).toBeNull();
    expect(within(dialog).getByText(formatDue(due(0, 9, 0), Date.now()))).toBeTruthy();
  });

  it("says when nothing is open", () => {
    render(<Tasks client={fakeTasksClient([])} startThread={() => {}} />);
    expect(screen.getByText("Nothing open")).toBeTruthy();
  });
});

describe("Tasks coming back", () => {
  afterEach(() => localStorage.clear());

  it("opens the sheet of the task he left open, and keeps the one he opens", async () => {
    keepPlace("ws", "tasks", { task: "t3" });
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} workspaceId="ws" />);
    expect(within(await screen.findByRole("dialog")).getByText("Ask for the east hall")).toBeTruthy();
    cleanup();
    localStorage.clear();
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} openTask={{ id: "t1" }} workspaceId="ws2" />);
    await screen.findByRole("dialog");
    // Asked for by id (Work search, a person's page), so it comes back read by id: never closed for leaving the list.
    expect(returnOf("ws2").places?.tasks).toEqual({ task: "t1", byId: true });
  });

  // Council round 1 (R1-B12): a done task's sheet he opened from Work search is open again after a relaunch.
  it("opens again a sheet asked for by id, though the open list does not hold its task", async () => {
    keepPlace("ws", "tasks", { task: "done-1", byId: true });
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} workspaceId="ws" />);
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(returnOf("ws").places?.tasks).toEqual({ task: "done-1", byId: true });
  });

  it("a task done since opens nothing, quietly", async () => {
    keepPlace("ws", "tasks", { task: "gone" });
    render(<Tasks client={fakeTasksClient(rows)} startThread={() => {}} workspaceId="ws" />);
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(returnOf("ws").places?.tasks).toEqual({});
  });
});
