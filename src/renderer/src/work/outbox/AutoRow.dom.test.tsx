// @vitest-environment jsdom
/**
 * His "Approve everything automatically" in the window: the switch in the job's Settings asks once before it turns on,
 * saying what goes from now on, how much waits now and what of it deletes; Cancel leaves it off; turning off is at
 * once; a push from another window shows at once; the Outbox says so under its header with Turn off.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxItem } from "@shared/contract-work-outbox";

const world = vi.hoisted(() => ({
  calls: [] as { method: string; params: Record<string, unknown> }[],
  on: new Set<string>(),
  items: [] as OutboxItem[],
  pushes: [] as ((push: unknown) => void)[],
  autoFails: false,
}));

vi.mock("../../lib/connection", async (original) => {
  const link = {
    environmentId: "box",
    connected: true,
    onPush: (fn: (push: unknown) => void) => (world.pushes.push(fn), () => undefined),
    onOpen: () => () => undefined,
    onClose: () => () => undefined,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      world.calls.push({ method, params });
      switch (method) {
        case "work.outbox.auto":
          if (world.autoFails) throw new Error("No answer in 30 s");
          return { workspaces: [...world.on].map((workspaceId) => ({ workspaceId, since: 1 })) };
        case "work.outbox.setAuto": {
          const id = params.workspaceId as string;
          if (params.on) world.on.add(id);
          else world.on.delete(id);
          return { on: !!params.on, released: params.on ? world.items.length : 0 };
        }
        case "work.outbox.list":
          if (params.show === "done") return { items: [] };
          // The job's own list when one is named, as the host answers it.
          return { items: params.workspaceId ? world.items.filter((i) => i.workspaceId === params.workspaceId) : world.items, waiting: world.items.length };
        case "work.outbox.requests":
          return { requests: [] };
      }
      return {};
    },
  };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});

const { AutoRow } = await import("./AutoRow");
const store = await import("./store");
const { setWorkOn, workSwitch } = await import("../../lib/workSwitch");

const workspace = { id: "ws1", environmentId: "box", name: "Purdue Esports", kind: "work", sector: "purdue", path: "/w", createdAt: 1 } as never;
const item = (id: string, over: Partial<OutboxItem> = {}): OutboxItem =>
  ({ ref: { at: "host", id }, n: 1, kind: "file.act", workspaceId: "ws1", sessionId: "t1", sector: "purdue", summary: `Act ${id}`, verb: "Move", state: "held", payload: {}, createdAt: 1, updatedAt: 1, ...over }) as unknown as OutboxItem;
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const toggle = () => screen.getByRole("switch", { name: "Approve everything automatically" });

beforeEach(async () => {
  world.calls = [];
  world.autoFails = false;
  world.on = new Set();
  world.items = [item("a", { deletes: { count: 2, forGood: 1, how: "delete", noun: "file" } }), item("b"), item("c", { workspaceId: "ws2" })];
  workSwitch.reset();
  store.resetOutboxStore();
  setWorkOn("box", true);
  await store.loadHost("box");
  await tick();
});
afterEach(() => cleanup());

describe("approve everything automatically", () => {
  it("asks once before it turns on: what goes, how much waits now, what of it deletes; Cancel leaves it off", async () => {
    render(<AutoRow workspace={workspace} />);
    await tick();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    await act(async () => void fireEvent.click(toggle()));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Everything a thread holds in Purdue Esports will go without asking you: mail, posts, file changes and deletions. 2 items waiting now will go.");
    expect(dialog.querySelector("[data-auto-deletes]")!.textContent).toBe("Deletes 2 files. 1 cannot be put back.");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(world.calls.some((c) => c.method === "work.outbox.setAuto")).toBe(false);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("Turn on lands it; off is at once, with no confirm; another window's push shows at once", async () => {
    render(<AutoRow workspace={workspace} />);
    await tick();
    await act(async () => void fireEvent.click(toggle()));
    await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Turn on" })));
    await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("true"));
    expect(world.calls.find((c) => c.method === "work.outbox.setAuto")!.params).toEqual({ workspaceId: "ws1", on: true, shown: [{ ref: { at: "host", id: "a" }, rev: 1 }, { ref: { at: "host", id: "b" }, rev: 1 }] });
    await act(async () => void fireEvent.click(toggle()));
    await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("false"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(world.calls.filter((c) => c.method === "work.outbox.setAuto").at(-1)!.params).toEqual({ workspaceId: "ws1", on: false });
    // his phone turned it on
    await act(async () => void world.pushes.forEach((fn) => fn({ push: "work.outbox.auto", workspaceId: "ws1", on: true })));
    expect(toggle().getAttribute("aria-checked")).toBe("true");
  });

  it("a read that failed never shows the switch as off", async () => {
    world.autoFails = true;
    render(<AutoRow workspace={workspace} />);
    await tick();
    await tick();
    expect(screen.queryByRole("switch", { name: "Approve everything automatically" })).toBeNull();
    expect(screen.getByRole("button", { name: /Retry/ })).toBeTruthy();
  });
});
