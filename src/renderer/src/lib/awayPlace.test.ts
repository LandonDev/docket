import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AwayPlaceRow } from "@shared/contract-away";
import { awayPlace, awaySpaces, onAwayPlace, resetAwayPlaceForTest, showAwayPlaces, watchAwayPlace } from "./awayPlace";
import { registry } from "./connection/registry";
import type { ServerPush } from "./tcserver/types";
import { WORK_CHATS, workspaceStore } from "./tcserver/workspaces";
import { setWorkOn, workSwitch } from "./workSwitch";
import { projectStore } from "../stores/project";

const row = (id: string, path: string, environmentId = "env_mac", name = id) => ({ id, path, environmentId, name, createdAt: 1 });

/** A host that answers `away.get` with `places` as `places` holds, and lets the test push and open. */
function host(environmentId: string, places: AwayPlaceRow[] | undefined) {
  let push: (p: ServerPush) => void = () => {};
  let open: () => void = () => {};
  const held = { places };
  const request = vi.fn(async (_method: string, _params: { places: true }) => ({ state: { enabled: false, at: 0, by: "" }, decided: { since: 0, threads: [] }, places: held.places }));
  const link = { environmentId, connected: true, request, onPush: (l: (p: ServerPush) => void) => ((push = l), () => {}), onOpen: (l: () => void) => ((open = l), () => {}) };
  return { link, request, held, push: (p: unknown) => push(p as ServerPush), open: () => open() };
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
  workSwitch.reset();
  at("~");
});
afterEach(() => {
  vi.restoreAllMocks();
  resetAwayPlaceForTest();
  workSwitch.reset();
});

describe("the workspaces Away can name, and the one in front", () => {
  it("is Chats or Work chats by their own keys; Work chats is listed only where some computer has Work", () => {
    wire();
    catalog([]);
    watchAwayPlace();
    expect(awayPlace()).toEqual({ key: "chats", label: "Chats" });
    expect(awaySpaces()).toEqual([{ key: "chats", label: "Chats" }]);
    setWorkOn(registry.primaryEnvironmentId, true);
    expect(awaySpaces()).toEqual([{ key: "chats", label: "Chats" }, { key: "workChats", label: "Work chats" }]);
    at(WORK_CHATS);
    expect(awayPlace()).toEqual({ key: "workChats", label: "Work chats" });
  });

  it("names a workspace by the key its own computer answers, with no switch until it has", async () => {
    const mac = host("env_mac", [{ workspaceId: "w1", key: "code:env_mac:w1", name: "Atlas" }]);
    wire(mac);
    catalog([row("w1", "/repos/atlas", "env_mac", "Atlas")]);
    at("/repos/atlas");
    watchAwayPlace();
    expect(awayPlace()).toEqual({ key: null, label: "Atlas" });
    await vi.waitFor(() => expect(awayPlace()).toEqual({ key: "code:env_mac:w1", label: "Atlas" }));
    expect(mac.request).toHaveBeenLastCalledWith("away.get", { places: true });
    expect(awaySpaces()).toEqual([{ key: "code:env_mac:w1", label: "Atlas" }, { key: "chats", label: "Chats" }]);
  });

  it("says the JOB for a repo linked to one: the key and the name are the job's, never the repo's", async () => {
    const box = host("env_box", [
      { workspaceId: "w9", key: "job:studio", name: "Studio" },
      { workspaceId: "w8", key: "job:studio", name: "Studio" },
      { workspaceId: "j1", key: "job:studio", name: "Studio" },
    ]);
    wire(box);
    catalog([row("w9", "/repos/site", "env_box", "Site"), row("w8", "/repos/cart", "env_box", "Cart"), row("j1", "/work/studio", "env_box", "Studio")]);
    at("/repos/site");
    watchAwayPlace();
    await vi.waitFor(() => expect(awayPlace()).toEqual({ key: "job:studio", label: "Studio" }));
    // The job and its two repos are one workspace to Away: one row in the list.
    expect(awaySpaces()).toEqual([{ key: "job:studio", label: "Studio" }, { key: "chats", label: "Chats" }]);
    at("/repos/cart");
    expect(awayPlace()).toEqual({ key: "job:studio", label: "Studio" });
  });

  it("asks a computer again when its links or its workspaces change, and moves to the new key at once", async () => {
    const mac = host("env_mac", [{ workspaceId: "w1", key: "code:env_mac:w1", name: "Atlas" }]);
    wire(mac);
    catalog([row("w1", "/repos/atlas", "env_mac", "Atlas")]);
    at("/repos/atlas");
    watchAwayPlace();
    await vi.waitFor(() => expect(awayPlace().key).toBe("code:env_mac:w1"));
    const heard = vi.fn();
    onAwayPlace(heard);
    mac.held.places = [{ workspaceId: "w1", key: "job:studio", name: "Studio" }];
    mac.push({ push: "work.links", links: [] });
    await vi.waitFor(() => expect(awayPlace()).toEqual({ key: "job:studio", label: "Studio" }));
    expect(heard).toHaveBeenCalled();
    const asked = mac.request.mock.calls.length;
    mac.push({ push: "workspaces", workspaces: [] });
    await vi.waitFor(() => expect(mac.request.mock.calls.length).toBe(asked + 1));
    // another push is no reason to ask
    mac.push({ push: "away" });
    expect(mac.request.mock.calls.length).toBe(asked + 1);
  });

  it("gives no switch to a folder no row names, a computer one release behind, one that refuses, and a window's own name for this computer", async () => {
    const old = host("env_old", undefined);
    const down = host("env_down", []);
    down.request.mockRejectedValue(new Error("link down"));
    const odd = host("env_odd", [{ workspaceId: "w3", key: "code:local:w3", name: "Odd" }]);
    wire(old, down, odd);
    catalog([row("w1", "/repos/atlas", "env_old", "Atlas"), row("w2", "/repos/site", "env_down", "Site"), row("w3", "/repos/odd", "env_odd", "Odd")]);
    watchAwayPlace();
    await vi.waitFor(() => expect(odd.request).toHaveBeenCalled());
    await Promise.resolve();
    at("/nowhere");
    expect(awayPlace()).toEqual({ key: null, label: "" });
    for (const [path, label] of [["/repos/atlas", "Atlas"], ["/repos/site", "Site"], ["/repos/odd", "Odd"]]) {
      at(path);
      expect(awayPlace()).toEqual({ key: null, label });
    }
    expect(awaySpaces()).toEqual([{ key: "chats", label: "Chats" }]);
  });

  it("takes a layout's word over the rail's, never a window's own name for this computer", () => {
    wire();
    catalog([]);
    watchAwayPlace();
    const heard = vi.fn();
    onAwayPlace(heard);
    const spaces = [{ key: "chats", label: "Chats" }, { key: "job:studio", label: "Studio" }, { key: "code:local:w1", label: "Atlas" }];
    showAwayPlaces({ front: spaces[1], spaces });
    expect(awayPlace()).toEqual({ key: "job:studio", label: "Studio" });
    expect(awaySpaces()).toEqual(spaces.slice(0, 2));
    expect(heard).toHaveBeenCalledTimes(1);
    // the same again is no change: the list keeps its identity, so nothing re-renders
    const before = awaySpaces();
    showAwayPlaces({ front: { ...spaces[1] }, spaces: spaces.map((space) => ({ ...space })) });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(awaySpaces()).toBe(before);
    showAwayPlaces({ front: spaces[2], spaces });
    expect(awayPlace()).toEqual({ key: null, label: "Atlas" });
    showAwayPlaces(null);
    expect(awayPlace()).toEqual({ key: "chats", label: "Chats" });
  });
});
