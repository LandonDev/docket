// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MastersState } from "@shared/mastersRules";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import type { FramePorts, Route } from "../../ports";
import type { ActivityRow, ActivitySnapshot } from "../activity/activity";
import { LINE_SAMPLE_MS, sampled, StatusLine } from "./StatusLine";

// Usage and Away have their own tests (doors.dom.test.tsx); here the line's facts alone.
vi.mock("./Usage", () => ({ LineUsage: () => null }));
vi.mock("./Away", () => ({ LineAway: () => null }));
(window as unknown as { api: { masters: { watch(cb: (state: MastersState) => void): void } } }).api.masters.watch = () => {};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const now = Date.now();
const research = { host: "server", workspaceId: "a" };
const school = { host: "server", workspaceId: "s" };
const identity = workspaceIdentity({
  primary: "server", box: "server", ownOrder: [], workOn: new Set(), reachable: new Set(["server"]),
  workspaces: [
    { id: "a", environmentId: "server", name: "Research", path: "/src", linkId: "wl_a" },
    { id: "s", environmentId: "server", name: "School", path: "/school", linkId: "wl_s" },
  ] as WorkspaceMeta[],
  links: [],
});
const row = (id: string, extra: Partial<ActivityRow> = {}): ActivityRow => ({
  ref: { host: "server", sessionId: id }, environmentId: "server", title: id, status: "done", scope: "code",
  workspace: research, updatedAt: now, readAt: now, createdAt: 1, pendingChildren: [], ...extra,
}) as ActivityRow;
const lead = row("Lead", { isMaster: true, status: "running", workspace: school });
const busy = [
  lead,
  row("lane", { master: lead.ref, status: "running", workspace: school, atWork: 1 }),
  row("ask", { status: "waiting", needsYou: true }),
  row("solo", { status: "running", atWork: 1 }),
];
const host = { host: "server", environmentId: "server", name: "Box", state: "online", asOf: now } as const;

function store(rows: ActivityRow[], revision = 1) {
  let snapshot: ActivitySnapshot = { version: 1, revision, hosts: [host], rows };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
    setInterest() {},
    dispose() {},
    push(next: ActivityRow[]) {
      snapshot = { ...snapshot, revision: snapshot.revision + 1, rows: next };
      for (const listener of listeners) listener();
    },
  };
}

function line(route: Route, rows: ActivityRow[] = busy, revision = 1) {
  const ports = {
    version: 1, identity, activity: store(rows, revision), results: null, catalog: null, catalogSync: null,
    workspaceOrder: [], hasList: true, previewed: null, getRoute: () => route,
    navigate: vi.fn(), openThread: vi.fn(), back: vi.fn(), preview: vi.fn(), interest: () => () => {},
  } as unknown as FramePorts;
  render(<StatusLine ports={ports} />);
  return ports;
}
const chats: Route = { version: 2, kind: "chats", workspaceKey: "chats" };

it("names both counts for a screen reader at every width, and presses each to where it is worked on", () => {
  const ports = line(chats);
  const needs = screen.getByRole("button", { name: "Needs you, 1" });
  const working = screen.getByRole("button", { name: "Working, 2" });
  // The words a narrow window hides are not the name: the label is.
  expect(needs.getAttribute("aria-label")).toBe("Needs you, 1");
  expect(working.querySelector(".one-status-word")).toBeTruthy();
  fireEvent.click(needs);
  expect(ports.openThread).toHaveBeenCalledWith({ host: "server", sessionId: "ask" });
  // The line may redraw after a press: find the button again.
  fireEvent.click(screen.getByRole("button", { name: "Working, 2" }));
  expect(ports.navigate).toHaveBeenCalledWith({ version: 2, kind: "overview" });
});

it("says neither count nor a master on Overview, whose own tabs say them", () => {
  line({ version: 2, kind: "overview" });
  expect(screen.queryByRole("button", { name: /Needs you|Working/ })).toBeNull();
  expect(screen.queryByText("Lead")).toBeNull();
  expect(screen.queryByText("Nothing running")).toBeNull();
});

it("names a master of another tab, and none of the tab in front", () => {
  line(chats);
  expect(screen.getByText("Lead")).toBeTruthy();
  cleanup();
  const tab = identity.tabs.find((each) => each.label === "School")!;
  line({ version: 2, kind: "workspace", workspaceKey: tab.key });
  expect(screen.queryByText("Lead")).toBeNull();
});

it("says Nothing running at rest, and nothing at all before activity arrives", () => {
  line(chats, [row("rested")]);
  expect(screen.getByText("Nothing running")).toBeTruthy();
  cleanup();
  line(chats, [], 0);
  expect(document.querySelector(".one-status-facts")!.textContent).toBe("");
});

it("reads a burst of pushes once at its start and once at its end, never per push", () => {
  vi.useFakeTimers();
  const source = store(busy);
  const reader = sampled(source);
  const heard = vi.fn();
  const stop = reader.subscribe(heard);
  for (let i = 0; i < 5; i++) source.push(busy);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(reader.getSnapshot()).not.toBe(source.getSnapshot());
  act(() => void vi.advanceTimersByTime(LINE_SAMPLE_MS));
  expect(heard).toHaveBeenCalledTimes(2);
  expect(reader.getSnapshot()).toBe(source.getSnapshot());
  stop();
  source.push(busy);
  expect(heard).toHaveBeenCalledTimes(2);
  // One reader a store: the line and anything else that samples it share one timer.
  expect(sampled(source)).toBe(reader);
});
