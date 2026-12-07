import { describe, expect, it, vi } from "vitest";
import { openFromTray, type TrayOpenDeps } from "./trayOpen";

const deps = (over: Partial<TrayOpenDeps> = {}): TrayOpenDeps & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    ready: async () => void calls.push("ready"),
    has: () => true,
    hostKey: (hostId) => (hostId === "env_box" ? "box" : undefined),
    provisional: (id, key) => void calls.push(`provisional ${id} on ${key}`),
    open: (id) => void calls.push(`open ${id}`),
    ...over,
  };
};

describe("openFromTray", () => {
  it("opens a thread the window already holds, once its own list is in", async () => {
    const d = deps();
    await openFromTray("m1", "env_box", d);
    expect(d.calls).toEqual(["ready", "open m1"]);
  });

  it("holds a tab on the master's host when that host has not listed it yet", async () => {
    const d = deps({ has: () => false });
    await openFromTray("m1", "env_box", d);
    expect(d.calls).toEqual(["ready", "provisional m1 on box", "open m1"]);
  });

  it("holds the tab under the host's own id when the window has not heard of the host yet", async () => {
    const d = deps({ has: () => false });
    await openFromTray("m1", "env_late", d);
    expect(d.calls).toEqual(["ready", "provisional m1 on env_late", "open m1"]);
  });

  it("opens as any id does when the press names no host", async () => {
    const provisional = vi.fn();
    const d = deps({ has: () => false, provisional });
    await openFromTray("m1", "", d);
    expect(provisional).not.toHaveBeenCalled();
    expect(d.calls).toEqual(["ready", "open m1"]);
  });
});
