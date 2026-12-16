import { afterEach, describe, expect, it, vi } from "vitest";

/** An open from anywhere of a Work subagent: its thread's pane first, then the subagent shown there; any other child as today. */

const rule = vi.hoisted(() => ({ roots: new Map<string, string>() }));
vi.mock("../surfaces/chunks", () => ({ workCanvasChunk: { load: async () => ({ workChildRoot: (id: string) => rule.roots.get(id) ?? null }) } }));

import { sessionStore } from "./tcserver/store";
import { subagentPort } from "./subagentPort";
import { bringThreadForward, openWorkChild } from "./openWorkChild";

const row = (id: string, over: Record<string, unknown>) =>
  sessionStore.adopt({ id, parentId: null, environmentId: "box", status: "idle", archived: false, workspaceId: "w1", projectId: null, title: id, createdAt: 0, updatedAt: 0, ...over } as never);

afterEach(() => {
  subagentPort.closeSubagent("root");
  rule.roots.clear();
});

describe("openWorkChild", () => {
  it("opens a Work child's thread first, then shows the child in its chat place", async () => {
    row("kid", { parentId: "root", scope: "work" });
    rule.roots.set("kid", "root");
    const order: string[] = [];
    const openRoot = vi.fn(async (id: string) => void order.push(`open ${id} shown ${subagentPort.shownOf("root")?.id ?? "none"}`));
    expect(await openWorkChild("kid", openRoot)).toBe(true);
    expect(order).toEqual(["open root shown none"]);
    expect(subagentPort.shownOf("root")).toMatchObject({ id: "kid", environmentId: "box" });
  });

  it("does not reopen a child after a newer frame choice while its canvas or parent loads", async () => {
    row("kid", { parentId: "root", scope: "work" });
    rule.roots.set("kid", "root");
    let current = false;
    const open = vi.fn(() => { current = false; });
    await openWorkChild("kid", open, () => current);
    expect(open).not.toHaveBeenCalled();
    current = true;
    await openWorkChild("kid", open, () => current);
    expect(open).toHaveBeenCalledOnce();
    expect(subagentPort.shownOf("root")).toBeNull();
  });

  it("leaves a code child, a root thread, a child the rule does not place and one the store has not listed to today's path", async () => {
    row("codeKid", { parentId: "code" });
    row("lone", { scope: "work" });
    row("orphan", { parentId: "gone", scope: "work" });
    const openRoot = vi.fn();
    for (const id of ["codeKid", "lone", "orphan", "unknown"]) expect(await openWorkChild(id, openRoot)).toBe(false);
    expect(openRoot).not.toHaveBeenCalled();
  });

  it("brings a thread forward over the subagent shown in its chat place, and leaves one with none as it is", () => {
    subagentPort.openSubagent("root", { id: "kid", environmentId: "box" }, {});
    bringThreadForward("kid");
    expect(subagentPort.shownOf("root")?.id).toBe("kid");
    bringThreadForward("root");
    expect(subagentPort.shownOf("root")).toBeNull();
  });
});
