// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CONTRACT_VERSION } from "@shared/capabilities";
import { IDLE_STATUS, registry } from "../lib/connection";
import { FakeTransport, HELLO } from "../lib/connection/testing";
import { sessionStore } from "../lib/tcserver/store";
import { workspaceStore } from "../lib/tcserver/workspaces";
import { setWorkOn, workSwitch } from "../lib/workSwitch";
import { useFeatures } from "./ports/useFeatures";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStore.reset();
  workspaceStore.reset();
  workSwitch.reset();
  for (const env of registry.environments()) registry.remove(env.id);
  localStorage.clear();
});

function connect(id: string) {
  const link = registry.add({ id, name: id, routes: [], credentialRef: null }, { paused: true });
  const transport = new FakeTransport("ws://fixture.invalid", "local");
  transport.answerHello({ ...HELLO, contract: CONTRACT_VERSION, environmentId: id === "local" ? "mac" : id });
  link.setSession(transport.asTransport());
  return transport;
}

it("keeps the box master and Mac project in native activity without the pilot layout", async () => {
  const box = connect("box");
  const mac = connect("local");
  vi.spyOn(registry, "statusOf").mockImplementation((id) => ({
    ...IDLE_STATUS,
    transport: "open",
    lastHello: registry.link(id)?.transport?.hello ?? null,
  }));
  const job = { id: "job", name: "Unify", path: "/job", kind: "work", sector: "unify", git: false, createdAt: 1 };
  const code = { id: "repo", name: "Unify", path: "/repo", git: true, createdAt: 1 };
  const project = { id: "main", workspaceId: code.id, name: "Main", cwd: code.path, mode: "local", branch: null, createdAt: 1, archived: false };
  const master = { id: "master", isMaster: true, workspaceId: job.id, scope: "work", status: "running", title: "Unify", updatedAt: 1, archived: false };
  const child = {
    id: "child", masterId: master.id, startedBy: master.id, projectId: project.id, workspaceId: null,
    linkFrom: { host: "box", workspaceId: job.id, by: "thread" }, status: "running", title: "Form", updatedAt: 2, archived: false,
  };
  const hosts = [
    { environmentId: "box", workspaces: [job], projects: [], sessions: [master], cursor: null, writtenAt: 1 },
    { environmentId: "local", workspaces: [code], projects: [project], sessions: [child], cursor: null, writtenAt: 2 },
  ];
  workspaceStore.hydrate(hosts);
  sessionStore.hydrate(hosts);
  // The Work stores read waiting items and open requests as the slots
  // load. A second reader can refresh requests after the first reply.
  const request = box.request.bind(box);
  const reads = vi.spyOn(box, "request").mockImplementation((method, params) => {
    if (method === "work.outbox.list") return Promise.resolve({ items: [], waiting: 0 });
    if (method === "work.outbox.requests") return Promise.resolve({ requests: [] });
    return request(method, params);
  });
  setWorkOn("box", true);
  const { result, unmount } = renderHook(useFeatures);
  // Exercise the shipped glob. The loader silently ignores a rejected slot.
  await waitFor(() => {
    expect(result.current.activity).toBeTruthy();
    expect(result.current.results).toBeTruthy();
    expect(Object.keys(result.current.slots).sort()).toEqual([
      "asks", "awayHistory", "favorites", "footer", "modelTests", "notices", "overview", "pages", "resources", "returnControls", "reviewsPage", "search", "sidebar", "yourWays",
    ]);
  }, { timeout: 10000 });
  expect(result.current.catalog).toBeNull();
  expect(result.current.catalogSync).toBeNull();
  expect(result.current.activitySnapshot).toBe(result.current.activity!.getSnapshot());
  const rows = result.current.activitySnapshot!.rows;
  expect(rows).toHaveLength(2);
  expect(rows.find(row => row.ref.sessionId === child.id)).toMatchObject({
    ref: { host: "mac", sessionId: child.id },
    master: { host: "box", sessionId: master.id },
    linkFrom: child.linkFrom,
    workspace: { host: "mac", workspaceId: code.id },
    project: { host: "mac", workspaceId: code.id, projectId: project.id },
  });
  act(() => setWorkOn("box", false));
  expect(workspaceStore.getSnapshot().projects).toContainEqual(expect.objectContaining({ id: project.id, environmentId: "local" }));
  unmount();
  for (const [method, params] of reads.mock.calls) {
    if (method === "work.outbox.list") expect(params).toEqual({ show: "waiting" });
    if (method === "work.outbox.requests") expect(params).toEqual({});
  }
  expect(box.pendingMethods()).toEqual([]);
  expect(mac.pendingMethods()).toEqual([]);
});
