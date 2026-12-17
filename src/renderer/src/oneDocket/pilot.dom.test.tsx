// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CONTRACT_VERSION } from "@shared/capabilities";
import { IDLE_STATUS, registry } from "../lib/connection";
import { FakeTransport, HELLO } from "../lib/connection/testing";
import { sessionStore } from "../lib/tcserver/store";
import { workspaceStore } from "../lib/tcserver/workspaces";
import { setWorkOn, workSwitch } from "../lib/workSwitch";
import { joinActivity } from "./ports/features";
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

it("joins the box master and Mac project through the frame's actual providers, then leaves Git available with Work off", async () => {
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
  const grant = {
    id: "grant", workHost: "box", workWorkspaceId: job.id, workName: job.name, workSector: job.sector,
    codeHost: "mac", codeWorkspaceId: code.id, codeName: code.name, codeLinkId: null, madeAt: 1,
  };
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
  setWorkOn("box", true);
  const { result, unmount } = renderHook(useFeatures);
  await waitFor(() => {
    expect(result.current.catalog).toBeTruthy();
    expect(result.current.activity).toBeTruthy();
  });
  for (const transport of [box, mac]) {
    expect(transport.pendingMethods()).toEqual(["work.links.list"]);
    transport.requests[0].resolve({ links: [grant] });
  }
  // The loader silently falls back on a missing entry or a rejected slot.
  // Exercise the shipped glob, including the entries added after the pilot.
  await waitFor(() => {
    expect(result.current.catalogSync).toBeTruthy();
    expect(result.current.results).toBeTruthy();
    expect(Object.keys(result.current.slots).sort()).toEqual([
      "awayHistory", "chatPicker", "favorites", "footer", "overview",
      "pages", "returnControls", "search", "settings", "sidebar",
    ]);
  }, { timeout: 10000 });
  const catalog = () => result.current.catalog!.getSnapshot();
  await waitFor(() => expect(catalog().links).toMatchObject([{ id: grant.id, sourceHost: "box" }]));
  expect(result.current.catalogSnapshot).toBe(catalog());
  expect(result.current.activitySnapshot).toBe(result.current.activity!.getSnapshot());
  const joined = joinActivity(catalog(), result.current.activity!.getSnapshot());
  expect(joined).toHaveLength(2);
  expect(joined.find(({ row }) => row.ref.sessionId === child.id)).toMatchObject({
    row: {
      ref: { host: "mac", sessionId: child.id },
      master: { host: "box", sessionId: master.id },
      linkFrom: child.linkFrom,
      workspace: { host: "mac", workspaceId: code.id },
    },
    workspace: { copies: [{ host: "mac", workspaceId: code.id }] },
    project: { copies: [{ host: "mac", workspaceId: code.id, projectId: project.id }] },
  });
  act(() => setWorkOn("box", false));
  expect(result.current.catalogSnapshot).toBe(catalog());
  expect(catalog().workspaces).toMatchObject([{ copies: [{ host: "mac", workspaceId: code.id }] }]);
  expect(result.current.catalog!.resolveTarget({ host: "mac", workspaceId: code.id })).toMatchObject({ status: "ready", environmentId: "local" });
  unmount();
  expect(box.pendingMethods()).toEqual(["work.links.list"]);
  expect(mac.pendingMethods()).toEqual(["work.links.list"]);
});
