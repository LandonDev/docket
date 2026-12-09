// @vitest-environment jsdom
/**
 * Results in a Work thread's panel, and the return from Away
 * (docs/agents/work-outbox.md, "The screens"), over one host that answers
 * from memory.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxItem, WorkResult } from "@shared/contract-work-outbox";
import { NOT_UNDONE } from "@shared/work";

const world = vi.hoisted(() => ({ calls: [] as { method: string; params: Record<string, unknown> }[], items: [] as OutboxItem[], results: [] as WorkResult[], writesDown: false, listDown: false, resultsDown: false, resultsGate: null as Promise<void> | null, requests: [] as unknown[], undoAnswer: null as ((r: WorkResult) => WorkResult) | null, opens: [] as (() => void)[], idsGates: [] as Promise<void>[] }));

vi.mock("../../lib/connection", async (original) => {
  const link = {
    environmentId: "box",
    connected: true,
    onPush: () => () => undefined,
    onOpen: (fn: () => void) => (world.opens.push(fn), () => undefined),
    onClose: () => () => undefined,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      world.calls.push({ method, params });
      if (method === "work.outbox.list" && world.listDown) throw new Error("socket closed");
      if (method === "work.outbox.list") return params.show === "decided" ? { items: [] } : { items: world.items, waiting: world.items.length };
      if (method === "work.outbox.grants") return { grants: [] };
      if (method === "work.outbox.requests") return { requests: world.requests };
      if (method === "work.outbox.results" && params.since !== undefined && world.writesDown) throw new Error("socket closed");
      // A read of listed Results by id: each as the host holds it when asked, the answer held back while a gate is set.
      if (method === "work.outbox.results" && Array.isArray(params.ids)) {
        const snapshot = world.results.filter((r) => (params.ids as string[]).includes(r.id)).map((r) => ({ ...r }));
        const gate = world.idsGates.shift();
        if (gate) await gate;
        return { results: snapshot };
      }
      if (method === "work.outbox.results" && params.since === undefined) {
        if (world.resultsGate) await world.resultsGate;
        if (world.resultsDown) throw new Error("The host did not answer");
      }
      if (method === "work.outbox.results") {
        // The host answers the newest `limit` (200 unless asked) of those since.
        const since = params.since !== undefined ? world.results.filter((r) => r.createdAt >= (params.since as number)) : world.results;
        const limit = (params.limit as number | undefined) ?? 200;
        return { results: since.length > limit ? [...since].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit) : since };
      }
      if (method === "work.outbox.undo") {
        const r = world.results.find((x) => x.id === params.id)!;
        if (world.undoAnswer) return world.undoAnswer(r);
        r.undoneAt = 99;
        return r;
      }
      throw new Error(method);
    },
  };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, onLink: (l: (x: typeof link, e: string) => void) => (l(link, "added"), () => undefined) } };
});

import { setWorkOn, workSwitch } from "../../lib/workSwitch";
import { AwayReturnWork, gatherAway, OUTBOX_DOWN_LINE, UNREAD_LINE } from "./AwayList";
import { ResultsSection } from "./ResultsSection";
import { applyResult, loadResults, resetResults, resultsListed } from "./results";
import { tooltipChunk, warmTooltips } from "../../components/ui/tooltip";
import { resetOutboxStore } from "./store";

const result = (id: string, summary: string, undo: boolean, extra: Partial<WorkResult> = {}): WorkResult => ({
  id,
  sessionId: "t1",
  workspaceId: "ws1",
  kind: "task",
  summary,
  account: "Spring LAN",
  ref: null,
  undo: undo ? { pillar: "tasks", verb: "remove", args: { id } } : null,
  undoneAt: null,
  createdAt: 2_000,
  ...extra,
});
const held = (id: string, state: OutboxItem["state"], summary: string): OutboxItem =>
  ({ ref: { at: "host", id }, kind: "addon.call", workspaceId: "ws1", sessionId: "t1", sector: "purdue", summary, verb: "Send", account: null, state, payload: {}, createdAt: 1, decidedBy: null, decidedAt: null, n: 1, why: "rule", grantId: null, error: state === "failed" ? "Slack did not answer" : null, result: null, routineRunId: null, updatedAt: 1 }) as OutboxItem;

beforeEach(() => {
  world.calls = [];
  world.writesDown = false;
  world.listDown = false;
  world.resultsDown = false;
  world.resultsGate = null;
  world.requests = [];
  world.undoAnswer = null;
  world.idsGates = [];
  world.items = [held("h1", "held", "Post message with Slack: “Standup at 10”"), held("h2", "failed", "Post message with Slack: “Lunch”")];
  world.results = [result("r1", "Added Dietary needs", true), result("r2", "Sent to Dana Lee", false, { ref: { held: { at: "lifeos", id: "o1" } } })];
  workSwitch.reset();
  setWorkOn("box", true);
  resetOutboxStore();
});
afterEach(cleanup);

describe("Results", () => {
  it("keeps the rows and the error on screen while Retry reads again, its button busy and waiting", async () => {
    resetResults();
    render(<ResultsSection environmentId="box" sessionId="t1" />);
    await screen.findByRole("region", { name: "Can undo" });
    // A later read fails: the rows stay under the error and its Retry.
    world.resultsDown = true;
    await act(async () => loadResults("box", "t1"));
    const alert = await screen.findByRole("alert");
    let release: () => void = () => {};
    world.resultsGate = new Promise((r) => (release = r));
    await act(async () => fireEvent.click(within(alert).getByRole("button", { name: "Retry" })));
    const retry = within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    expect(retry.querySelector("[data-busy]")).toBeTruthy();
    expect(screen.getByText("Added Dietary needs")).toBeTruthy();
    world.resultsDown = false;
    world.resultsGate = null;
    await act(async () => release());
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText("Added Dietary needs")).toBeTruthy();
  });


  it("a thread row with an unconfirmed Undo says so under its words and keeps its Undo (Sol R10-S2)", async () => {
    const reason = "It is not known whether A.txt went back, so nothing more was done to it.";
    world.results = [result("r9", `Moved A.txt${NOT_UNDONE}${reason}`, true, { kind: "file.act", ref: { batch: ["a1"], notUndone: true, partly: true, went: false, unresolved: true } })];
    render(<ResultsSection environmentId="box" sessionId="t1" />);
    const can = await screen.findByRole("region", { name: "Can undo" });
    // The words claim nothing either way: the title, then the unconfirmed line with the reason, and the Undo stays.
    expect(within(can).getByText("Moved A.txt")).toBeTruthy();
    expect(within(can).getByText(`Undo unconfirmed: ${reason}`)).toBeTruthy();
    expect(within(can).queryByText(`Not undone: ${reason}`, { exact: false })).toBeNull();
    expect(within(can).getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("splits what can be taken back from what cannot, and Undo runs the way back once", async () => {
    render(<ResultsSection environmentId="box" sessionId="t1" />);
    const can = await screen.findByRole("region", { name: "Can undo" });
    expect(within(can).getByText("Added Dietary needs")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Can't undo" })).getByText("Sent to Dana Lee")).toBeTruthy();
    await act(async () => fireEvent.click(within(can).getByRole("button", { name: "Undo" })));
    expect(world.calls.filter((c) => c.method === "work.outbox.undo")).toEqual([{ method: "work.outbox.undo", params: { id: "r1" } }]);
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Can't undo" })).getByText("Undone")).toBeTruthy());
  });
});

describe("Results in the panel", () => {
  it("is listed while a read failed with no rows, so its error and Retry show", () => {
    expect(resultsListed({ rows: [], error: null })).toBe(0);
    expect(resultsListed({ rows: [], error: "The host did not answer" })).toBe(1);
    expect(resultsListed({ rows: [{} as never, {} as never], error: null })).toBe(2);
  });
});

describe("the return from Away", () => {
  it("gathers held, failed, decided and the writes since Away began, sends left out", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [{ sessionId: "t1", count: 2 }] } }], 3_000);
    expect(found!.line).toBe("Held 1, decided 2 without you, 1 failed");
    expect(found!.report.written.map((r) => r.summary)).toEqual(["Added Dietary needs"]);
  });

  it("lists them in the order he must act, leaving the held acts themselves to the Outbox", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [{ sessionId: "t1", count: 2 }] } }], 3_000);
    const onOpenSession = vi.fn();
    const onOpenOutbox = vi.fn();
    // Every line measures as cut, so each takes its tooltip.
    const width = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
    const client = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    await act(async () => {
      warmTooltips();
      await tooltipChunk.load();
    });
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={onOpenSession} onOpenOutbox={onOpenOutbox} />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["Held", "Failed", "Decided without you", "Written on your files"]);
    expect(within(within(dialog).getByRole("region", { name: "Held" })).getByText("1 waiting")).toBeTruthy();
    expect(within(within(dialog).getByRole("region", { name: "Failed" })).getByText("Slack did not answer")).toBeTruthy();
    // No send from here: a send that may have gone keeps the Outbox's guard.
    expect(within(dialog).queryByRole("button", { name: /^Send/ })).toBeNull();
    const outboxButton = within(dialog).getByRole("button", { name: "Open the Outbox" });
    expect(outboxButton.closest("[data-footer-start]")).toBeTruthy();
    fireEvent.click(outboxButton);
    expect(onOpenOutbox).toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open" }));
    expect(onOpenSession).toHaveBeenCalledWith("t1", "box");
    // A failed act's reason that is cut short says the rest on hover.
    await waitFor(() => expect(within(within(dialog).getByRole("region", { name: "Failed" })).getByText("Slack did not answer").getAttribute("data-slot")).toBe("tooltip-trigger"));
    width.mockRestore();
    client.mockRestore();
    // Held is never amber
    expect(dialog.querySelector('[data-state="waiting"]')).toBeNull();
  });

  it("counts a thread's open request as one held row, its items not again, and Open shows it in the Outbox", async () => {
    world.requests = [
      { id: "r1", n: 3, sessionId: "t1", workspaceId: "ws1", sector: "purdue", quote: "post the standup", head: "Post 1 message", state: "open", createdAt: 2_000, expiresAt: 90_000, answeredBy: null, answeredAt: null, rows: [{ ref: { at: "host", id: "h1" }, do: "send", changed: false, open: true, receipt: "rc" }] },
    ];
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    expect(found!.line).toBe("Held 1, 1 failed");
    const onOpenOutbox = vi.fn();
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={onOpenOutbox} />);
    const held = within(await screen.findByRole("dialog")).getByRole("region", { name: "Held" });
    expect(held.textContent).toContain("Post 1 message");
    // h1 is the request's: no workspace row counts it again.
    expect(held.textContent).not.toContain("1 waiting");
    fireEvent.click(within(held).getByRole("button", { name: "Open" }));
    expect(onOpenOutbox).toHaveBeenCalled();
    const { wantedOutbox, wantOutbox } = await import("../../lib/outboxWant");
    expect(wantedOutbox()).toBe("request:box:r1");
    wantOutbox(null);
  });

  it("shows the Result the host answers for an Undo from there: one file still out keeps its words and its Undo (Sol R4-S3)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    const kept = `Moved 2 things in General. Not undone: B.txt: A file named "B.txt" is already there.`;
    world.undoAnswer = (r) => ({ ...r, summary: kept, undoneAt: null, ref: { partly: true, notUndone: true } });
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Undo" })));
    // The Result's own words are the title; what was left, and that it was partly undone, are its line (Sol R5-S4).
    expect(within(written).getByText("Moved 2 things in General")).toBeTruthy();
    expect(written.querySelector("[data-row-line]")!.textContent).toBe('Partly undone: B.txt: A file named "B.txt" is already there.');
    expect(within(written).getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(within(written).queryByText("Undone")).toBeNull();
    // Pressed again once the name is free, the host says it is all back.
    world.undoAnswer = (r) => ({ ...r, summary: "Moved 2 things in General", undoneAt: 99, ref: { partly: true, notUndone: false } });
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Undo" })));
    expect(within(written).getByText("Undone")).toBeTruthy();
    expect(within(written).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says Undo unconfirmed, with its reason and the Undo kept, while a stopped writer leaves the outcome unknown (Sol R9-S5)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    const reason = "It is not known whether A.txt went back, so nothing more was done to it.";
    world.undoAnswer = (r) => ({ ...r, summary: `Moved A.txt. Not undone: ${reason}`, undoneAt: null, ref: { partly: true, notUndone: true, went: false, unresolved: true } });
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Undo" })));
    // No claim either way: the row says the Undo is unconfirmed, with the reason, and keeps its Undo.
    expect(written.querySelector("[data-row-line]")!.textContent).toBe(`Undo unconfirmed: ${reason}`);
    expect(within(written).getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(within(written).queryByText("Not undone", { exact: false })).toBeNull();
  });

  it("keeps the whole reason on the row's line, which says the rest on hover, when the Result's words fill the row (Sol R5-S4)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    const long = `Moved 12 things in General; each moved thing takes its new folder's permissions${"; not done: a long file name.txt".repeat(8)}`;
    const reason = 'B.txt: A file named "B.txt" is already there.';
    world.undoAnswer = (r) => ({ ...r, summary: `${long}. Not undone: ${reason}`, undoneAt: null, ref: { partly: true, notUndone: true } });
    const width = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
    const client = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    await act(async () => {
      warmTooltips();
      await tooltipChunk.load();
    });
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Undo" })));
    const line = written.querySelector("[data-row-line]")!;
    expect(line.textContent).toBe(`Partly undone: ${reason}`);
    await waitFor(() => expect(line.getAttribute("data-slot")).toBe("tooltip-trigger"));
    expect(within(written).getByRole("button", { name: "Undo" })).toBeTruthy();
    width.mockRestore();
    client.mockRestore();
  });

  it("follows the live Result: a batch grown while the dialog is open shows, and a press refused for a stale count reads it again (Sol R5-S5)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    // A push of the same Result, grown since the dialog drew it.
    await act(async () => applyResult("box", { ...world.results[0]!, summary: "Added Dietary needs and 1 more" }));
    expect(within(written).getByText("Added Dietary needs and 1 more")).toBeTruthy();
    // The host grew it again without a push this window heard: the press is refused, and the row reads the host again.
    world.results[0]!.summary = "Added Dietary needs and 2 more";
    world.undoAnswer = () => {
      throw new Error("More was done since you opened this. Look at it again, then undo.");
    };
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Undo" })));
    await waitFor(() => expect(within(written).getByText("Added Dietary needs and 2 more")).toBeTruthy());
    expect(world.calls.filter((c) => c.method === "work.outbox.undo")).toHaveLength(1);
    expect(within(written).getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("reads the listed Results again as Review opens: a change made while the toast waited shows (Sol R6-S6)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    // The tidy grew after the toast was gathered, and no push reached a view of it.
    world.results[0] = { ...world.results[0]!, summary: "Added Dietary needs and 1 more", ref: { batch: ["a", "b"] } };
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    await waitFor(() => expect(within(written).getByText("Added Dietary needs and 1 more")).toBeTruthy());
    // The press says the count it shows now, so the host's guard passes.
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Undo" })));
    expect(world.calls.find((c) => c.method === "work.outbox.undo")!.params.shown).toBe(2);
  });

  it("reads the listed Results again when their host's link comes back: an Undo from another device while the socket was down shows (Sol R6-S6)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    await waitFor(() => expect(world.calls.filter((c) => c.method === "work.outbox.results" && Array.isArray(c.params.ids))).toHaveLength(1));
    expect(within(written).getByRole("button", { name: "Undo" })).toBeTruthy();
    // Undone from his phone while this window's socket was down: no push came.
    world.results[0] = { ...world.results[0]!, undoneAt: 99 };
    await act(async () => world.opens.forEach((fn) => fn()));
    await waitFor(() => expect(within(written).getByText("Undone")).toBeTruthy());
    expect(within(written).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("reads a listed Result again by its id, however many newer ones its host holds: an Undo from another device shows once the link comes back (Sol R7-S6)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    await waitFor(() => expect(world.calls.some((c) => c.method === "work.outbox.results" && Array.isArray(c.params.ids))).toBe(true));
    // A long run made 600 Results on that host since; then the listed one is undone from his phone while the socket is down.
    world.results = [...world.results, ...Array.from({ length: 600 }, (_, i) => result(`n${i}`, `Newer ${i}`, true, { createdAt: 5_000 + i }))];
    world.results[0] = { ...world.results[0]!, undoneAt: 99 };
    await act(async () => world.opens.forEach((fn) => fn()));
    await waitFor(() => expect(within(written).getByText("Undone")).toBeTruthy());
    expect(within(written).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("keeps two overlapping reads in the order they began: the older answer arriving first never hides the newer (Sol R7-S6)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    await waitFor(() => expect(world.calls.some((c) => c.method === "work.outbox.results" && Array.isArray(c.params.ids))).toBe(true));
    let openFirst!: () => void;
    let openSecond!: () => void;
    world.idsGates = [new Promise<void>((r) => (openFirst = r)), new Promise<void>((r) => (openSecond = r))];
    // The first read finds the row as it was; then it is undone from his phone, and a second read finds that.
    await act(async () => world.opens.forEach((fn) => fn()));
    world.results[0] = { ...world.results[0]!, undoneAt: 99 };
    await act(async () => world.opens.forEach((fn) => fn()));
    // The older answer arrives first, the newer after it: the row ends as the newer read found it.
    await act(async () => openFirst());
    await act(async () => openSecond());
    await waitFor(() => expect(within(written).getByText("Undone")).toBeTruthy());
    expect(within(written).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says Not undone, with the reason and its Undo, when nothing went back (Sol R6-S7)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    const reason = "A2.txt: the Windows VM is not reachable now.";
    world.undoAnswer = (r) => ({ ...r, summary: `Moved A2.txt in General. Not undone: ${reason}`, undoneAt: null, ref: { partly: true, notUndone: true, went: false } });
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Undo" })));
    expect(written.querySelector("[data-row-line]")!.textContent).toBe(`Not undone: ${reason}`);
    expect(within(written).getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(written.textContent).not.toContain("Partly undone");
  });

  it("says Partly undone for an Undo from there that left something as it was (Sol R4-S3)", async () => {
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    world.undoAnswer = (r) => ({ ...r, summary: "Moved 12 things in General", undoneAt: 99, ref: { notUndone: true } });
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const written = within(await screen.findByRole("dialog")).getByRole("region", { name: "Written on your files" });
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Undo" })));
    expect(within(written).getByText("Partly undone")).toBeTruthy();
  });

  it("keeps a failed read of the writes as a partial read with one Retry, never an empty list", async () => {
    world.writesDown = true;
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    expect(found!.report.unread).toEqual(["box"]);
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const dialog = await screen.findByRole("dialog");
    const written = within(dialog).getByRole("region", { name: "Written on your files" });
    expect(within(written).getByRole("alert").textContent).toContain("did not answer");
    world.writesDown = false;
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Retry" })));
    await waitFor(() => expect(within(written).getByText("Added Dietary needs")).toBeTruthy());
    expect(within(written).queryByRole("alert")).toBeNull();
  });

  it("lists only the writes made while he was away: Retry after his return leaves later ones out", async () => {
    world.writesDown = true;
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const dialog = await screen.findByRole("dialog");
    const written = within(dialog).getByRole("region", { name: "Written on your files" });
    world.writesDown = false;
    // Written after he came back (until 3,000): not his Away's.
    world.results = [...world.results, result("r9", "Added After hours", true, { createdAt: 4_000 })];
    await act(async () => fireEvent.click(within(written).getByRole("button", { name: "Retry" })));
    await waitFor(() => expect(within(written).getByText("Added Dietary needs")).toBeTruthy());
    expect(within(written).queryByText("Added After hours")).toBeNull();
  });

  it("still toasts when a failed read of the writes was all there was to say", async () => {
    world.items = [];
    world.writesDown = true;
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    expect(found!.line).toBe(UNREAD_LINE);
  });

  it("names a host whose Outbox did not answer, still toasts, and Retry reads it again", async () => {
    world.items = [];
    world.listDown = true;
    const found = await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000);
    expect(found!.report.outboxDown).toEqual(["box"]);
    // Its stale lists are not counted; the writes still are, and the toast says both.
    expect(found!.line).toBe(`Wrote on 1 file while you were away. ${OUTBOX_DOWN_LINE}`);
    world.results = [];
    expect((await gatherAway([{ environmentId: "box", decided: { since: 1_500, threads: [] } }], 3_000))!.line).toBe(OUTBOX_DOWN_LINE);
    render(<AwayReturnWork report={found!.report} onClose={() => undefined} onOpenSession={() => undefined} onOpenOutbox={() => undefined} />);
    const dialog = await screen.findByRole("dialog");
    const region = within(dialog).getByRole("region", { name: "Held" });
    expect(within(region).getByRole("alert").textContent).toContain("Outbox did not answer");
    world.listDown = false;
    world.items = [held("h7", "held", "Post message with Slack: “Back”")];
    await act(async () => fireEvent.click(within(region).getByRole("button", { name: "Retry" })));
    await waitFor(() => expect(within(region).queryByRole("alert")).toBeNull());
    expect(within(region).getByText("1 waiting")).toBeTruthy();
  });
});
