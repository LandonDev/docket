import { describe, expect, it } from "vitest";
import type { Server, ServerLive } from "@shared/contract-servers";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { addressOf, groupRows, placed, renumber, rowState } from "./rows";

const state = new FakeServers({ state: sampleServers() }).state();
const live = (patch: Partial<ServerLive>): ServerLive => ({ serverId: "a", state: "idle", error: null, latencyMs: null, since: 0, ...patch });
const names = (query = ""): string[] => groupRows(state, query).map((g) => `${g.group?.name ?? "none"}: ${g.servers.map((s) => s.name).join(" ")}`);

describe("the list's rows", () => {
  it("stand in his groups, the ones in no group last", () => {
    expect(names()).toEqual(["Production: web-1 db-1", "Testing: staging", "none: nas"]);
  });
  it("are found by name, address, login or group, every word of it", () => {
    expect(names("WEB")).toEqual(["Production: web-1"]);
    expect(names("203.0.113.11")).toEqual(["Production: db-1"]);
    expect(names("deploy test")).toEqual(["Testing: staging"]);
    expect(names("deploy prod")).toEqual([]);
  });
  it("keep a group that is empty, and put a server of a group that is gone in none", () => {
    const servers = state.servers.map((s): Server => (s.groupId === "group_b" ? { ...s, groupId: "gone" } : s));
    expect(groupRows({ groups: state.groups, servers }).map((g) => g.servers.length)).toEqual([2, 0, 2]);
  });
  it("say the one word that matters more than the address", () => {
    const failed = (code: string): ServerLive => live({ state: "failed", error: { code, words: "" } });
    expect(rowState(undefined, false)).toEqual({ mark: null, word: null });
    expect(rowState(live({ state: "ready" }), false)).toEqual({ mark: "open", word: null });
    expect(rowState(live({ state: "ready" }), true).mark).toBe("needs-you");
    expect(rowState(failed("host-key-changed"), false)).toEqual({ mark: "needs-you", word: "Key changed" });
    expect(rowState(failed("wrong-login"), false).word).toBe("Can't sign in");
    expect(rowState(failed("timed-out"), false).word).toBe("Offline");
  });
  it("move with the fewest rows written", () => {
    const rows = ["a", "b", "c", "d"].map((id, i) => ({ id, position: i * 2 }));
    expect(renumber(rows, placed(["a", "b", "c", "d"], "c", "b", false))).toEqual([{ id: "c", position: 2 }, { id: "b", position: 4 }]);
    expect(renumber(rows, ["a", "b", "c", "d"])).toEqual([]);
    const level = ["a", "b", "c"].map((id) => ({ id, position: 0 }));
    expect(renumber(level, ["b", "a", "c"])).toEqual([{ id: "a", position: 1 }, { id: "c", position: 2 }]);
    expect(placed(["a", "b"], "x", "a", true)).toEqual(["a", "x", "b"]);
  });
  it("write an address as he would", () => {
    expect(addressOf({ user: "root", host: "10.0.0.1", port: 22 })).toBe("root@10.0.0.1");
    expect(addressOf({ user: "root", host: "fe80::1", port: 2222 })).toBe("root@[fe80::1]:2222");
  });
});
