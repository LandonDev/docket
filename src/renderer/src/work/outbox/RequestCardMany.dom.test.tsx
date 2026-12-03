// @vitest-environment jsdom
/**
 * A thread's own work approved in the thread (the owner's order of 2026-12-02): one card of 17 rows with no words of
 * his, every row ticked; Return presses them; each row's end lands by the request's push while the bar counts; the
 * failed rows keep their reasons and the card stays; all gone well, the card folds to one line; one row pressed by
 * itself leaves the rest open; an older call of a joined request reads one line.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxItem, OutboxRequest } from "@shared/contract-work-outbox";

const world = vi.hoisted(() => ({
  calls: [] as { method: string; params: Record<string, unknown> }[],
  request: null as unknown as OutboxRequest,
  pushes: [] as ((push: unknown) => void)[],
  decide: null as null | ((receipts: string[]) => Promise<OutboxRequest>),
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
        case "work.outbox.request.get":
          return world.request;
        case "work.outbox.requests":
          return { requests: [world.request] };
        case "work.outbox.decide":
          return { request: await world.decide!(params.receipts as string[]) };
        case "work.outbox.list":
          return { items: [], waiting: 0 };
        case "work.outbox.get":
          return world.request.rows.find((r) => r.ref.id === (params.ref as { id: string }).id)!.item;
      }
      return {};
    },
  };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});

const { RequestCard } = await import("./RequestCard");
const { resetOutboxStore } = await import("./store");
const { setWorkOn, workSwitch } = await import("../../lib/workSwitch");

const N = 17;
const item = (n: number, over: Partial<OutboxItem> = {}): OutboxItem =>
  ({ ref: { at: "host", id: `h${n}` }, n, kind: "file.act", workspaceId: "ws1", sessionId: "t1", sector: "purdue", summary: `Move Report ${n}.docx to Archive`, verb: "Move", state: "held", payload: { workspaceId: "ws1", host: "box", verb: "move", op: `act:${n}`, request: { refs: [] }, digest: "d", things: [{ key: `k${n}`, name: `Report ${n}.docx`, version: "" }], from: { place: "folder", name: "Reports", trail: [] }, into: { place: "p", name: "Archive", trail: [] }, audience: "Everyone in Esports Staff can open it." }, createdAt: 1_000, updatedAt: 500, error: null, result: null }) as unknown as OutboxItem;
const open = (): OutboxRequest => ({
  id: "r1",
  n: 4,
  sessionId: "t1",
  workspaceId: "ws1",
  sector: "purdue",
  quote: "",
  head: `Move ${N} files`,
  state: "open",
  createdAt: Date.now() - 60_000,
  expiresAt: Date.now() + 86_400_000,
  answeredBy: null,
  answeredAt: null,
  rows: Array.from({ length: N }, (_, i) => ({ ref: { at: "host" as const, id: `h${24 + i}` }, do: "send" as const, item: item(24 + i), changed: false, open: true, receipt: `rc${24 + i}` })),
});
/** The host settled these rows: the request as it now stands, pushed to every window. */
const settle = (r: OutboxRequest, ends: Record<number, "sent" | "failed">, running = true, pressed?: ReadonlySet<number>): OutboxRequest => {
  const next: OutboxRequest = {
    ...r,
    ...(running ? { running: true as const } : {}),
    answeredBy: "owner:remote",
    answeredAt: Date.now(),
    rows: r.rows.map((row) => {
      const n = Number(row.ref.id.slice(1));
      const end = ends[n];
      // As the host draws a row his press took and has not reached: no longer open, no receipt, no result yet.
      if (!end) return running && pressed?.has(n) ? { ...row, open: false, receipt: undefined } : row;
      const failed = end === "failed";
      const it = { ...row.item!, state: end, updatedAt: 900, ...(failed ? { error: `Windows did not let tc-office move Report ${n}.docx.`, outcomeUnknown: true } : {}) } as OutboxItem;
      return { ...row, item: it, open: false, receipt: undefined, result: { ok: !failed, state: end, ...(failed ? { error: it.error!, unknown: true as const } : {}) } } as OutboxRequest["rows"][number];
    }),
  };
  if (!running) delete next.running;
  for (const fn of world.pushes) fn({ push: "work.outbox.request", request: next });
  return next;
};

beforeEach(async () => {
  world.calls = [];
  world.request = open();
  workSwitch.reset();
  resetOutboxStore();
  setWorkOn("box", true);
});
afterEach(() => cleanup());

const card = () => document.querySelector("[data-outbox-request]") as HTMLElement;

describe("one card for a thread's own work", () => {
  it("17 rows, all ticked, no quote; Return presses them; each lands with the count; the failed keep their reasons", async () => {
    let finish!: () => void;
    world.decide = async () => {
      let r = world.request;
      const all = new Set(Array.from({ length: N }, (_, i) => 24 + i));
      for (let n = 24; n <= 28; n++) r = settle(r, { ...Object.fromEntries(Array.from({ length: n - 23 }, (_, i) => [24 + i, "sent"])) }, true, all);
      world.request = r;
      await new Promise<void>((resolve) => (finish = resolve));
      const ends: Record<number, "sent" | "failed"> = Object.fromEntries(Array.from({ length: N }, (_, i) => [24 + i, 24 + i === 32 || 24 + i === 33 ? "failed" : "sent"]));
      world.request = { ...settle(world.request, ends, false), state: "answered" };
      return world.request;
    };
    render(<RequestCard environmentId="box" id="r1" />);
    await waitFor(() => expect(card()).toBeTruthy());
    expect(document.querySelector("[data-outbox-request-quote]")).toBeNull();
    const ticks = within(card()).getAllByRole("checkbox");
    expect(ticks).toHaveLength(N);
    expect(ticks.every((t) => t.getAttribute("aria-checked") === "true")).toBe(true);
    // Return on a tick presses the ticked rows
    ticks[0]!.focus();
    await act(async () => void fireEvent.keyDown(ticks[0]!, { key: "Enter" }));
    await waitFor(() => expect(within(card()).getByText("5 of 17")).toBeTruthy());
    const press = world.calls.find((c) => c.method === "work.outbox.decide")!;
    expect(press.params).toEqual({ request: "r1", receipts: Array.from({ length: N }, (_, i) => `rc${24 + i}`) });
    // five ended, the rest still spin: none reads failed
    expect(card().querySelectorAll("[data-summary-side].text-destructive")).toHaveLength(0);
    // a row the press took spins with no word of its own, and the foot is the count alone (J82 saw both wrong)
    expect(card().textContent).not.toContain("No longer waiting");
    expect(card().querySelector("[data-outbox-request-by]")).toBeNull();
    await act(async () => finish());
    await waitFor(() => expect(within(card()).getByRole("heading").textContent).toBe("Sent 15, 2 not sent"));
    expect(within(card()).queryByRole("progressbar")).toBeNull();
    const red = [...card().querySelectorAll("[data-summary-side].text-destructive")].map((e) => e.textContent);
    expect(red).toHaveLength(2);
    expect(red.every((w) => /did not confirm|Windows did not let/i.test(w ?? ""))).toBe(true);
  });

  it("folds to one line once every row went", async () => {
    world.decide = async () => {
      world.request = { ...settle(world.request, Object.fromEntries(Array.from({ length: N }, (_, i) => [24 + i, "sent"])), false), state: "answered" };
      return world.request;
    };
    render(<RequestCard environmentId="box" id="r1" />);
    await waitFor(() => expect(card()).toBeTruthy());
    await act(async () => void fireEvent.click(within(card()).getByRole("button", { name: /Send 17/ })));
    await waitFor(() => expect(document.querySelector("[data-outbox-request-line]")?.textContent).toMatch(/Sent 17/));
    // His press from a window paired to the host is answered as owner:remote, and still reads as his own here.
    expect(document.querySelector("[data-outbox-request-line]")!.textContent).toMatch(/by you/);
    expect(card()).toBeNull();
  });

  it("one row pressed by itself leaves the others ticked and the card open", async () => {
    world.decide = async (receipts) => {
      world.request = settle(world.request, { [Number(receipts[0]!.slice(2))]: "sent" }, false);
      return world.request;
    };
    render(<RequestCard environmentId="box" id="r1" />);
    await waitFor(() => expect(card()).toBeTruthy());
    const row = card().querySelector('[data-summary-row="box:host:h30"]') as HTMLElement;
    await act(async () => void fireEvent.click(within(row).getByRole("button", { name: /^Open/ })));
    await act(async () => void fireEvent.click(within(row).getByRole("button", { name: "Move this one" })));
    await waitFor(() => expect(world.calls.filter((c) => c.method === "work.outbox.decide")).toHaveLength(1));
    expect(world.calls.find((c) => c.method === "work.outbox.decide")!.params).toEqual({ request: "r1", receipts: ["rc30"] });
    await waitFor(() => expect(within(card()).getByRole("button", { name: /Send 16/ })).toBeTruthy());
  });

  it("a row a later ask joins while the card is up starts unticked: a press meant for what he read never takes it", async () => {
    world.request = { ...open(), id: "r2", rows: open().rows.slice(0, 2) };
    render(<RequestCard environmentId="box" id="r2" />);
    await waitFor(() => expect(within(card()).getAllByRole("checkbox")).toHaveLength(2));
    const joined = { ...open(), id: "r2", rows: open().rows.slice(0, 3) };
    world.request = joined;
    await act(async () => void world.pushes.forEach((fn) => fn({ push: "work.outbox.request", request: joined })));
    await waitFor(() => expect(within(card()).getAllByRole("checkbox")).toHaveLength(3));
    expect(within(card()).getAllByRole("checkbox").map((t) => t.getAttribute("aria-checked"))).toEqual(["true", "true", "false"]);
    expect(within(card()).getByRole("button", { name: /Send 2 of 3/ })).toBeTruthy();
  });

  it("a later send shows its time on the row, and its own press sends it now", async () => {
    const at = Date.now() + 26 * 3_600_000;
    world.request = { ...open(), id: "r3", rows: [{ ...open().rows[0]!, do: "later", at }] };
    world.decide = async () => {
      world.request = settle(world.request, { 24: "sent" }, false);
      return world.request;
    };
    render(<RequestCard environmentId="box" id="r3" />);
    await waitFor(() => expect(card()).toBeTruthy());
    const row = card().querySelector('[data-summary-row="box:host:h24"]') as HTMLElement;
    expect(row.querySelector("[data-summary-side]")!.textContent).toMatch(/^Goes /);
    await act(async () => void fireEvent.click(within(row).getByRole("button", { name: /^Open/ })));
    await act(async () => void fireEvent.click(within(row).getByRole("button", { name: "Move now" })));
    await waitFor(() => expect(world.calls.find((c) => c.method === "work.outbox.decide")!.params).toEqual({ request: "r3", receipts: ["rc24"], now: ["rc24"] }));
  });

  it("says what it deletes before the rows and in the press; unticking a deleting row changes both at once; the fold says what it did", async () => {
    const trash = { count: 1, forGood: 0, how: "delete" as const, noun: "file" as const };
    const gone = { count: 1, forGood: 1, how: "delete" as const, noun: "file" as const };
    const off = { count: 1, forGood: 1, how: "move" as const, noun: "folder" as const, off: "R:" };
    const base = open();
    const deletesOf = (i: number) => (i < 5 ? trash : i < 7 ? gone : i === 7 ? off : undefined);
    world.request = { ...base, id: "r4", rows: base.rows.slice(0, 12).map((row, i) => ({ ...row, item: { ...row.item!, ...(deletesOf(i) ? { deletes: deletesOf(i) } : {}) } })) };
    render(<RequestCard environmentId="box" id="r4" />);
    await waitFor(() => expect(card()).toBeTruthy());
    const line = () => card().querySelector("[data-outbox-deletes]")?.textContent ?? "";
    // before the rows, in the destructive callout
    expect(card().querySelector("[data-outbox-deletes] [data-slot=alert]")!.className).toMatch(/destructive/);
    expect(line()).toBe("Deletes 7 files. 2 cannot be put back. Moves 1 folder off R:. The originals are deleted for good once each copy is checked.");
    expect(within(card()).getByRole("button", { name: /^Send 12, deleting 8$/ })).toBeTruthy();
    // each deleting row says so, in the thread's order
    const marks = [...card().querySelectorAll("[data-summary-row]")].map((r) => r.querySelector("[data-summary-deletes]")?.textContent ?? null);
    expect(marks).toEqual(["Deletes", "Deletes", "Deletes", "Deletes", "Deletes", "Deletes for good", "Deletes for good", "Deletes for good", null, null, null, null]);
    // untick the move and the two for good: the line and the label follow at once
    const ticks = within(card()).getAllByRole("checkbox");
    for (const i of [5, 6, 7]) await act(async () => void fireEvent.click(ticks[i]!));
    expect(line()).toBe("Deletes 5 files.");
    expect(within(card()).getByRole("button", { name: /^Send 9 of 12, deleting 5$/ })).toBeTruthy();
    // no deleting row ticked: no line, a plain label
    for (const i of [0, 1, 2, 3, 4]) await act(async () => void fireEvent.click(ticks[i]!));
    expect(card().querySelector("[data-outbox-deletes]")).toBeNull();
    expect(within(card()).getByRole("button", { name: /^Send 4 of 12$/ })).toBeTruthy();
  });

  it("folds to what the press did: deleted and moved, never sent for those", async () => {
    const base = open();
    const how = (i: number) => (i < 2 ? { count: 1, forGood: 0, how: "delete" as const, noun: "file" as const } : i < 3 ? { count: 1, forGood: 1, how: "move" as const, noun: "folder" as const, off: "R:" } : undefined);
    world.request = { ...base, id: "r5", rows: base.rows.slice(0, 4).map((row, i) => ({ ...row, item: { ...row.item!, ...(how(i) ? { deletes: how(i) } : {}) } })) };
    world.decide = async () => {
      world.request = { ...settle(world.request, { 24: "sent", 25: "sent", 26: "sent", 27: "sent" }, false), state: "answered" };
      return world.request;
    };
    render(<RequestCard environmentId="box" id="r5" />);
    await waitFor(() => expect(card()).toBeTruthy());
    await act(async () => void fireEvent.click(within(card()).getByRole("button", { name: /^Send 4, deleting 3$/ })));
    await waitFor(() => expect(document.querySelector("[data-outbox-request-line]")?.textContent).toMatch(/Sent 1, deleted 2, moved 1/));
  });

  it("a live screen's acts and computer acts are ticked and pressed like any row: never a dead row", async () => {
    const base = open();
    world.request = { ...base, id: "r6", rows: base.rows.slice(0, 2).map((row) => ({ ...row, item: { ...row.item!, kind: "computer.act", state: "live", summary: "Type Practice moved to 6 PM in Teams", verb: "Type" } as OutboxItem })) };
    render(<RequestCard environmentId="box" id="r6" />);
    await waitFor(() => expect(card()).toBeTruthy());
    expect(within(card()).getAllByRole("checkbox").map((t) => t.getAttribute("aria-checked"))).toEqual(["true", "true"]);
    expect(card().textContent).not.toMatch(/Open to send|No longer waiting|by you/);
    expect(within(card()).getByRole("button", { name: /^Send 2$/ })).toBeTruthy();
  });

  it("an out-of-date row says so, with Discard and Ask the thread again; a restart says the step was lost", async () => {
    const base = open();
    const lost = { ...base.rows[0]!, item: { ...base.rows[0]!.item!, kind: "computer.act", state: "stale", updatedAt: 900, error: "The app restarted, so the screen this act was read from is gone." } as OutboxItem };
    world.request = { ...base, id: "r7", rows: [lost, base.rows[1]!] };
    render(<RequestCard environmentId="box" id="r7" />);
    await waitFor(() => expect(card()).toBeTruthy());
    const row = card().querySelector('[data-summary-row="box:host:h24"]') as HTMLElement;
    expect(row.querySelector("[data-summary-side]")!.textContent).toBe("Out of date");
    // never part of a send: no tick of its own, and the press counts the other row alone
    expect(within(row).queryByRole("checkbox")).toBeNull();
    expect(within(card()).getByRole("button", { name: /^Send 1$/ })).toBeTruthy();
    await act(async () => void fireEvent.click(within(row).getByRole("button", { name: /^Open/ })));
    expect(row.textContent).toMatch(/restarted, so this step was lost\. Ask the thread again\./);
    await act(async () => void fireEvent.click(within(row).getByRole("button", { name: "Ask the thread again" })));
    await waitFor(() => expect(world.calls.some((c) => c.method === "work.outbox.askAgain")).toBe(true));
    expect(within(row).getByRole("button", { name: "Discard" })).toBeTruthy();
  });

  it("an open card with nothing left to press never says his press was made", async () => {
    const base = open();
    const stale = (i: number) => ({ ...base.rows[i]!, item: { ...base.rows[i]!.item!, state: "stale", updatedAt: 900, error: "The app restarted, so the screen this act was read from is gone." } as OutboxItem });
    world.request = { ...base, id: "r8", rows: [stale(0), stale(1)] };
    render(<RequestCard environmentId="box" id="r8" />);
    await waitFor(() => expect(card()).toBeTruthy());
    expect(card().querySelector("[data-outbox-request-by]")).toBeNull();
    expect(card().textContent).not.toMatch(/by you|from another device/);
    expect(within(card()).getByRole("button", { name: "Not now" })).toBeTruthy();
  });

  it("an older call of a request a later ask joined reads one line; the newest draws the card", async () => {
    render(
      <>
        <RequestCard environmentId="box" id="r1" ask={5} />
        <RequestCard environmentId="box" id="r1" ask={N} />
      </>,
    );
    await waitFor(() => expect(document.querySelectorAll("[data-outbox-request]")).toHaveLength(1));
    expect(screen.getByText("Joined the card below")).toBeTruthy();
  });
});
