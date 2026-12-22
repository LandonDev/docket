// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import { workStartPort, workSwitch } from "../../../lib/workSwitch";
import { workspaceIdentity } from "../../identity";
import { flippedJob, oneDoor, startThread } from "./door";
import { putOneKind, readOneKind, resetOneKindForTest, subscribeOneKind } from "./oneKind";

// The one door of a flipped workspace (docs/agents/one-docket.md) and the flip it reads.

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

it("is on until he turns it off, holds his off across a reload of the window and tells who listens", () => {
  resetOneKindForTest();
  const heard = vi.fn();
  const stop = subscribeOneKind(heard);
  // No answer read yet, nothing stored: the default, on.
  expect(readOneKind("job:lab")).toBe(true);
  putOneKind("job:lab", false);
  putOneKind("job:lab", false);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("docket.oneDocket.oneKind.v1.job:lab")).toBe("0");
  // A reload of the window: his off is read back from storage.
  resetOneKindForTest();
  expect(readOneKind("job:lab")).toBe(false);
  putOneKind("job:lab", true);
  expect(localStorage.getItem("docket.oneDocket.oneKind.v1.job:lab")).toBeNull();
  stop();
});

it("never reads on for a withheld job, whatever its home answered", () => {
  resetOneKindForTest();
  expect(readOneKind("job:purdue")).toBe(false);
  putOneKind("job:purdue", true);
  expect(readOneKind("job:purdue")).toBe(false);
});

it("leaves New thread to today's door where he turned one kind of thread off", () => {
  putOneKind("job:lab", false);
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
