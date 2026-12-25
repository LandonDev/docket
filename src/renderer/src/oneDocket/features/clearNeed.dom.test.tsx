// @vitest-environment jsdom
import "../../lib/tcserver/workspaces";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/tooltip";
import { registry } from "../../lib/connection";
import { needLinePort } from "../../lib/threads/needLinePort";
import { sessionStore } from "../../lib/tcserver/store";
import type { SessionMeta } from "../../lib/tcserver/types";
import type { NeedTarget } from "./activity/activity";
import {
  bindNeedLine,
  CLEAR_NEED,
  CLEAR_NO_REACH,
  CLEAR_ROW,
  clearable,
  clearBlock,
  clearedWords,
  clearElsewhere,
  CLEAR_FAILED,
  CLEAR_NOTHING,
  CLEAR_SIGN_IN,
  ClearNeed,
  clearRow,
  clearTargets,
  clearWords,
  lineTargets,
  placeTargets,
  useClear,
} from "./clearNeed";

const h = vi.hoisted(() => ({
  may: true,
  held: null as string | null,
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));

vi.mock("../../lib/linkMayCore", async (original) => ({
  ...(await original<typeof import("../../lib/linkMayCore")>()),
  linkMay: () => h.may,
  useLinksMay: () => () => h.may,
}));
vi.mock("../../chrome/hostOffline", async (original) => ({
  ...(await original<typeof import("../../chrome/hostOffline")>()),
  hostsHeld: (hosts: readonly string[]) => (hosts.length > 0 ? h.held : null),
}));
vi.mock("../../components/ui/toaster", async (original) => ({
  ...(await original<typeof import("../../components/ui/toaster")>()),
  loadToast: async () => h.toast,
}));

const metas = new Map<string, Partial<SessionMeta>>();
const linked = new Set<string>();
const request = vi.fn();
const ref = (sessionId: string) => ({ host: "host-box", sessionId });

beforeEach(() => {
  h.may = true;
  h.held = null;
  h.toast.mockReset();
  h.toast.error.mockReset();
  request.mockReset().mockResolvedValue({});
  metas.clear();
  linked.clear();
  linked.add("env_box").add("env_mac");
  metas.set("a", { id: "a", environmentId: "env_box", status: "waiting", title: "Report" });
  metas.set("b", { id: "b", environmentId: "env_mac", status: "running" });
  vi.spyOn(sessionStore, "environmentOf").mockImplementation((id) => metas.get(id)?.environmentId);
  vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => metas.get(id) as SessionMeta | undefined);
  vi.spyOn(sessionStore, "hostIdOf").mockImplementation(() => "host-box");
  vi.spyOn(registry, "holds").mockImplementation((id) => linked.has(id));
  vi.spyOn(registry, "environment").mockImplementation((id) => ({ id, name: id === "env_box" ? "Box" : "Mac" }) as ReturnType<typeof registry.environment>);
  vi.spyOn(registry, "link").mockImplementation(
    (id) => (linked.has(id) ? { request: (...args: unknown[]) => request(id, ...args) } : undefined) as ReturnType<typeof registry.link>,
  );
});

afterEach(() => {
  cleanup();
  needLinePort.adds = null;
  vi.restoreAllMocks();
});

const own: NeedTarget = { ref: ref("a"), own: "waiting" };
const family = {
  row: { clear: [own, { ref: ref("a"), sends: ["mail:1"] }] },
  children: [{ row: { clear: [{ ref: ref("b"), sends: ["mail:2"] }, { ref: ref("a"), sends: ["mail:1", "mail:3"] }] }, children: [] }],
};

function Row({ item = family, on = true, words = false }: { item?: typeof family; on?: boolean; words?: boolean }) {
  const clear = useClear(item, on);
  return clear ? <ClearNeed targets={clear} title="Report" words={words} /> : null;
}
const draw = (node: React.ReactNode, onRow = vi.fn()) =>
  render(
    <TooltipProvider>
      <div onClick={onRow}>{node}</div>
    </TooltipProvider>,
  );
const button = () => screen.queryByRole("button", { name: /^Clear Needs you .*for Report$/ }) as HTMLButtonElement | null;
/** Off, the control is still a button the keyboard reaches, with its reason as its description. */
const off = (reason: string) => {
  const control = button()!;
  expect(control.getAttribute("aria-disabled")).toBe("true");
  expect(control.getAttribute("aria-description")).toBe(reason);
  expect(control.disabled).toBe(false);
  control.focus();
  expect(document.activeElement).toBe(control);
  expect(control.hasAttribute("data-clear-need")).toBe(false);
};

it("gathers a row's own needs, and with deep those under it, one record a thread", () => {
  expect(clearTargets(family, false)).toEqual([{ ref: ref("a"), own: "waiting", sends: ["mail:1"] }]);
  expect(clearTargets(family, true)).toEqual([
    { ref: ref("a"), own: "waiting", sends: ["mail:1", "mail:3"] },
    { ref: ref("b"), sends: ["mail:2"] },
  ]);
  expect(clearTargets({ row: {}, children: [] }, true)).toEqual([]);
});

it("places each call on its thread's computer, leaves out a thread with none and keeps the newest 200 sends", () => {
  const sends = Array.from({ length: 205 }, (_, at) => `mail:${at}`);
  const placed = placeTargets([own, { ref: ref("b"), sends }, { ref: ref("gone"), own: "waiting" }]);
  expect([...placed.keys()]).toEqual(["env_box", "env_mac"]);
  expect(placed.get("env_box")).toEqual([{ sessionId: "a", own: "waiting" }]);
  expect(placed.get("env_mac")![0]!.sends).toEqual(sends.slice(5));
});

it("draws Clear off, never absent, for a key that may not approve, and says who can clear", () => {
  h.may = false;
  const onRow = vi.fn();
  draw(<Row />, onRow);
  off(clearElsewhere("Box"));
  fireEvent.click(button()!);
  expect(request).not.toHaveBeenCalled();
  expect(onRow).not.toHaveBeenCalled();
  expect(clearable([own], () => false)).toBeNull();
  expect(clearBlock([own], () => false)).toBe(clearElsewhere("Box"));
  expect(clearRow([own])).toMatchObject({ id: CLEAR_ROW, disabled: true, reason: clearElsewhere("Box") });
});

it("draws no Clear on a row that does not need him", () => {
  draw(<Row on={false} />);
  expect(button()).toBeNull();
});

it("says the window does not reach the thread's computer where it links to none, and clears what it does reach", async () => {
  linked.clear();
  expect(clearable(clearTargets(family, true))).toBeNull();
  expect(clearBlock(clearTargets(family, true))).toBe(CLEAR_NO_REACH);
  draw(<Row />);
  off(CLEAR_NO_REACH);
  cleanup();
  linked.add("env_mac");
  expect(clearable(clearTargets(family, true))).toEqual([{ ref: ref("b"), sends: ["mail:2"] }]);
  expect(clearBlock(clearTargets(family, true))).toBeNull();
  draw(<Row />);
  fireEvent.click(button()!);
  await waitFor(() => expect(h.toast).toHaveBeenCalled());
  expect(request.mock.calls).toEqual([["env_mac", "session.clearNeed", { items: [{ sessionId: "b", sends: ["mail:2"] }] }, { retry: false }]]);
  // Part stayed, and the toast says so: the row keeps its mark for the thread on the computer out of reach.
  expect(h.toast.mock.calls[0]![0]).toBe("Needs you cleared, but 1 on Box stays");
});

it("says in the toast what stayed and where: one computer by name, several as other computers, an unknown one as another", () => {
  const all = clearTargets(family, true);
  expect(clearedWords(all, all)).toBe("Needs you cleared");
  expect(clearedWords(all, [all[1]!])).toBe("Needs you cleared, but 1 on Box stays");
  metas.set("c", { id: "c", environmentId: "env_mac" });
  const more = [...all, { ref: ref("c"), own: "waiting" as const }];
  expect(clearedWords(more, [])).toBe("Needs you cleared, but 3 on other computers stay");
  expect(clearedWords([{ ref: ref("gone"), own: "waiting" }, all[1]!], [all[1]!])).toBe("Needs you cleared, but 1 on another computer stays");
});

it("names what a press clears on the cross, so it reads as neither Close nor Archive, and counts the threads a mark stands for", async () => {
  const two = clearTargets(family, true);
  expect(clearWords([own], [own])).toBe(CLEAR_NEED);
  expect(clearWords(two, two)).toBe("Clear Needs you on 2 threads");
  expect(clearWords(two, [two[1]!])).toBe("Clear Needs you on 1 of 2 threads");
  // Items a master raised are counted one by one, since each goes for good; beside a thread's own need, each is named.
  const items = [{ id: "n1", at: 1 }, { id: "n2", at: 2 }];
  expect(clearWords([{ ref: ref("a"), items: [items[0]!] }], [])).toBe(CLEAR_NEED);
  expect(clearWords([{ ref: ref("a"), items }], [{ ref: ref("a"), items }])).toBe("Clear Needs you on 2 items");
  expect(clearWords([{ ...own, items }], [{ ...own, items }])).toBe("Clear Needs you on 1 thread and 2 items");
  expect(clearWords([{ ...own, items }], [{ ref: ref("a"), items }])).toBe("Clear Needs you, 2 of 3");
  draw(<Row />);
  expect(button()!.getAttribute("aria-label")).toBe("Clear Needs you on 2 threads for Report");
  fireEvent.focus(button()!);
  expect(await screen.findByText("Clear Needs you on 2 threads")).toBeTruthy();
  cleanup();
  linked.delete("env_box");
  draw(<Row />);
  expect(button()!.getAttribute("aria-label")).toBe("Clear Needs you on 1 of 2 threads for Report");
  cleanup();
  draw(<ClearNeed targets={[own]} title="Report" />);
  expect(button()!.getAttribute("aria-label")).toBe("Clear Needs you for Report");
});

it("clears what this window's key may: an operating key puts away the items and leaves the thread's own need", async () => {
  const both: NeedTarget = { ...own, items: [{ id: "n1", at: 1 }] };
  const operates = (_id: string, method: string) => method === "batch.clearNeed";
  expect(clearable([both], operates)).toEqual([{ ref: ref("a"), items: [{ id: "n1", at: 1 }] }]);
  expect(clearable([both], (_id, method) => method === "session.clearNeed")).toEqual([own]);
  expect(clearable([both], () => true)).toEqual([both]);
  expect(clearable([both], () => false)).toBeNull();
  expect(clearedWords([both], clearable([both], operates)!)).toBe("Needs you cleared, but 1 on Box stays");
  // An item alone writes no thread's record.
  expect(placeTargets([{ ref: ref("a"), items: [{ id: "n1", at: 1 }] }]).size).toBe(0);
  // A target that names nothing is no target: nothing is sent for it.
  expect(clearTargets({ row: { clear: [{ ref: ref("a") }] }, children: [] }, false)).toEqual([]);
});

it("a press on an off Clear says why, since the press itself closes the tooltip", async () => {
  h.held = "Box is offline.";
  draw(<Row />);
  fireEvent.click(button()!);
  await waitFor(() => expect(h.toast).toHaveBeenCalledWith("Box is offline.", { id: "clear-need-off" }));
  expect(request).not.toHaveBeenCalled();
});

it("follows the session store: Clear turns on when the thread's computer becomes known", () => {
  const heard = new Set<() => void>();
  vi.spyOn(sessionStore, "onMetaChange").mockImplementation((fn) => {
    heard.add(fn as () => void);
    return () => heard.delete(fn as () => void);
  });
  metas.delete("a");
  draw(<ClearNeed targets={[own]} title="Report" />);
  off(CLEAR_NO_REACH);
  metas.set("a", { id: "a", environmentId: "env_box", status: "waiting" });
  act(() => heard.forEach((fn) => fn()));
  expect(button()!.hasAttribute("aria-disabled")).toBe(false);
  expect(button()!.hasAttribute("data-clear-need")).toBe(true);
  cleanup();
  expect(heard.size).toBe(0);
});

it("the row hook hands on every need the mark stands for, whatever this window may clear", () => {
  h.may = false;
  linked.clear();
  let got: NeedTarget[] | null = null;
  function Probe() {
    got = useClear(family, true);
    return null;
  }
  draw(<Probe />);
  expect(got).toEqual(clearTargets(family, true));
});

it("holds Clear with the computer's words while its link is down", () => {
  h.held = "Box is offline.";
  const onRow = vi.fn();
  draw(<Row />, onRow);
  off("Box is offline.");
  fireEvent.click(button()!);
  expect(request).not.toHaveBeenCalled();
  expect(onRow).not.toHaveBeenCalled();
  expect(clearRow([own])).toMatchObject({ id: CLEAR_ROW, label: CLEAR_NEED, disabled: true, reason: "Box is offline." });
  h.held = null;
  expect(clearRow([own])).not.toHaveProperty("disabled");
});

it("a press sends the needs to their computers and stops at the control, and Undo sends the same ones back", async () => {
  const onRow = vi.fn();
  draw(<Row />, onRow);
  expect(button()!.hasAttribute("aria-disabled")).toBe(false);
  fireEvent.click(button()!);
  await waitFor(() => expect(h.toast).toHaveBeenCalled());
  expect(onRow).not.toHaveBeenCalled();
  const items = { env_box: [{ sessionId: "a", own: "waiting", sends: ["mail:1", "mail:3"] }], env_mac: [{ sessionId: "b", sends: ["mail:2"] }] };
  expect(request.mock.calls).toEqual([
    ["env_box", "session.clearNeed", { items: items.env_box }, { retry: false }],
    ["env_mac", "session.clearNeed", { items: items.env_mac }, { retry: false }],
  ]);
  const [words, { action }] = h.toast.mock.calls[0]!;
  expect(words).toBe("Needs you cleared");
  expect(action.label).toBe("Undo");
  request.mockClear();
  action.onClick();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[0]).toEqual(["env_box", "session.clearNeed", { items: items.env_box, undo: true }, { retry: false }]);
  expect(h.toast.error).not.toHaveBeenCalled();
});

it("says the host's words when every computer refuses, and offers no Undo", async () => {
  request.mockRejectedValue(new Error("the thread is closed"));
  draw(<Row />);
  fireEvent.click(button()!);
  await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith("Could not clear Needs you", { description: "The thread is closed" }));
  expect(h.toast).not.toHaveBeenCalled();
});

it("says what stayed when one computer of two refuses, and Undo brings back only what went", async () => {
  request.mockImplementation((id: string) => (id === "env_mac" ? Promise.reject(new Error("the thread is closed")) : Promise.resolve({})));
  draw(<Row />);
  fireEvent.click(button()!);
  await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith("Needs you cleared, but 1 on Mac stays", { description: "The thread is closed", action: expect.anything() }));
  expect(h.toast).not.toHaveBeenCalled();
  request.mockClear();
  h.toast.error.mock.calls[0]![1].action.onClick();
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(request.mock.calls[0]).toEqual(["env_box", "session.clearNeed", { items: [{ sessionId: "a", own: "waiting", sends: ["mail:1", "mail:3"] }], undo: true }, { retry: false }]);
});

it("in words, its tip counts what a press takes and says nothing more where that is one need", async () => {
  draw(<Row words />);
  fireEvent.focus(button()!);
  expect(await screen.findByText("Clear Needs you on 2 threads")).toBeTruthy();
  cleanup();
  draw(<ClearNeed words targets={[own]} title="Report" />);
  expect(button()!.hasAttribute("data-tip-id")).toBe(false);
});

it("says beside a mark Clear does not put away what does", () => {
  expect(clearBlock([])).toBe(CLEAR_NOTHING);
  expect(clearBlock([{ ref: ref("a"), kept: "failed" }])).toBe(CLEAR_FAILED);
  expect(clearBlock([{ ref: ref("a"), kept: "signIn" }])).toBe(CLEAR_SIGN_IN);
  expect(clearBlock([{ ref: ref("a"), kept: "server" }])).toBe("Allow or deny what it asks to do");
  expect(clearBlock([{ ref: ref("a"), kept: "far" }])).toBe(CLEAR_NO_REACH);
  // Beside something it can clear, it clears that.
  expect(clearBlock([{ ...own, kept: "failed" }])).toBeNull();
  expect(clearTargets({ row: { clear: [{ ref: ref("a"), kept: "failed" }, own] }, children: [] }, false)).toEqual([{ ...own, kept: "failed" }]);
});

it("says what it does in words where a cross would read as Close", () => {
  draw(<Row words />);
  expect(button()!.textContent).toBe(CLEAR_NEED);
  expect(button()!.querySelector("svg")).toBeNull();
});

it("names the line's needs by thread and send, the status the thread has now", () => {
  expect(lineTargets([{ sessionId: "a" }, { sessionId: "b", send: "mail:2" }, { sessionId: "b", send: "mail:4" }, { sessionId: "gone" }])).toEqual([
    { ref: ref("a"), own: "waiting" },
    { ref: ref("b"), sends: ["mail:2", "mail:4"] },
  ]);
});

it("names the open thread's own need by its row's rule, and none once he cleared it", () => {
  const release = bindNeedLine();
  const need = (meta: Partial<SessionMeta>) => needLinePort.adds!.ownNeed({ id: "t", type: "chat", ...meta } as SessionMeta);
  expect(need({ status: "waiting" })).toBe("asks");
  expect(need({ status: "error" })).toBe("failed");
  expect(need({ status: "stopped" })).toBe("stopped");
  expect(need({ status: "idle" })).toBeNull();
  expect(need({ status: "running" })).toBeNull();
  expect(need({ status: "waiting", clearedNeed: { at: 1, own: "waiting" } })).toBeNull();
  expect(need({ status: "error", clearedNeed: { at: 1, own: "waiting" } })).toBe("failed");
  expect(need({ status: "error", failure: { kind: "rate_limited" } as SessionMeta["failure"] })).toBeNull();
  release();
});

it("binds One Docket's part of the line above the composer, and gives it back", () => {
  expect(needLinePort.adds).toBeNull();
  const release = bindNeedLine();
  const adds = needLinePort.adds!;
  expect(adds.askQuiet({ status: "waiting", clearedNeed: { at: 1, own: "waiting" } } as SessionMeta)).toBe(true);
  expect(adds.askQuiet({ status: "waiting", clearedNeed: { at: 1, own: "failed" } } as SessionMeta)).toBe(false);
  expect(adds.askQuiet({ status: "waiting" } as SessionMeta)).toBe(false);
  metas.set("b", { ...metas.get("b"), clearedNeed: { at: 1, sends: ["mail:2"] } });
  expect(adds.sendQuiet("b", "mail:2")).toBe(true);
  expect(adds.sendQuiet("b", "mail:4")).toBe(false);
  draw(<adds.Clear needs={[{ sessionId: "a" }]} title="Report" />);
  expect(button()!.textContent).toBe("Clear");
  expect(button()!.disabled).toBe(false);
  cleanup();
  h.may = false;
  draw(<adds.Clear needs={[{ sessionId: "a" }]} title="Report" />);
  expect(button()!.getAttribute("aria-disabled")).toBe("true");
  release();
  expect(needLinePort.adds).toBeNull();
});
