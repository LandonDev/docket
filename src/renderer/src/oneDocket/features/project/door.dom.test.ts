// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import { workStartPort, workSwitch } from "../../../lib/workSwitch";
import { workspaceIdentity } from "../../identity";
import { flippedJob, oneDoor, startThread } from "./door";
import { putOneKind, readOneKind, subscribeOneKind } from "./oneKind";

// The one door of a flipped workspace (docs/agents/new-shape-handoff.md) and the flip it reads.

const identity = workspaceIdentity({
  primary: "box", box: "box", ownOrder: [], workOn: new Set(["box"]), reachable: new Set(["box"]), links: [],
  workspaces: [{ id: "job", name: "Lab", path: "/job", environmentId: "box", createdAt: 1, git: false, kind: "work", sector: "lab" }] as Parameters<typeof workspaceIdentity>[0]["workspaces"],
});
const job = identity.tabs.find(tab => tab.key === "job:lab")!.job!;
const route = { version: 2, kind: "workspace", workspaceKey: "job:lab" } as const;

afterEach(() => {
  putOneKind("job:lab", false);
  localStorage.clear();
  vi.restoreAllMocks();
  workSwitch.reset();
});

it("holds the flip across a reload of the window and tells who listens", () => {
  const heard = vi.fn();
  const stop = subscribeOneKind(heard);
  expect(readOneKind("job:lab")).toBe(false);
  putOneKind("job:lab", true);
  putOneKind("job:lab", true);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("docket.oneDocket.oneKind.v1.job:lab")).toBe("1");
  stop();
});

it("leaves New thread to today's door while the workspace is not flipped", () => {
  expect(flippedJob(identity, "job:lab")).toBeUndefined();
  expect(oneDoor(identity, route)).toBe(false);
  putOneKind("job:lab", true);
  expect(flippedJob(identity, "job:lab")).toBe(job);
});

it("starts a flipped workspace's thread at its home, and none where the home is out of reach", () => {
  putOneKind("job:lab", true);
  expect(startThread(identity, job)).toBe(false);
  const start = vi.fn(() => "draft-1");
  workStartPort.set(start);
  vi.spyOn(registry, "link").mockReturnValue({ connected: false } as never);
  expect(oneDoor(identity, route)).toBe(false);
  vi.spyOn(registry, "link").mockReturnValue({ connected: true } as never);
  expect(oneDoor(identity, route)).toBe(true);
  expect(start).toHaveBeenCalledWith(null, "/job");
  workStartPort.set(null);
});
