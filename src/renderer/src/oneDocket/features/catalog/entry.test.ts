import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConvexReactClient } from "convex/react";
import { registry, IDLE_STATUS } from "../../../lib/connection";
import { FakeTransport, flush, HELLO } from "../../../lib/connection/testing";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { setWorkOn, workSwitch } from "../../../lib/workSwitch";
import { resetLifeos, setLifeosSession, setLifeosStatus } from "../../../work/shell/lifeos";
import entry from "./entry";

const code = { id: "r", name: "Code", git: true, path: "/repo", createdAt: 1 };
const job = { ...code, id: "j", name: "Job", kind: "work", sector: "purdue" };
const link = {
  id: "l",
  workHost: "box",
  workWorkspaceId: "j",
  workName: "Job",
  workSector: "purdue",
  codeHost: "mac",
  codeWorkspaceId: "r",
  codeName: "Code",
  codeLinkId: null,
  madeAt: 1,
};
const stores: ReturnType<typeof entry.connect>[] = [];

function addHost(id: string): FakeTransport {
  const link = registry.add({ id, name: id, routes: [], credentialRef: null }, { paused: true });
  const transport = new FakeTransport("ws://test", "local");
  transport.answerHello();
  link.setSession(transport.asTransport());
  return transport;
}
function setup(contract = 1): { box: FakeTransport; mac: FakeTransport } {
  const box = addHost("box");
  const mac = addHost("local");
  vi.spyOn(registry, "statusOf").mockImplementation((id) => ({
    ...IDLE_STATUS,
    transport: registry.link(id)?.connected ? "open" : "offline",
    lastHello: { ...HELLO, contract, environmentId: id === "local" ? "mac" : id },
  }));
  workspaceStore.hydrate([
    { environmentId: "box", workspaces: [job], projects: [] },
    { environmentId: "local", workspaces: [code], projects: [] },
  ]);
  return { box, mac };
}
function connect(): ReturnType<typeof entry.connect> {
  const store = entry.connect();
  stores.push(store);
  return store;
}
afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
  vi.restoreAllMocks();
  resetLifeos();
  workSwitch.reset();
  workspaceStore.reset();
  for (const id of registry.environments().map((e) => e.id)) registry.remove(id);
});

describe("the frame's lazy catalog provider", () => {
  it("has no traffic before connect or in Code alone, tracks native lists, and detaches on disposal", async () => {
    const { box, mac } = setup();
    expect(entry).toMatchObject({ version: 1, id: "catalog" });
    expect(box.requests).toHaveLength(0);
    const store = connect();
    const before = store.getSnapshot();
    expect(store.getSnapshot()).toBe(before);
    expect(before.workspaces).toHaveLength(1);
    expect(store.resolveTarget({ host: "mac", workspaceId: "r" })).toEqual({
      status: "ready",
      host: "mac",
      workspaceId: "r",
      environmentId: "local",
    });
    expect(mac.requests).toHaveLength(0);
    const changed = vi.fn();
    const off = store.subscribe(changed);
    workspaceStore.hydrate([
      {
        environmentId: "local",
        workspaces: [{ ...code, name: "Renamed" }],
        projects: [{ id: "p", name: "Native", workspaceId: "r", createdAt: 2, cwd: "/repo", branch: null, mode: "local", archived: false }],
      },
    ]);
    expect(store.getSnapshot().workspaces[0].label).toBe("Renamed");
    expect(store.getSnapshot().projects[0].copies[0].host).toBe("mac");
    expect(changed).toHaveBeenCalledOnce();
    off();
    setWorkOn("box", true);
    expect(changed).toHaveBeenCalledOnce();
    expect(box.pendingMethods()).toEqual(["work.links.list"]);
    const last = store.getSnapshot();
    store.dispose();
    box.requests[0].resolve({ links: [link] });
    box.deliver({ push: "work.links", links: [link] });
    setWorkOn("box", false);
    workspaceStore.reset();
    await flush();
    expect(store.getSnapshot()).toBe(last);
  });
  it("keeps an unreached copy stale and gives an owner unlink priority over pushes and pending reads", async () => {
    const { box, mac } = setup();
    setWorkOn("box", true);
    const store = connect();
    mac.requests[0].resolve({ links: [link], unreached: [{ host: "box", name: "Box", why: "down" }] });
    await flush();
    expect(store.getSnapshot().links).toMatchObject([{ sourceHost: "mac", state: "stale" }]);
    box.deliver({ push: "work.links", links: [link] });
    expect(store.getSnapshot().links).toMatchObject([{ sourceHost: "box", state: "online" }]);
    expect(store.getSnapshot().workspaces).toHaveLength(1);
    box.deliver({ push: "work.links", links: [] });
    box.requests[0].resolve({ links: [link] });
    mac.deliver({ push: "work.links", links: [link] });
    await flush();
    expect(store.getSnapshot().links).toEqual([]);
    expect(store.getSnapshot().workspaces).toHaveLength(2);
    setWorkOn("box", false);
    expect(store.getSnapshot().workspaces.map((w) => w.label)).toEqual(["Code"]);
  });
  it("retains offline addresses, rereads on reopen and falls back on an older or malformed answer", async () => {
    const { box, mac } = setup();
    setWorkOn("box", true);
    const store = connect();
    box.requests[0].reject(new Error("unknown method"));
    mac.requests[0].resolve({ links: [{}] });
    await flush();
    expect(store.getSnapshot().hosts.map((h) => h.linksState)).toEqual(["unsupported", "unsupported"]);
    expect(store.getSnapshot().links).toEqual([]);
    expect(store.resolveTarget({ host: "mac", workspaceId: "r" }).status).toBe("ready");
    box.drop();
    expect(store.resolveTarget({ host: "box", workspaceId: "j" }).status).toBe("offline");
    const next = new FakeTransport("ws://test", "local");
    next.answerHello();
    registry.linkOf("box").setSession(next.asTransport());
    expect(next.pendingMethods()).toEqual(["work.links.list"]);
    next.requests[0].resolve({ links: [link] });
    await flush();
    expect(store.getSnapshot().workspaces[0].repoKeys).toEqual([["repoLocal", "mac", "r"]]);
    expect(store.resolveTarget({ host: "box", workspaceId: "j" }).status).toBe("ready");
  });
  it("leaves an unsupported protocol on its native path", () => {
    setup(0);
    const store = connect();
    expect(store.resolveTarget({ host: "mac", workspaceId: "r" }).status).toBe("unsupported");
  });
  it("subscribes only to a sector client already in use and drops old account data", async () => {
    const { box } = setup();
    setWorkOn("box", true);
    const store = connect();
    let rows = [
      { _id: "card", name: "Project", sector: "purdue" },
      { _id: "no", name: "Elsewhere", sector: "other" },
    ];
    let publish: (() => void) | undefined;
    const off = vi.fn();
    const client = {
      watchQuery: vi.fn(() => ({
        localQueryResult: () => rows,
        onUpdate: (fn: () => void) => {
          publish = fn;
          return off;
        },
      })),
      close: vi.fn(),
    } as unknown as ConvexReactClient;
    setLifeosStatus("box", { lifeos: { state: "connected", ownerId: "a", since: 1 }, keys: [] });
    setLifeosSession({ environmentId: "box", sector: null, state: "connected", client });
    await flush();
    expect(client.watchQuery).not.toHaveBeenCalled();
    setLifeosSession({ environmentId: "box", sector: "purdue", state: "connected", client });
    await vi.waitFor(() => expect(store.getSnapshot().projects).toHaveLength(1));
    expect(store.getSnapshot().projects[0]).toMatchObject({ key: ["lifeos", "a", "purdue", "card"], copies: [] });
    rows = [{ ...rows[0], name: "Changed" }];
    publish?.();
    expect(store.getSnapshot().projects[0].label).toBe("Changed");
    setLifeosStatus("box", { lifeos: { state: "connected", ownerId: "b", since: 2 }, keys: [] });
    expect(off).toHaveBeenCalledOnce();
    publish?.(); // queued on the first account
    expect(store.getSnapshot().projects).toEqual([]);
    expect(box.pendingMethods()).toEqual(["work.links.list"]);
  });
  it("accepts a box view, ignores an older revision and returns to the native list on reset", () => {
    setup();
    const store = connect();
    const shared = { version: 1 as const, revision: 4, workspaces: [], projects: [], aliases: [] };
    store.setShared(shared);
    const last = store.getSnapshot();
    expect(last.revision).toBe(4);
    store.setShared({ ...shared, revision: 3 });
    expect(store.getSnapshot()).toBe(last);
    store.setShared(null);
    expect(store.getSnapshot().revision).toBeNull();
  });
});
