import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awayPlace, onAwayPlace, resetAwayPlaceForTest, showAwayPlace, watchAwayPlace } from "./awayPlace";
import { registry } from "./connection/registry";
import type { ServerPush } from "./tcserver/types";
import { WORK_CHATS, workspaceStore } from "./tcserver/workspaces";
import { projectStore } from "../stores/project";

const row = (id: string, path: string, environmentId = "env_mac", name = id) => ({ id, path, environmentId, name, createdAt: 1 });

/** A host that answers `away.get` for a workspace with the key `keys` holds, and lets the test push and open. */
function host(environmentId: string, keys: Record<string, string | null | undefined>) {
  let push: (p: ServerPush) => void = () => {};
  let open: () => void = () => {};
  const request = vi.fn(async (_method: string, params: { workspaceId: string }) => ({ state: { enabled: false, at: 0, by: "" }, decided: { since: 0, threads: [] }, key: keys[params.workspaceId] }));
  const link = { environmentId, connected: true, request, onPush: (l: (p: ServerPush) => void) => ((push = l), () => {}), onOpen: (l: () => void) => ((open = l), () => {}) };
  return { link, request, keys, push: (p: unknown) => push(p as ServerPush), open: () => open() };
}

function wire(...hosts: ReturnType<typeof host>[]) {
  const byId = new Map(hosts.map((h) => [h.link.environmentId, h]));
  vi.spyOn(registry, "holds").mockImplementation((id) => byId.has(id));
  vi.spyOn(registry, "linkOf").mockImplementation((id) => byId.get(id)!.link as never);
  vi.spyOn(registry, "onLink").mockImplementation((listener) => {
    for (const h of hosts) listener(h.link as never, "added");
    return () => {};
  });
}

const catalog = (workspaces: ReturnType<typeof row>[]) => vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ loaded: true, workspaces } as never);
const at = (projectCwd: string) => projectStore.setState({ projectCwd });

beforeEach(() => {
  resetAwayPlaceForTest();
  at("~");
});
afterEach(() => {
  vi.restoreAllMocks();
  resetAwayPlaceForTest();
});

describe("the workspace in front", () => {
  it("is Chats or Work chats by their own keys, with no host asked", () => {
    const mac = host("env_mac", {});
    wire(mac);
    catalog([]);
    watchAwayPlace();
    expect(awayPlace()).toEqual({ key: "chats", label: "Chats" });
    at(WORK_CHATS);
    expect(awayPlace()).toEqual({ key: "workChats", label: "Work chats" });
    expect(mac.request).not.toHaveBeenCalled();
  });

  it("is the selected workspace by the key its own computer answers, held until it has", async () => {
    const mac = host("env_mac", { w1: "code:env_mac:w1" });
    const box = host("env_box", { w9: "job:studio" });
    wire(mac, box);
    catalog([row("w1", "/repos/atlas", "env_mac", "Atlas"), row("w9", "/repos/site", "env_box", "Site")]);
    watchAwayPlace();
    at("/repos/atlas");
    expect(awayPlace()).toEqual({ key: null, label: "Atlas" });
    await vi.waitFor(() => expect(awayPlace()).toEqual({ key: "code:env_mac:w1", label: "Atlas" }));
    expect(mac.request).toHaveBeenLastCalledWith("away.get", { workspaceId: "w1" });
    // a repo on another computer, linked to a job there: that computer says the job's key
    at("/repos/site");
    await vi.waitFor(() => expect(awayPlace()).toEqual({ key: "job:studio", label: "Site" }));
    expect(box.request).toHaveBeenLastCalledWith("away.get", { workspaceId: "w9" });
  });

  it("asks again when its computer's links change, and moves to the new key at once", async () => {
    const mac = host("env_mac", { w1: "code:env_mac:w1" });
    wire(mac);
    catalog([row("w1", "/repos/atlas")]);
    watchAwayPlace();
    at("/repos/atlas");
    await vi.waitFor(() => expect(awayPlace().key).toBe("code:env_mac:w1"));
    const heard = vi.fn();
    onAwayPlace(heard);
    mac.keys.w1 = "job:studio";
    mac.push({ push: "work.links", links: [] });
    await vi.waitFor(() => expect(awayPlace().key).toBe("job:studio"));
    expect(heard).toHaveBeenCalled();
    // another push is no reason to ask
    const asked = mac.request.mock.calls.length;
    mac.push({ push: "away" });
    expect(mac.request.mock.calls.length).toBe(asked);
  });

  it("holds the control for a folder no row names, a computer that answers no key, and one that refuses", async () => {
    const old = host("env_old", { w1: undefined });
    const down = host("env_down", {});
    down.request.mockRejectedValue(new Error("link down"));
    wire(old, down);
    catalog([row("w1", "/repos/atlas", "env_old", "Atlas"), row("w2", "/repos/site", "env_down", "Site")]);
    watchAwayPlace();
    at("/nowhere");
    expect(awayPlace()).toEqual({ key: null, label: "" });
    at("/repos/atlas");
    await vi.waitFor(() => expect(old.request).toHaveBeenCalled());
    await Promise.resolve();
    expect(awayPlace()).toEqual({ key: null, label: "Atlas" });
    at("/repos/site");
    await vi.waitFor(() => expect(down.request).toHaveBeenCalled());
    await Promise.resolve();
    expect(awayPlace()).toEqual({ key: null, label: "Site" });
  });

  it("takes a layout's word over the rail's place, never a window's own name for this computer", () => {
    wire(host("env_mac", {}));
    catalog([]);
    watchAwayPlace();
    const heard = vi.fn();
    onAwayPlace(heard);
    showAwayPlace({ key: "job:studio", label: "Studio" });
    expect(awayPlace()).toEqual({ key: "job:studio", label: "Studio" });
    expect(heard).toHaveBeenCalledTimes(1);
    showAwayPlace({ key: "job:studio", label: "Studio" });
    expect(heard).toHaveBeenCalledTimes(1);
    showAwayPlace({ key: "code:local:w1", label: "Atlas" });
    expect(awayPlace()).toEqual({ key: null, label: "Atlas" });
    showAwayPlace(null);
    expect(awayPlace()).toEqual({ key: "chats", label: "Chats" });
  });
});
