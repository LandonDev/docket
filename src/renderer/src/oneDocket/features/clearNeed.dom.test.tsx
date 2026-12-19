// @vitest-environment jsdom
import "../../lib/tcserver/workspaces";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  clearElsewhere,
  ClearNeed,
  clearRow,
  clearTargets,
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
const button = () => screen.queryByRole("button", { name: `${CLEAR_NEED} for Report` }) as HTMLButtonElement | null;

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
  expect(button()!.disabled).toBe(true);
  expect(button()!.closest("[data-held]")).not.toBeNull();
  expect(button()!.hasAttribute("data-clear-need")).toBe(false);
  fireEvent.click(button()!);
  expect(request).not.toHaveBeenCalled();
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
  expect(button()!.disabled).toBe(true);
  cleanup();
  linked.add("env_mac");
  expect(clearable(clearTargets(family, true))).toEqual([{ ref: ref("b"), sends: ["mail:2"] }]);
  expect(clearBlock(clearTargets(family, true))).toBeNull();
  draw(<Row />);
  fireEvent.click(button()!);
  await waitFor(() => expect(h.toast).toHaveBeenCalled());
  expect(request.mock.calls).toEqual([["env_mac", "session.clearNeed", { items: [{ sessionId: "b", sends: ["mail:2"] }] }, { retry: false }]]);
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
  expect(button()!.disabled).toBe(true);
  expect(button()!.closest("[data-held]")).not.toBeNull();
  expect(button()!.hasAttribute("data-clear-need")).toBe(false);
  fireEvent.click(button()!);
  expect(request).not.toHaveBeenCalled();
  expect(clearRow([own])).toMatchObject({ id: CLEAR_ROW, label: CLEAR_NEED, disabled: true, reason: "Box is offline." });
  h.held = null;
  expect(clearRow([own])).not.toHaveProperty("disabled");
});

it("a press sends the needs to their computers and stops at the control, and Undo sends the same ones back", async () => {
  const onRow = vi.fn();
  draw(<Row />, onRow);
  expect(button()!.closest("[data-held]")).toBeNull();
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

it("says it could not clear when a computer refuses, and offers no Undo", async () => {
  request.mockImplementation((id: string) => (id === "env_mac" ? Promise.reject(new Error("refused")) : Promise.resolve({})));
  draw(<Row />);
  fireEvent.click(button()!);
  await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith("Could not clear Needs you"));
  expect(h.toast).not.toHaveBeenCalled();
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
  expect(button()!.disabled).toBe(true);
  release();
  expect(needLinePort.adds).toBeNull();
});
