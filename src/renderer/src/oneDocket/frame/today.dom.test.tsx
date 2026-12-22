// @vitest-environment jsdom
/**
 * Today in One Docket: the frame, the real page and Work's host, over a box
 * and a LifeOS that answer from memory. Every button and row action of the
 * page is pressed, and each must show for it: a view, a page, a dialog, a
 * thread or a write.
 */
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDLE_STATUS, registry } from "../../lib/connection";
import { HELLO } from "../../lib/connection/testing";
import { OPEN_SETTINGS_EVENT } from "../../lib/monaco/debugTab";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { workAddPort } from "../../lib/workAddPort";
import { openWorkView, setWorkOn, workOpenPort, workStartPort, workSwitch, workViewNow } from "../../lib/workSwitch";
import { project, projectStore } from "../../stores/project";
import { shell, shellStore, useShell } from "../../stores/shell";
import { resetDigestStore, seedDigestHost } from "../../work/digest/store";
import { resetOutboxStore } from "../../work/outbox/store";
import { clashAsk } from "../../work/clashes/open";
import { WorkPlacePage } from "../../work/places/WorkPlacePage";
import { resetLifeos, setLifeosSession, setLifeosStatus } from "../../work/shell/lifeos";
import { WorkRailHost } from "../../work/shell/WorkRailHost";
import { FakeConvex, fakeSession } from "../../work/today/fakeLifeos";
import { openAddWorkspace, openToday } from "../../work/today/open";
import { loadSources, resetToday } from "../../work/today/store";
import Frame from "./Frame";

const files = vi.hoisted(() => ({ opened: [] as unknown[][] }));
vi.mock("../../work/files/openFrom", () => ({
  openInFiles: async (...asked: unknown[]) => void files.opened.push(asked),
}));

const job = { id: "job", path: "/job", name: "Operations", kind: "work", sector: "purdue", git: false, createdAt: 1 };
const repo = { id: "repo", path: "/repo", name: "Repository", git: true, createdAt: 2 };
const online = { ...IDLE_STATUS, transport: "open", fresh: true, lastHello: { ...HELLO, environmentId: "box", caps: ["admin"], build: { headless: true } } } as unknown as typeof IDLE_STATUS;
const rail = { onOpenProject: vi.fn(), onSelectProject: vi.fn(), onOpenChats: vi.fn() };
const props = {
  actions: { onSelectProject: vi.fn(), thread: vi.fn(), activateTab: vi.fn(), chats: vi.fn(), workChats: vi.fn(), back: vi.fn(), newThread: vi.fn() },
  backRef: { current: null }, activityOpen: false, setActivityOpen: vi.fn(), park: vi.fn(), rail: rail as never,
};
const asked: { method: string; params: Record<string, unknown> }[] = [];
const askedOf = (method: string) => asked.filter(call => call.method === method);
const opened = vi.fn();
const started = vi.fn(() => "draft");
let answers: Record<string, unknown>;
let convex: FakeConvex;

const noon = new Date(2026, 10, 23, 12).getTime();
const HOUR = 3_600_000;
const mail = {
  ref: { at: "lifeos", table: "outbox", id: "m1" }, kind: "mail.send", workspaceId: job.id, sessionId: "s1", sector: job.sector,
  summary: "Send to Dana Reyes: Budget", verb: "Send", account: "dana@example.edu", state: "held", createdAt: noon - HOUR, updatedAt: noon,
  payload: { id: "m1", status: "draft", message: { kind: "mail", accountId: "a", to: [{ name: "Dana Reyes", address: "dana@example.edu" }], cc: [], bcc: [], subject: "Budget", html: "<p>Hello</p>", text: "Hello" } },
  decidedBy: null, decidedAt: null, n: null, why: "lifeos", grantId: null, error: null, result: null, routineRunId: null,
};
const request = {
  id: "r1", n: 1, sessionId: "s1", workspaceId: job.id, sector: job.sector, quote: "", head: "Send 1 item", state: "open",
  createdAt: noon - 2 * HOUR, expiresAt: noon + 9 * HOUR, answeredBy: null, answeredAt: null, rows: [],
};
const side = (id: string, title: string) => ({ eventId: id, sector: job.sector, title, startsAt: noon + 2 * HOUR, endsAt: noon + 3 * HOUR, can: [] });

function Page() {
  const place = useShell(s => s.workPlace);
  return <div className="app-shell">{place && <WorkPlacePage place={place} onClose={() => shell.openWorkPlace(null)} onToggleSidebar={shell.toggleProjectRail} />}</div>;
}

function open(workspaces: object[] = [job, repo]) {
  workspaceStore.hydrate([{ environmentId: "box", workspaces: workspaces as never, projects: [] }]);
  setWorkOn("box", true);
  project.setProjectCwd(repo.path);
  sessionStore.hydrate([{ environmentId: "box", sessions: [{
    id: "s1", workspaceId: job.id, provider: "codex", title: "Budget thread", scope: "work", cwd: job.path, status: "idle",
    threadType: "chat", updatedAt: 1, createdAt: 1, parentId: null, projectId: null, archived: false,
  } as never] }]);
  openToday();
  return render(<div className="one-window"><Frame {...props} /><Page /><WorkRailHost onOpenWorkspace={vi.fn()} /></div>);
}

beforeEach(async () => {
  // As the page's chunk does when it lands.
  await loadSources();
  vi.useFakeTimers({ now: noon, toFake: ["Date"] });
  answers = {
    "work.outbox.list": { items: [mail], waiting: 1 }, "work.outbox.get": mail, "work.outbox.grants": { grants: [] }, "work.outbox.offers": { offers: [] },
    "work.outbox.requests": { requests: [request] },
    "work.lifeos.status": { lifeos: { state: "connected" }, keys: [] },
    "work.messages.unanswered": { rows: [{ chatId: "c1", chat: "Marcus Bell", who: "Marcus Bell", text: "Thoughts?", at: noon - HOUR, source: "slack" }] },
    "work.money.owed": { rows: [{ workspaceId: job.id, sector: job.sector, row: 4, who: "Northfield", what: "Hosting", amount: 9000, since: "2026-11-01", way: "toHim", reimburse: false }], toConfirm: 0 },
    "work.review.ready": { from: noon - 7 * 24 * HOUR, madeAt: noon - HOUR },
    "work.prep.upcoming": { meetings: [] },
    "work.msforms.list": { forms: [{ formId: "f1", title: "Sign-up", tenant: "t", unseen: 2, lastAnswerAt: noon }] },
    "work.mail.nudge": { sessionId: "nudge" }, "work.tasks.done": {},
  };
  const subscribe = () => () => {};
  const box = {
    environmentId: "box", connected: true, onOpen: subscribe, onPush: subscribe, onClose: subscribe,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      asked.push({ method, params });
      if (method in answers) return answers[method];
      throw new Error("unknown " + method);
    },
  };
  const environment = { id: "box", name: "The box", routes: [], credentialRef: null, platform: "linux" };
  const environments = [environment], statuses = new Map([["box", online]]);
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "linkOf").mockReturnValue(box as never);
  vi.spyOn(registry, "link").mockReturnValue(box as never);
  vi.spyOn(registry, "statuses").mockReturnValue(statuses);
  vi.spyOn(registry, "statusOf").mockReturnValue(online);
  vi.spyOn(registry, "environment").mockReturnValue(environment as never);
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue(environments as never);
  vi.spyOn(registry, "environments").mockReturnValue(environments as never);
  convex = new FakeConvex()
    .answer("events:range", [{ _id: "e1", title: "Staff sync", sector: job.sector, startsAt: noon + 2 * HOUR, endsAt: noon + 3 * HOUR, allDay: false }])
    .answer("people:directory", []).answer("sectors:list", [])
    .answer("tasks:list", [{ _id: "t1", title: "Order jerseys", sector: job.sector, status: "todo", dueAt: noon, dueTimed: true, projectId: "p1" }])
    .answer("projects:list", [{ _id: "p1", name: "Spring" }])
    .answer("mailWaits:list", { page: [{ _id: "w1", subject: "Sponsor deck", sector: job.sector, waiting: { since: noon - 90 * HOUR, dueAt: noon, asked: true, to: [{ name: "Priya Nair", address: "priya@example.edu" }] } }], isDone: true })
    .answer("clashes:range", { clashes: [{ id: "e1-e2", kind: "overlap", a: side("e1", "Staff sync"), b: side("e2", "Review") }], leaves: [] })
    .answer("meet:attention", [
      { key: "asked", kind: "booking.asked", sector: job.sector, title: "Intro call", at: noon, by: noon + 26 * HOUR, ref: { table: "meetBookings", id: "b1" } },
      { key: "pending", kind: "calendar.pending", sector: job.sector, title: "Kickoff", at: noon, ref: { table: "meetBookings", id: "b2" } },
    ]);
  fakeSession("box", convex);
  seedDigestHost("box", { rows: [{ id: "d1", host: "box", kind: "routines.done", group: "results", workspaceId: job.id, sector: job.sector, title: "Morning summary", at: noon - HOUR, how: "digest", day: "2026-11-23", toldAt: null, open: { view: "routines", workspaceId: job.id } }] as never });
  workOpenPort.set(opened);
  workStartPort.set(started as never);
});

afterEach(() => {
  cleanup();
  shell.closeOverlays();
  openWorkView(null);
  clashAsk.set(null);
  resetToday();
  resetDigestStore();
  resetOutboxStore();
  resetLifeos();
  workOpenPort.set(null);
  workStartPort.set(null);
  workSwitch.reset();
  workspaceStore.reset();
  sessionStore.reset();
  asked.length = files.opened.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});

it("opens New workspace from Today's Add workspace, and moves no column", async () => {
  if (shellStore.getState().projectRailOpen) shell.toggleProjectRail();
  open([repo]);
  fireEvent.click(await screen.findByRole("button", { name: "Add workspace" }, { timeout: 5000 }));
  expect(await screen.findByRole("dialog", { name: "New workspace" })).toBeTruthy();
  expect(shellStore.getState().projectRailOpen).toBe(false);
  // Closed, it opens again.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Add workspace" }));
  expect(await screen.findByRole("dialog", { name: "New workspace" })).toBeTruthy();
});

it("gives the press back to the rail when the frame goes", () => {
  const view = open([repo]);
  expect(workAddPort.get()).toBeTruthy();
  view.unmount();
  expect(workAddPort.get()).toBeNull();
  // With a rail on screen, the press is the rail's own.
  const pressed = vi.fn();
  render(<nav><button aria-label="Add Work workspace" onClick={pressed} /></nav>);
  openAddWorkspace();
  expect(pressed).toHaveBeenCalledOnce();
});

const row = async (title: string) => {
  const at = await screen.findByText(title, { selector: "[data-row-title]" }, { timeout: 5000 });
  return at.closest<HTMLElement>("[data-today-row]")!;
};
const inJob = (view: object) => {
  expect(shellStore.getState().workPlace).toBeNull();
  expect(projectStore.getState().projectCwd).toBe(job.path);
  expect(workViewNow()).toMatchObject({ workspaceId: job.id, ...view });
};
const wrote = (name: string) => expect(convex.writes.map(write => write.name)).toContain(name);

/** Each row's own press, then what shows. */
const ROWS: [string, () => void | Promise<unknown>][] = [
  ["Send 1 item", () => expect(shellStore.getState().outboxViewOpen).toBe(true)],
  ["Send to Dana Reyes", () => screen.findByRole("dialog", { name: mail.summary })],
  ["Staff sync", () => inJob({ view: "agenda", event: "e1" })],
  ["Order jerseys", () => inJob({ view: "tasks", task: "t1" })],
  ["Priya Nair", () => inJob({ view: "mail", mail: "w1" })],
  ["Marcus Bell", () => inJob({ view: "messages", chat: "c1" })],
  ["Intro call", () => inJob({ view: "scheduling" })],
  ["Northfield", () => inJob({ view: "money" })],
  ["Sign-up", () => {
    inJob({ view: "files" });
    expect(files.opened).toEqual([[{ id: job.id, environmentId: "box" }, { ref: expect.objectContaining({ at: "msform", formId: "f1" }), name: "Sign-up" }]]);
  }],
  ["Last week's review is ready", () => expect(shellStore.getState().workPlace).toBe("review")],
  ["Morning summary", () => inJob({ view: "routines" })],
];

it.each(ROWS)("opens the row %s", async (title, shows) => {
  open();
  const at = await row(title);
  fireEvent.click(at.querySelector("[data-row-open]")!);
  await waitFor(shows);
});

/** Each verb of a row, then what shows. */
const VERBS: [string, string, () => void | Promise<unknown>][] = [
  ["Staff sync", "Resolve", () => expect(clashAsk.get()).toMatchObject({ id: "e1-e2", environmentId: "box" })],
  ["Staff sync", "Prepare", () => expect(started).toHaveBeenCalledWith(null, job.path, expect.anything())],
  ["Order jerseys", "Tomorrow", () => wrote("tasks:snooze")],
  ["Order jerseys", "Open project", () => inJob({ view: "projects", project: "p1" })],
  ["Priya Nair", "Nudge", () => {
    expect(askedOf("work.mail.nudge")).toHaveLength(1);
    expect(opened).toHaveBeenCalledWith("nudge");
    expect(shellStore.getState().workPlace).toBeNull();
  }],
  ["Priya Nair", "Dismiss", () => wrote("mailWaits:dismiss")],
  ["Marcus Bell", "Mark read", () => wrote("chats:markRead")],
  ["Intro call", "Approve", () => expect(convex.writes).toHaveLength(1)],
  ["Intro call", "Decline", () => expect(convex.writes).toHaveLength(1)],
  ["Kickoff", "Retry", () => expect(convex.writes).toHaveLength(1)],
];

it.each(VERBS)("acts on the row %s: %s", async (title, verb, shows) => {
  open();
  fireEvent.click(await within(await row(title)).findByRole("button", { name: verb }));
  await waitFor(shows);
});

it("completes a task from its tick", async () => {
  open();
  fireEvent.click(within(await row("Order jerseys")).getByRole("checkbox"));
  await waitFor(() => expect(askedOf("work.tasks.done")).toEqual([{ method: "work.tasks.done", params: { workspaceId: job.id, taskId: "t1" } }]));
});

it("covers every action the page draws", async () => {
  open();
  await Promise.all(ROWS.map(([title]) => row(title)));
  const page = document.querySelector<HTMLElement>("[data-today]")!;
  await waitFor(() => {
    const verbs = [...page.querySelectorAll("[data-today-row] button:not([data-row-open]):not([role=checkbox])")].map(button => button.textContent);
    expect([...new Set(verbs)].sort()).toEqual([...new Set(VERBS.map(([, verb]) => verb))].sort());
  });
});

it("unfolds a section, and asks a host again on Retry", async () => {
  convex.answer("tasks:list", Array.from({ length: 9 }, (_, i) => ({ _id: "t" + i, title: "Task " + i, sector: job.sector, status: "todo", dueAt: noon + i, dueTimed: true })));
  delete answers["work.money.owed"];
  open();
  await row("Task 0");
  expect(screen.queryByText("Task 8")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "2 more" }));
  await row("Task 8");
  const before = askedOf("work.money.owed").length;
  fireEvent.click(await within(screen.getByRole("region", { name: "Owed" })).findByRole("button", { name: "Retry" }));
  await waitFor(() => expect(askedOf("work.money.owed").length).toBeGreaterThan(before));
});

it("opens New workspace on Project where the key may make none, and says so", async () => {
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", { ...online, lastHello: { ...online.lastHello!, key: { id: "k" }, caps: ["read"] } }]]) as never);
  open([repo]);
  fireEvent.click(await screen.findByRole("button", { name: "Add workspace" }, { timeout: 5000 }));
  const dialog = await screen.findByRole("dialog", { name: "New workspace" });
  await waitFor(() => expect(dialog.textContent).toContain("permission to create a project"));
});

it.each([["signed-out", "Sign in"], ["pairing", "Show the code"], ["off", "Open Settings"], ["unreachable", "Retry"]] as const)("offers the press for a LifeOS that is %s", async (state, name) => {
  setLifeosStatus("box", { lifeos: { state }, keys: [] } as never);
  setLifeosSession({ environmentId: "box", sector: null, client: null, state });
  const settings = vi.fn();
  window.addEventListener(OPEN_SETTINGS_EVENT, settings);
  open();
  const press = await waitFor(() => within(document.querySelector<HTMLElement>("[data-today-lifeos]")!).getByRole("button", { name }), { timeout: 5000 });
  const before = askedOf("work.lifeos.status").length;
  fireEvent.click(press);
  // AppShell hears the event in either layout (shell/AppShell.tsx `onSettings`).
  if (state === "off") expect(settings).toHaveBeenCalledOnce();
  else if (state === "unreachable") await waitFor(() => expect(askedOf("work.lifeos.status").length).toBeGreaterThan(before));
  else expect(await screen.findByRole("dialog", {}, { timeout: 5000 })).toBeTruthy();
  window.removeEventListener(OPEN_SETTINGS_EVENT, settings);
});

it("opens a held item's thread from its sheet", async () => {
  open();
  fireEvent.click((await row("Send to Dana Reyes")).querySelector("[data-row-open]")!);
  const sheet = await screen.findByRole("dialog", { name: mail.summary });
  fireEvent.click(await within(sheet).findByRole("button", { name: "Budget thread" }));
  expect(opened).toHaveBeenCalledWith("s1");
  expect(shellStore.getState().workPlace).toBeNull();
});

it("draws no Sidebar in a page's header, where no column stands, and keeps Back", async () => {
  const css = readFileSync(__dirname + "/frame.css", "utf8");
  const rule = /\/\* No side column[^]*?\*\/\s*([^{]+)\{\s*display: none;/.exec(css)![1]!.trim();
  open();
  const head = await screen.findByRole("region", { name: "Today" });
  expect([...document.querySelectorAll(rule)].map(button => button.getAttribute("aria-label"))).toEqual(["Sidebar"]);
  fireEvent.click(within(head).getByRole("button", { name: "Back" }));
  expect(shellStore.getState().workPlace).toBeNull();
});
