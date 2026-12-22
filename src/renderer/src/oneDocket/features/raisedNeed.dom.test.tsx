// @vitest-environment jsdom
// Every place One Docket shows an item a master raised (`needs_you`), its rows made by the window's own model from
// the master's brief: the X sends `batch.clearNeed` to the master's computer, the item goes at the press, and a
// refusal brings it back with the host's words.
import "../../lib/tcserver/workspaces";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HeldMaster } from "@shared/mastersRules";
import { useSyncExternalStore, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registry } from "../../lib/connection";
import { masterFeed } from "../../lib/masters";
import { sessionStore } from "../../lib/tcserver/store";
import type { SessionMeta } from "../../lib/tcserver/types";
import { needLinePort } from "../../lib/threads/needLinePort";
import { workspaceIdentity } from "../identity";
import type { FramePorts, Route } from "../ports";
import { projectActivity, threadKey, type ActivityRow } from "./activity/activity";
import { bindNeedLine, CLEAR_FAILED, CLEAR_NO_REACH, CLEAR_NOTHING, clearNeeds, clearRow } from "./clearNeed";
import { dataset, type Item } from "./overview/model";
import overview from "./overview/entry";
import { Peek } from "./overview/Peek";
import { Tile } from "./overview/Tile";
import { raised } from "./raised";
import sidebar from "./sidebar/entry";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("../../components/ui/toaster", async (original) => ({
  ...(await original<typeof import("../../components/ui/toaster")>()),
  loadToast: async () => toast,
}));
// Both computers answer: what a computer out of reach says is clearNeed.dom.test.tsx's.
vi.mock("../../chrome/hostOffline", async (original) => ({
  ...(await original<typeof import("../../chrome/hostOffline")>()),
  hostsHeld: () => null,
}));

const BOX = "env_box";
const MAC = "env_mac";
const host = (id: string, name: string) => ({ host: id, environmentId: id, name, state: "online", asOf: Date.now() }) as const;
const hosts = [host(BOX, "Box"), host(MAC, "Mac")];
const repo = { id: "w", name: "Site", path: "/site", environmentId: BOX, createdAt: 1, git: true };
const identity = workspaceIdentity({ primary: MAC, box: BOX, ownOrder: [], workOn: new Set([BOX]), reachable: new Set([BOX, MAC]), workspaces: [repo], links: [] });
const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, title: id, environmentId: BOX, workspaceId: "w", status: "idle", provider: "claude", model: "claude-fable-5-2", threadType: "implementation", createdAt: 1, updatedAt: 2, readAt: 3, ...extra }) as SessionMeta;

/** The master of his case: on the box, in a repo of a job, seen from a window on his MacBook. */
const LEAD = meta("lead", { title: "Lead", isMaster: true, linkFrom: { host: MAC, workspaceId: "job", by: "thread", projectSector: "lab" } });
let turn = 0;
let item = { id: "", title: "Add the add-on to this workspace", detail: "In Settings", at: 0 };
let brief: Partial<HeldMaster>;
let metas: SessionMeta[];
const request = vi.fn();

/** The rows as `createActivityStore` makes them, drawn again when he puts an item away. */
let made: { gone: unknown; brief: unknown; snap: { version: 1; revision: number; hosts: typeof hosts; rows: readonly ActivityRow[] } } | null = null;
function snapshot() {
  if (made && made.gone === raised.gone() && made.brief === brief) return made.snap;
  const briefs = new Map([[threadKey({ host: BOX, sessionId: "lead" }), brief as HeldMaster]]);
  const rows = projectActivity({ metas, projects: [], hosts, briefs, summaries: new Map(), digests: new Map(), gone: raised.gone() }, Date.now());
  made = { gone: raised.gone(), brief, snap: { version: 1, revision: (made?.snap.revision ?? 0) + 1, hosts, rows } };
  return made.snap;
}
let fed: { brief: unknown; state: unknown } | null = null;
const feed = () => (fed?.brief === brief ? fed : (fed = { brief, state: { masters: [{ hostId: BOX, brief }] } })).state;
const activity = { getSnapshot: snapshot, subscribe: raised.subscribe };
const openThread = vi.fn();
const ports = (route: Route) =>
  ({ identity, activity, getRoute: () => route, openThread, navigate: openThread, interest: () => () => {}, results: { getSnapshot: () => undefined }, previewed: null, preview: () => {} }) as unknown as FramePorts;

const root = (): Item => dataset(snapshot() as never, identity, undefined, {}, 0).items[0]!;
/** The scene drawn again at every press, as the frame does. */
function Live({ draw }: { draw: () => ReactElement }) {
  useSyncExternalStore(raised.subscribe, raised.gone);
  return draw();
}
const Sidebar = sidebar.slots.sidebar;
const Overview = overview.slots.overview;
const NOW = Date.now();
const still = { now: NOW, visible: true, open: vi.fn(), inspect: vi.fn() };
const PLACES: [string, () => void][] = [
  ["the side column", () => void render(<Live draw={() => <Sidebar ports={ports({ version: 2, kind: "workspace", workspaceKey: "code:env_box:w" })} />} />)],
  [
    "a master at work on Overview",
    () => {
      metas = [LEAD, meta("build", { title: "Build", masterId: "lead", status: "running", busySince: NOW - 60_000 })];
      render(<Live draw={() => <Overview ports={ports({ version: 2, kind: "overview" })} />} />);
    },
  ],
  [
    "Overview's Needs you",
    () => {
      render(<Live draw={() => <Overview ports={ports({ version: 2, kind: "overview" })} />} />);
      fireEvent.click(screen.getByRole("tab", { name: /^Needs you/ }));
    },
  ],
  ["a panel or a brief", () => void render(<Live draw={() => <Tile item={root()} {...still} />} />)],
  [
    "a peek",
    () =>
      void render(<Live draw={() => <Peek item={root()} ports={ports({ version: 2, kind: "overview" })} pointer={false} open={vi.fn()} close={vi.fn()} focusRow={vi.fn()} gone={vi.fn()} />} />),
  ],
];

beforeEach(() => {
  turn += 1;
  item = { ...item, id: `n${turn}`, at: NOW - turn * 1000 };
  brief = { id: "lead", status: "idle", threads: [], needs: [item] };
  metas = [LEAD];
  made = null;
  toast.mockReset();
  toast.error.mockReset();
  openThread.mockReset();
  request.mockReset().mockResolvedValue({ needs: [] });
  vi.spyOn(masterFeed, "getSnapshot").mockImplementation(feed as never);
  vi.spyOn(sessionStore, "environmentOf").mockImplementation((id) => metas.find((m) => m.id === id)?.environmentId);
  vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => metas.find((m) => m.id === id));
  vi.spyOn(sessionStore, "hostIdOf").mockImplementation((id) => id as string);
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "environment").mockImplementation((id) => ({ id, name: id === BOX ? "Box" : "Mac" }) as ReturnType<typeof registry.environment>);
  vi.spyOn(registry, "link").mockImplementation((id) => ({ request: (...args: unknown[]) => request(id, ...args) }) as never);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const clear = () => screen.queryByRole("button", { name: "Clear Needs you for Lead" });
const sent = () => request.mock.calls.filter(([, method]) => String(method).endsWith("clearNeed"));

it.each(PLACES)("on %s the X clears the master's item on the master's computer, and it goes at the press", async (_place, show) => {
  // The host answers late: the row does not wait for it.
  let answer = () => {};
  request.mockImplementation((_id, method: string) => (method === "batch.clearNeed" ? new Promise<void>((resolve) => (answer = () => resolve())) : Promise.resolve({ rows: [] })));
  show();
  expect(clear()!.hasAttribute("aria-disabled")).toBe(false);
  fireEvent.click(clear()!);
  expect(sent()).toEqual([[BOX, "batch.clearNeed", { masterId: "lead", id: item.id }, { retry: false }]]);
  await waitFor(() => expect(clear()).toBeNull());
  expect(screen.queryByText(item.title)).toBeNull();
  expect(toast).not.toHaveBeenCalled();
  answer();
  // The host dropped it, so there is nothing to bring back: no Undo.
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Needs you cleared", {}));
  expect(clear()).toBeNull();
  expect(openThread).not.toHaveBeenCalled();
});

it.each(PLACES)("on %s a refusal brings the item back and says the host's words", async (_place, show) => {
  request.mockImplementation((_id, method: string) => (method === "batch.clearNeed" ? Promise.reject(new Error("forbidden: batch.clearNeed needs operate")) : Promise.resolve({ rows: [] })));
  show();
  fireEvent.click(clear()!);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not clear Needs you", { description: "Forbidden: batch.clearNeed needs operate" }));
  await waitFor(() => expect(clear()).not.toBeNull());
  expect(toast).not.toHaveBeenCalled();
});

it.each(PLACES)("on %s an X that would clear nothing is off with words, and a press on it says them", async (_place, show) => {
  // A failed step marks the master and is no need Clear puts away.
  brief = { ...brief, needs: [], failedStep: { name: "Gate", at: NOW } } as typeof brief;
  show();
  expect(clear()!.getAttribute("aria-disabled")).toBe("true");
  expect(clear()!.getAttribute("aria-description")).toBe(CLEAR_FAILED);
  fireEvent.click(clear()!);
  await waitFor(() => expect(toast).toHaveBeenCalledWith(CLEAR_FAILED, { id: "clear-need-off" }));
  expect(sent()).toEqual([]);
  expect(openThread).not.toHaveBeenCalled();
});

// His case of 2026-12-22 as the side column drew it: with nothing of its own to clear, the master's X stood for its
// batch's stopped thread, on a computer this window does not reach, so it was off and a press on it said nothing.
it("the side column's X on a master is the master's item, whatever its batch's threads need elsewhere", async () => {
  metas = [LEAD, meta("halted", { title: "Halted", masterId: "lead", status: "stopped", environmentId: MAC })];
  vi.spyOn(registry, "holds").mockImplementation((id) => id === BOX);
  PLACES[0]![1]();
  expect(clear()!.hasAttribute("aria-disabled")).toBe(false);
  fireEvent.click(clear()!);
  await waitFor(() => expect(clear()).toBeNull());
  expect(sent()).toEqual([[BOX, "batch.clearNeed", { masterId: "lead", id: item.id }, { retry: false }]]);
  // The stopped thread keeps its own row and its own X.
  expect(screen.getByRole("button", { name: "Clear Needs you for Halted" }).getAttribute("aria-disabled")).toBe("true");
});

it("a master's X takes the question its batch waits on with its item, and a folded one in Chats all that it hides", async () => {
  metas = [LEAD, meta("asks", { title: "Asks", masterId: "lead", status: "waiting" }), meta("halted", { title: "Halted", masterId: "lead", status: "stopped" })];
  PLACES[0]![1]();
  const thread = (sessionId: string, own: string) => ({ sessionId, own });
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you on 1 thread and 1 item for Lead" }));
  await waitFor(() => expect(toast).toHaveBeenCalled());
  expect(sent().map(([, method, params]) => [method, params.items ?? params.id])).toEqual([["session.clearNeed", [thread("asks", "waiting")]], ["batch.clearNeed", item.id]]);
  cleanup();
  request.mockClear();
  item = { ...item, id: item.id + "x" };
  brief = { ...brief, needs: [item] };
  metas = metas.map((m) => ({ ...m, workspaceId: undefined, linkFrom: undefined }) as unknown as SessionMeta);
  render(<Live draw={() => <Sidebar ports={ports({ version: 2, kind: "chats", workspaceKey: "chats" })} />} />);
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you on 2 threads and 1 item for Lead" }));
  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent().map(([, method, params]) => [method, params.items ?? params.id])).toEqual([["session.clearNeed", [thread("asks", "waiting"), thread("halted", "stopped")]], ["batch.clearNeed", item.id]]);
});

it("Overview names the item beside the master's own question, and counts what a press takes", () => {
  metas = [{ ...LEAD, status: "waiting" }];
  PLACES[2]![1]();
  expect(document.querySelector(".ov-need-words")!.textContent).toContain(item.title);
  const button = screen.getByRole("button", { name: "Clear Needs you on 1 thread and 1 item for Lead" });
  expect(button.textContent).toBe("Clear Needs you");
  cleanup();
  // A failed master says it failed; the item is counted.
  metas = [{ ...LEAD, status: "error" }];
  made = null;
  PLACES[2]![1]();
  expect(document.querySelector(".ov-need-words")!.textContent).toContain("Failed");
  expect(screen.getByRole("button", { name: "Clear Needs you on 1 thread and 1 item for Lead" })).toBeTruthy();
  expect(clearRow(snapshot().rows[0]!.clear!)).toMatchObject({ label: "Clear Needs you on 1 thread and 1 item" });
});

it("shows an item raised again, and never the one he cleared, whatever the host's word lags", async () => {
  render(<Live draw={() => <Tile item={root()} {...still} />} />);
  fireEvent.click(clear()!);
  await waitFor(() => expect(clear()).toBeNull());
  // An older brief still holds it: hidden. The host's own need keeps one id, so its next raising is told by its time.
  expect(raised.gone().size).toBeGreaterThan(0);
  brief = { ...brief };
  cleanup();
  render(<Live draw={() => <Tile item={root()} {...still} />} />);
  expect(clear()).toBeNull();
  brief = { ...brief, needs: [{ ...item, at: item.at + 60_000 }] };
  cleanup();
  render(<Live draw={() => <Tile item={root()} {...still} />} />);
  expect(clear()).not.toBeNull();
});

it("one mark over several needs clears the threads' own and the items, each its own way", async () => {
  metas = [LEAD, meta("ask", { title: "Ask", masterId: "lead", status: "waiting", environmentId: MAC })];
  const second = { id: item.id + "b", title: "Sign in to the store", at: item.at };
  brief = { ...brief, needs: [item, second], threads: [] };
  render(<Live draw={() => <Tile item={root()} {...still} />} />);
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you on 1 thread and 2 items for Lead" }));
  await waitFor(() => expect(toast).toHaveBeenCalled());
  expect(sent()).toEqual([
    [MAC, "session.clearNeed", { items: [{ sessionId: "ask", own: "waiting" }] }, { retry: false }],
    [BOX, "batch.clearNeed", { masterId: "lead", id: item.id }, { retry: false }],
    [BOX, "batch.clearNeed", { masterId: "lead", id: second.id }, { retry: false }],
  ]);
  // Undo brings the thread's own need back and no item, and the toast says so before he presses it.
  const [words, { action, description }] = toast.mock.calls[0]!;
  expect([words, description]).toEqual(["Needs you cleared", "Undo does not bring back the master's items"]);
  request.mockClear();
  action.onClick();
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0]).toEqual([MAC, "session.clearNeed", { items: [{ sessionId: "ask", own: "waiting" }], undo: true }, { retry: false }]);
});

it("beside a failed step the item goes, and the X stays off with what puts the rest away", async () => {
  brief = { ...brief, failedStep: { name: "Gate", at: NOW } } as typeof brief;
  render(<Live draw={() => <Tile item={root()} {...still} />} />);
  fireEvent.click(clear()!);
  await waitFor(() => expect(clear()!.getAttribute("aria-description")).toBe(CLEAR_FAILED));
  expect(sent()).toHaveLength(1);
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Needs you cleared, but 1 stays", { description: CLEAR_FAILED }));
});

it("a mixed press refused in part says the host's words, then what Undo leaves", async () => {
  metas = [LEAD, meta("ask", { title: "Ask", masterId: "lead", status: "waiting" })];
  const second = { ...item, id: item.id + "d" };
  brief = { ...brief, needs: [item, second], failedStep: { name: "Gate", at: NOW } } as typeof brief;
  request.mockImplementation((_id, _method, params: { id?: string }) => (params.id === second.id ? Promise.reject(new Error("the batch is moving")) : Promise.resolve({})));
  render(<Live draw={() => <Tile item={root()} {...still} />} />);
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you on 1 thread and 2 items for Lead" }));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("Needs you cleared, but 2 stay", { description: `The batch is moving. ${CLEAR_FAILED}. Undo does not bring back the master's items`, action: expect.anything() }),
  );
});

it("a mixed press beside a failed step says what is left, then what Undo leaves", async () => {
  metas = [LEAD, meta("ask", { title: "Ask", masterId: "lead", status: "waiting" })];
  brief = { ...brief, failedStep: { name: "Gate", at: NOW } } as typeof brief;
  render(<Live draw={() => <Tile item={root()} {...still} />} />);
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you on 1 thread and 1 item for Lead" }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith("Needs you cleared, but 1 stays", { description: `${CLEAR_FAILED}. Undo does not bring back the master's items`, action: expect.anything() }),
  );
});

it("the side column names the item its X drops, after a question of the master's own agents", () => {
  PLACES[0]![1]();
  expect(clear()!.closest(".local-entry")!.querySelector(".local-need")!.textContent).toBe(item.title);
  cleanup();
  metas = [LEAD, meta("agent", { title: "Agent", parentId: "lead", status: "waiting" })];
  made = null;
  PLACES[0]![1]();
  expect(document.querySelector(".local-need")!.textContent).toBe("An agent is waiting");
});

it("a batch thread this window has no row for is out of its reach, and the X says so", () => {
  brief = { ...brief, needs: [], threads: [{ host: MAC, id: "afar", title: "Afar", status: "waiting" }] as HeldMaster["threads"] };
  PLACES[0]![1]();
  expect(clear()!.getAttribute("aria-description")).toBe(CLEAR_NO_REACH);
});

it("the board's Dismiss goes the same way, with no toast when it worked: the row's going is the answer", async () => {
  const release = bindNeedLine();
  const board = needLinePort.adds!.raised!;
  const shown = () => !board.has(board.gone(), "lead", item);
  board.clear("lead", item);
  expect(shown()).toBe(false);
  expect(sent()).toEqual([[BOX, "batch.clearNeed", { masterId: "lead", id: item.id }, { retry: false }]]);
  request.mockRejectedValue(new Error("linkDown: Box"));
  const next = { ...item, id: item.id + "c" };
  board.clear("lead", next);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not clear Needs you", { description: "Its host is not connected" }));
  expect(board.has(board.gone(), "lead", next)).toBe(false);
  expect(shown()).toBe(false);
  expect(toast).not.toHaveBeenCalled();
  release();
});

it("the menu's row is off with the same words, and a call with nothing in it still answers", async () => {
  expect(clearRow([])).toMatchObject({ disabled: true, reason: CLEAR_NOTHING });
  clearNeeds([]);
  await waitFor(() => expect(toast).toHaveBeenCalledWith(CLEAR_NOTHING, { id: "clear-need-off" }));
  expect(request).not.toHaveBeenCalled();
});
