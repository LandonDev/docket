// @vitest-environment jsdom
/**
 * A press on many whose one answer comes after the link's limit (2026-12-02: 25 items ran 99 s on the box, the window
 * gave up at 30 s, marked every row "did not answer", and the refresh then took the 23 sent rows off the list). No row
 * may read failed unless its own row on the host failed: each row settles by the host's push of it, or by a read of it
 * from the host once the answer is lost; the bar counts them as they land; the failed rows lead once all settled.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { OutboxItem } from "@shared/contract-work-outbox";

const world = vi.hoisted(() => ({
  host: new Map<string, OutboxItem>(),
  pushes: [] as ((push: unknown) => void)[],
  decide: null as null | ((params: { items: { ref: { id: string } }[] }, options: { timeoutMs?: number }) => Promise<unknown>),
  waits: [] as number[],
}));

vi.mock("../../lib/connection", async (original) => {
  const real = await original<typeof import("../../lib/connection")>();
  const link = {
    environmentId: "box",
    connected: true,
    onPush: (fn: (push: unknown) => void) => (world.pushes.push(fn), () => undefined),
    onOpen: () => () => undefined,
    onClose: () => () => undefined,
    request: async (method: string, params: Record<string, unknown> = {}, options: { timeoutMs?: number } = {}) => {
      switch (method) {
        case "work.outbox.list": {
          const waiting = [...world.host.values()].filter((i) => i.state === "held" || i.state === "failed");
          return { items: waiting, waiting: waiting.length };
        }
        case "work.outbox.requests":
          return { requests: [] };
        case "work.outbox.get":
          return world.host.get((params.ref as { id: string }).id)!;
        case "work.outbox.decide":
          world.waits.push(options.timeoutMs ?? 0);
          return world.decide!(params as never, options);
      }
      return {};
    },
  };
  return { ...real, registry: { linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});

const { TimeoutError } = await import("../../lib/connection");
const { setWorkOn, workSwitch } = await import("../../lib/workSwitch");
const toaster = await import("../../components/ui/toaster");
const store = await import("./store");
const { pressMany, TickedDetail } = await import("./Ticked");
type Batch = import("./Ticked").Batch;

const item = (n: number, over: Partial<OutboxItem> = {}): OutboxItem =>
  ({ ref: { at: "host", id: `h${n}` }, n, kind: "file.act", state: "held", summary: `Move file ${n}`, verb: "Move", workspaceId: "ws", sector: "purdue", payload: {}, createdAt: n, updatedAt: 100, ...over }) as unknown as OutboxItem;
/** The host's row moved: its push, as the box sends one for every change. */
const change = (n: number, over: Partial<OutboxItem>) => {
  const next = { ...world.host.get(`h${n}`)!, updatedAt: 200 + n, ...over } as OutboxItem;
  world.host.set(`h${n}`, next);
  for (const fn of world.pushes) fn({ push: "work.outbox", waiting: 0, unreviewed: 0, item: next });
};
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

beforeEach(async () => {
  world.host = new Map(Array.from({ length: 25 }, (_, i) => [`h${43 + i}`, item(43 + i)]));
  world.waits = [];
  workSwitch.reset();
  store.resetOutboxStore();
  setWorkOn("box", true);
  await tick();
});
afterEach(() => cleanup());

describe("a press whose thread does not wake", () => {
  it("is said once in the window that pressed, and not for an item pressed elsewhere", async () => {
    const said: string[] = [];
    vi.spyOn(toaster, "loadToast").mockResolvedValue({ error: (line: string) => void said.push(line) } as never);
    await store.sendItem({ ...world.host.get("h43")!, environmentId: "box" });
    change(43, { state: "sent" });
    expect(said).toEqual([]);
    change(43, { state: "sent", threadError: "the app did not start: ENOENT" });
    change(43, { state: "sent", threadError: "the app did not start: ENOENT", decidedAt: 2 });
    change(44, { state: "sent", threadError: "the app did not start: ENOENT" });
    await tick();
    expect(said).toEqual(["Its thread did not start. Open it to see why."]);
  });
});

describe("a press on many whose answer is lost", () => {
  it("reads every row from the host: 23 sent, 2 failed by their own act, none failed by the link", async () => {
    // The host runs them in turn and answers after the window stopped waiting: the window hears a timeout.
    world.decide = async () => {
      for (let n = 43; n <= 60; n++) change(n, n <= 44 ? { state: "failed", error: `Windows did not let tc-office move file ${n}.`, outcomeUnknown: true } : { state: "sent", decidedAt: 1 });
      change(61, { state: "sending" });
      throw new TimeoutError("work.outbox.decide", 30_000);
    };
    const items = [...world.host.values()].map((i) => ({ ...i, environmentId: "box" }));
    let batch: Batch | null = null;
    const seen: number[] = [];
    const setBatch = (update: (b: Batch | null) => Batch | null) => {
      batch = update(batch);
      seen.push([...batch!.results.values()].filter((r) => r.state !== "working").length);
    };
    const press = pressMany(items, { do: "send" }, setBatch, () => "the box");
    await tick();
    // 61 is still going and 62–67 not reached: they spin, never failed.
    expect([...batch!.results.values()].filter((r) => r.state === "working")).toHaveLength(7);
    // The rest land as the host carries on, each by its push.
    for (let n = 61; n <= 67; n++) change(n, { state: "sent", decidedAt: 1 });
    await act(async () => void (await press));

    const results = [...batch!.results];
    expect(results.filter(([, r]) => r.state === "done")).toHaveLength(23);
    expect(results.filter(([, r]) => r.state === "failed").map(([k]) => k)).toEqual(["box:host:h43", "box:host:h44"]);
    expect(results.some(([, r]) => r.state !== "done" && /did not answer/.test((r as { words: string }).words))).toBe(false);
    // Each row counted as it landed, one at a time.
    expect(Math.max(...seen)).toBe(25);
    // The wait grows with the items: never the 30 s a read gets.
    expect(world.waits[0]).toBeGreaterThan(5 * 60_000);
  });

  it("shows how far it is while it runs, then the sum with the failed rows first", async () => {
    const items = [...world.host.values()].map((i) => ({ ...i, environmentId: "box" }));
    const running: Batch = {
      items,
      did: "send",
      results: new Map(items.map((i, k) => [`box:host:${i.ref.id}`, k < 9 ? { state: "done", words: "" } : { state: "working" }])),
      revs: new Map(),
    };
    const props = { host: () => "the box", onToggle: () => {}, onClear: () => {}, onPress: () => {}, onSendAgain: () => {} };
    const { rerender } = render(<TickedDetail items={[]} batch={running} {...props} />);
    expect(screen.getByText("9 of 25")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("9");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe("9 of 25");

    const done: Batch = { ...running, results: new Map(items.map((i, k) => [`box:host:${i.ref.id}`, k >= 23 ? { state: "failed", words: `Windows did not let tc-office move file ${43 + k}.` } : { state: "done", words: "" }])) };
    rerender(<TickedDetail items={[]} batch={done} {...props} />);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("heading").textContent).toBe("Sent 23, 2 not sent");
    const rows = [...document.querySelectorAll("[data-summary-row]")].map((r) => r.getAttribute("data-summary-row"));
    expect(rows.slice(0, 2)).toEqual(["box:host:h66", "box:host:h67"]);
    expect(screen.getByText("Windows did not let tc-office move file 66.")).toBeTruthy();
  });

  it("ticked rows that delete say so before the rows and in Send", async () => {
    const trash = { count: 1, forGood: 1, how: "delete" as const, noun: "file" as const };
    const items = [...world.host.values()].slice(0, 3).map((i, k) => ({ ...i, environmentId: "box", ...(k < 2 ? { deletes: trash } : {}) }));
    render(<TickedDetail items={items} batch={null} host={() => "the box"} onToggle={() => {}} onClear={() => {}} onPress={() => {}} onSendAgain={() => {}} />);
    expect(document.querySelector("[data-outbox-deletes]")!.textContent).toBe("Deletes 2 files for good.");
    expect(screen.getByRole("button", { name: /^Send 3, deleting 2$/ })).toBeTruthy();
    expect([...document.querySelectorAll("[data-summary-deletes]")].map((e) => e.textContent)).toEqual(["Deletes for good", "Deletes for good"]);
  });
});
