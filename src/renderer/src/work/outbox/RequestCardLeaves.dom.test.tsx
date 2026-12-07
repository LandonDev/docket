// @vitest-environment jsdom
/**
 * What the card says once only what leaves him is held (the owner's decision of 2026-12-06; docs/DESIGN.md "A
 * thread's request"): a row that deletes several things says their count and names each under it, and the job's
 * "Approve everything automatically" is offered at the card's foot while it is off, with one question before it
 * turns on.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxItem, OutboxRequest } from "@shared/contract-work-outbox";

const world = vi.hoisted(() => ({
  calls: [] as { method: string; params: Record<string, unknown> }[],
  request: null as unknown as OutboxRequest,
  auto: [] as string[],
  workspaces: [{ environmentId: "box", id: "ws1", name: "Purdue Esports" }] as { environmentId: string; id: string; name: string }[],
}));

vi.mock("../../lib/connection", async (original) => {
  const link = {
    environmentId: "box",
    connected: true,
    onPush: () => () => undefined,
    onOpen: () => () => undefined,
    onClose: () => () => undefined,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      world.calls.push({ method, params });
      switch (method) {
        case "work.outbox.request.get":
          return world.request;
        case "work.outbox.requests":
          return { requests: [world.request] };
        case "work.outbox.list":
          return { items: world.request.rows.map((r) => r.item), waiting: world.request.rows.length };
        case "work.outbox.auto":
          return { workspaces: world.auto.map((workspaceId) => ({ workspaceId })) };
        case "work.outbox.setAuto":
          return { on: params.on, released: world.request.rows.length };
      }
      return {};
    },
  };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});
vi.mock("../../lib/tcserver/workspaces", async (original) => ({ ...(await original<typeof import("../../lib/tcserver/workspaces")>()), useWorkspaces: () => world.workspaces }));

const { RequestCard } = await import("./RequestCard");
const { resetOutboxStore, loadHost } = await import("./store");
const { setWorkOn, workSwitch } = await import("../../lib/workSwitch");

const names = Array.from({ length: 14 }, (_, i) => (i === 13 ? "Old receipts 2024" : `Receipt ${i + 1}.pdf`));
const act1 = (id: string, things: string[], over: Partial<OutboxItem> = {}): OutboxItem =>
  ({
    ref: { at: "host", id },
    n: Number(id.slice(1)),
    kind: "file.act",
    workspaceId: "ws1",
    sessionId: "t1",
    sector: "purdue",
    summary: `Delete ${things.slice(0, 2).join(", ")}${things.length > 2 ? ` and ${things.length - 2} more` : ""} from Esports Staff, General. Everyone in Esports Staff can open it.`,
    verb: "Delete",
    state: "held",
    payload: { verb: "trash", things: things.map((name, i) => ({ key: `${id}:${i}`, name, version: "1:1:", folder: name === "Old receipts 2024" })), from: { place: "p", name: "Esports Staff", trail: ["General"] } },
    deletes: { count: things.length, forGood: 0, how: "delete", noun: things.includes("Old receipts 2024") ? "item" : "file" },
    account: null,
    createdAt: 1,
    updatedAt: 1,
    decidedBy: null,
    decidedAt: null,
    why: "pillar",
    grantId: null,
    error: null,
    result: null,
    routineRunId: null,
    ...over,
  }) as OutboxItem;

const request = (rows: OutboxRequest["rows"], over: Partial<OutboxRequest> = {}): OutboxRequest => ({ id: "r1", n: 4, sessionId: "t1", workspaceId: "ws1", sector: "purdue", quote: "", head: "Delete files", state: "open", createdAt: Date.now() - 60_000, expiresAt: Date.now() + 86_400_000, answeredBy: null, answeredAt: null, rows, ...over });
const row = (item: OutboxItem, over: Partial<OutboxRequest["rows"][number]> = {}): OutboxRequest["rows"][number] => ({ ref: item.ref, do: "send", item, changed: false, open: true, receipt: `rc-${item.ref.id}`, ...over });

async function draw(id = "r1"): Promise<HTMLElement> {
  render(<RequestCard environmentId="box" id={id} />);
  return waitFor(() => {
    const card = document.querySelector<HTMLElement>("[data-outbox-request]");
    if (!card) throw new Error("no card yet");
    return card;
  });
}

beforeEach(() => {
  world.calls = [];
  world.auto = [];
  world.workspaces = [{ environmentId: "box", id: "ws1", name: "Purdue Esports" }];
  // Before Work comes on: the Outbox's first read lists what this request holds.
  world.request = request([row(act1("h1", names))]);
  workSwitch.reset();
  resetOutboxStore();
  setWorkOn("box", true);
});
afterEach(cleanup);

describe("a row that deletes several things", () => {
  it("says the count and the place, and names each thing under it: the first ten, then all on his press", async () => {
    world.request = request([row(act1("h1", names))]);
    const card = await draw();
    expect(card.querySelector("[data-summary-act]")!.textContent).toBe("Delete 14 items from Esports Staff, General");
    const list = card.querySelector<HTMLElement>("[data-summary-names]")!;
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(names.slice(0, 10));
    fireEvent.click(within(list).getByRole("button", { name: "Show all 14" }));
    // The button is gone with its press: the focus is on the list it opened, never lost to the page.
    expect(document.activeElement).toBe(within(list).getByRole("list"));
    // Return held on Show all repeats with the focus now inside the card: it presses nothing.
    fireEvent.keyDown(within(list).getByRole("list"), { key: "Enter", repeat: true });
    expect(world.calls.some((c) => c.method === "work.outbox.decide")).toBe(false);
    // A folder among files says so: it goes with all it holds.
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([...names.slice(0, 13), "Old receipts 2024folder"]);
    expect(within(list).queryByRole("button")).toBeNull();
    // The callout, the head and the press count every thing the row takes, not the row.
    expect(card.querySelector("[data-outbox-deletes]")!.textContent).toBe("Deletes 14 items.");
    expect(card.getAttribute("aria-label")).toBe("Delete 14 items");
    expect(within(card).getByRole("button", { name: /, deleting 14$/ })).toBeTruthy();
    // Opened in place, the item's own view lists its files: the names under the row give way.
    fireEvent.click(within(card).getByRole("button", { name: /^Open Delete 14 items/ }));
    expect(card.querySelector("[data-summary-names]")).toBeNull();
  });

  it("draws no list where the row's own sentence names all it takes, nor for a row he is asked to discard", async () => {
    world.request = request([row(act1("h1", ["A.txt", "B.txt"])), row(act1("h2", names), { do: "discard" })]);
    const card = await draw();
    expect(card.querySelector("[data-summary-names]")).toBeNull();
    // A row that deletes wraps its sentence whole, so the names in it are never cut; a row that only discards keeps one line.
    expect(card.querySelectorAll("[data-summary-act]")[0]!.className).toContain("break-words");
    expect(card.querySelectorAll("[data-summary-act]")[1]!.className).toContain("truncate");
    expect(card.querySelectorAll("[data-summary-act]")[0]!.textContent).toContain("Delete A.txt, B.txt from Esports Staff, General");
  });
});

describe("a press that deletes and moves", () => {
  it("says in its label everything the press takes away: what it deletes and the originals its move deletes", async () => {
    const move = act1("h2", ["Spring LAN 2025", "Fall LAN 2025", "Old"], { verb: "Move", summary: "Move Spring LAN 2025, Fall LAN 2025 and 1 more to Archive", deletes: { count: 3, forGood: 3, how: "move", noun: "folder", off: "R:" } });
    // A request of its own: the window has never drawn it, so every row starts ticked.
    world.request = request([row(act1("h1", ["A.txt", "B.txt", "C.txt", "D.txt"])), row(move)], { id: "r2" });
    const card = await draw("r2");
    expect(card.querySelector("[data-outbox-deletes]")!.textContent).toBe("Deletes 4 files. Moves 3 folders off R:. The originals are deleted for good once each copy is checked.");
    expect(within(card).getByRole("button", { name: /^Send 2, deleting 7$/ })).toBeTruthy();
  });
});

describe("Approve everything automatically, in a held item's Send menu", () => {
  it("stands apart at the menu's end in the switch's own words, and its press asks without sending", async () => {
    const { SendSplit } = await import("./HeldDetail");
    const ask = vi.fn();
    const press = vi.fn();
    render(<SendSplit label="Delete" verb="Delete" busy={false} disabled={false} later={false} grant={null} auto={{ ask }} open onOpenChange={() => undefined} onPress={press} onLater={() => undefined} onPickTime={() => undefined} />);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Approve everything automatically…" }));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(press).not.toHaveBeenCalled();
    cleanup();
    // While the switch is on, or unknown, nothing is offered: a kind with no time and no grant has no menu at all.
    render(<SendSplit label="Delete" verb="Delete" busy={false} disabled={false} later={false} grant={null} auto={null} open onOpenChange={() => undefined} onPress={press} onLater={() => undefined} onPickTime={() => undefined} />);
    expect(screen.queryByRole("menuitem")).toBeNull();
  });
});

describe("Approve everything automatically, on the card", () => {
  it("is offered at the foot while it is off, asks once with what waits and what deletes, and turns on only on his press", async () => {
    await act(async () => void (await loadHost("box")));
    const card = await draw();
    const offer = await within(card).findByRole("button", { name: "Approve everything automatically…" });
    expect(world.calls.some((c) => c.method === "work.outbox.setAuto")).toBe(false);
    fireEvent.click(offer);
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    expect(dialog.textContent).toContain("Approve everything in Purdue Esports automatically?");
    expect(dialog.textContent).toContain("1 item waiting now will go.");
    expect(dialog.querySelector("[data-auto-deletes]")!.textContent).toBe("Deletes 14 items.");
    expect(world.calls.some((c) => c.method === "work.outbox.setAuto")).toBe(false);
    await act(async () => void fireEvent.click(within(dialog).getByRole("button", { name: "Turn on" })));
    await waitFor(() => expect(world.calls.find((c) => c.method === "work.outbox.setAuto")?.params).toEqual({ workspaceId: "ws1", on: true, shown: [{ ref: { at: "host", id: "h1" }, rev: 1 }] }));
  });

  it("is not offered while it is on, in a Work Chat, or for a job this window cannot name", async () => {
    world.request = request([row(act1("h1", ["A.txt"]))]);
    world.auto = ["ws1"];
    const on = await draw();
    await waitFor(() => expect(world.calls.some((c) => c.method === "work.outbox.auto")).toBe(true));
    expect(within(on).queryByRole("button", { name: /Approve everything automatically/ })).toBeNull();
    cleanup();

    resetOutboxStore();
    world.auto = [];
    world.request = request([row(act1("h1", ["A.txt"]))], { workspaceId: null });
    expect(within(await draw()).queryByRole("button", { name: /Approve everything automatically/ })).toBeNull();
    cleanup();

    world.workspaces = [];
    world.request = request([row(act1("h1", ["A.txt"]))]);
    expect(within(await draw()).queryByRole("button", { name: /Approve everything automatically/ })).toBeNull();
  });
});
