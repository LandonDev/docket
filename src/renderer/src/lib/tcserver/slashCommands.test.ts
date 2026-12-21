import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Link } from "./store";
import type { ServerPush, SlashCommand } from "./types";
import { COMMANDS_STALE_MS, commandKey, slashCommandStore } from "./slashCommands";

const cmd = (name: string, over: Partial<SlashCommand> = {}): SlashCommand => ({
  name,
  description: "",
  source: "skill",
  scope: "user",
  ...over,
});

class FakeLink implements Link {
  environmentId = "local";
  profile = "local" as const;
  connected = true;
  calls: { method: string; params: unknown }[] = [];
  lists = new Map<string, SlashCommand[]>();
  fail = false;
  private openListeners = new Set<() => void>();
  request<T>(method: string, params?: unknown): Promise<T> {
    this.calls.push({ method, params });
    if (this.fail) return Promise.reject(new Error("down"));
    const { provider, cwd } = params as { provider: string; cwd: string };
    return Promise.resolve((this.lists.get(commandKey("local", provider, cwd)) ?? []) as T);
  }
  onPush(_l: (push: ServerPush) => void) {
    return () => {};
  }
  onOpen(l: () => void) {
    this.openListeners.add(l);
    return () => this.openListeners.delete(l);
  }
  onClose() {
    return () => {};
  }
  open() {
    for (const l of this.openListeners) l();
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("slashCommandStore", () => {
  let link: FakeLink;
  beforeEach(() => {
    link = new FakeLink();
    link.lists.set("local|claude:/repo", [cmd("review")]);
    link.lists.set("local|codex:/repo", [cmd("ship", { source: "prompt" })]);
    slashCommandStore.attach(link);
  });
  afterEach(() => {
    slashCommandStore.reset();
    vi.useRealTimers();
  });

  it("keys entries by provider and cwd", async () => {
    await slashCommandStore.refresh("local", "claude", "/repo");
    await slashCommandStore.refresh("local", "codex", "/repo");
    expect(slashCommandStore.peek("local", "claude", "/repo")?.map((c) => c.name)).toEqual(["review"]);
    expect(slashCommandStore.peek("local", "codex", "/repo")?.map((c) => c.name)).toEqual(["ship"]);
    expect(slashCommandStore.peek("local", "claude", "/other")).toBeUndefined();
    expect(link.calls.map((c) => c.params)).toEqual([
      { provider: "claude", cwd: "/repo" },
      { provider: "codex", cwd: "/repo" },
    ]);
  });

  it("shares one request between concurrent refreshes", async () => {
    const a = slashCommandStore.refresh("local", "claude", "/repo");
    const b = slashCommandStore.refresh("local", "claude", "/repo");
    expect(a).toBe(b);
    await a;
    expect(link.calls).toHaveLength(1);
  });

  it("turns a failed list into an empty one, marked failed", async () => {
    link.fail = true;
    await expect(slashCommandStore.refresh("local", "claude", "/repo")).resolves.toEqual([]);
    expect(slashCommandStore.peek("local", "claude", "/repo")).toEqual([]);
    expect(slashCommandStore.getSnapshot().get(commandKey("local", "claude", "/repo"))?.failed).toBe(true);
    link.fail = false;
    const again = slashCommandStore.refresh("local", "claude", "/repo");
    // While it is asked again the failure is gone: the menu reads Loading…, never the old failure first.
    expect(slashCommandStore.getSnapshot().has(commandKey("local", "claude", "/repo"))).toBe(false);
    await again;
    expect(slashCommandStore.getSnapshot().get(commandKey("local", "claude", "/repo"))?.failed).toBeFalsy();
  });

  it("a host with no link is a failed entry, not a load that never ends", async () => {
    await expect(slashCommandStore.refresh("elsewhere", "claude", "/repo")).resolves.toEqual([]);
    expect(slashCommandStore.getSnapshot().get(commandKey("elsewhere", "claude", "/repo"))?.failed).toBe(true);
  });

  it("is stale before the first load and again after the server's TTL", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    expect(slashCommandStore.isStale("local", "claude", "/repo")).toBe(true);
    await slashCommandStore.refresh("local", "claude", "/repo");
    expect(slashCommandStore.isStale("local", "claude", "/repo")).toBe(false);
    vi.setSystemTime(1_000_000 + COMMANDS_STALE_MS - 1);
    expect(slashCommandStore.isStale("local", "claude", "/repo")).toBe(false);
    vi.setSystemTime(1_000_000 + COMMANDS_STALE_MS);
    expect(slashCommandStore.isStale("local", "claude", "/repo")).toBe(true);
  });

  it("a failed list is stale at once, so the next open asks again", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    await slashCommandStore.refresh("elsewhere", "claude", "/repo");
    expect(slashCommandStore.getSnapshot().get(commandKey("elsewhere", "claude", "/repo"))?.failed).toBe(true);
    expect(slashCommandStore.isStale("elsewhere", "claude", "/repo")).toBe(true);
  });

  it("keeps fresh lists across a quick reconnect and re-reads stale or failed ones", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    await slashCommandStore.refresh("local", "claude", "/repo");
    await slashCommandStore.refresh("local", "codex", "/repo");
    expect(link.calls).toHaveLength(2);
    // Quick reconnect inside COMMANDS_STALE_MS: fresh lists are not redundantly re-fetched.
    link.lists.set("local|claude:/repo", [cmd("review"), cmd("deploy")]);
    link.open();
    await tick();
    expect(link.calls).toHaveLength(2);
    // Past COMMANDS_STALE_MS: reopening re-reads every stale list.
    vi.setSystemTime(1_000_000 + COMMANDS_STALE_MS);
    link.open();
    await tick();
    expect(link.calls).toHaveLength(4);
    expect(slashCommandStore.peek("local", "claude", "/repo")?.map((c) => c.name)).toEqual([
      "review",
      "deploy",
    ]);
    // A failed entry is always stale and re-reads even on an immediate reconnect.
    link.request = () => Promise.reject(new Error("offline"));
    await slashCommandStore.refresh("local", "claude", "/failed");
    expect(slashCommandStore.getSnapshot().get(commandKey("local", "claude", "/failed"))?.failed).toBe(true);
    let retried = 0;
    link.request = <T,>(method: string, params?: unknown) => {
      retried++;
      link.calls.push({ method, params });
      return Promise.resolve([cmd("recovered")] as T);
    };
    link.open();
    await tick();
    expect(retried).toBe(1);
    expect(slashCommandStore.peek("local", "claude", "/failed")?.map((c) => c.name)).toEqual(["recovered"]);
  });

  it("notifies subscribers with a new snapshot", async () => {
    const seen: number[] = [];
    const off = slashCommandStore.subscribe(() => seen.push(slashCommandStore.getSnapshot().size));
    await slashCommandStore.refresh("local", "claude", "/repo");
    off();
    await slashCommandStore.refresh("local", "codex", "/repo");
    expect(seen).toEqual([1]);
  });

  it("forget drops one host's cached commands on build change while keeping its link attached", async () => {
    await slashCommandStore.refresh("local", "claude", "/repo");
    expect(slashCommandStore.peek("local", "claude", "/repo")?.map((c) => c.name)).toEqual(["review"]);
    link.lists.set("local|claude:/repo", [cmd("review"), cmd("new-in-upgrade")]);
    slashCommandStore.forget("local");
    expect(slashCommandStore.peek("local", "claude", "/repo")).toBeUndefined();
    expect(slashCommandStore.isStale("local", "claude", "/repo")).toBe(true);
    await slashCommandStore.refresh("local", "claude", "/repo");
    expect(slashCommandStore.peek("local", "claude", "/repo")?.map((c) => c.name)).toEqual(["review", "new-in-upgrade"]);
  });
});
