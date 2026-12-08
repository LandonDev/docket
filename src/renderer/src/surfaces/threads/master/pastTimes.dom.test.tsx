// @vitest-environment jsdom
/** A finished thread's expected times beside the truth: a Landed row's menu, its clock's description, and the thread's own strip (docs/agents/etas.md "The history of a thread's times"). */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EtaPast } from "@server/shared/contract-eta";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { registry } from "../../../lib/connection/registry";
import { newSession, type Session } from "../../../lib/session";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { threadFinishChunk } from "../../chunks";
import { ThreadPast } from "../ThreadFinish";
import { WorkingStrip } from "../WorkingStrip";
import { MasterRowView } from "./MasterRow";
import { PastList, pastMenuRows } from "./pastTimes";

beforeAll(async () => void (await threadFinishChunk.load()));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NOW = new Date(2026, 11, 7, 9, 0).getTime();
const at = (h: number, m: number): number => new Date(2026, 11, 7, h, m).getTime();
const moved: EtaPast = {
  kept: true,
  first: { at: at(1, 10), eta: at(2, 10) },
  moves: [{ at: at(2, 5), was: at(2, 10), eta: at(3, 0), why: "gate-failed" }],
  finish: at(3, 34),
};
const neverSaid: EtaPast = { kept: true, moves: [] };
const noop = () => {};
const settle = () => act(async () => void (await Promise.resolve()));

describe("the list", () => {
  it("is each time said and what was said then, the end in the foreground and the rest muted, times in a column of their own", () => {
    const { container } = render(<PastList past={moved} now={NOW} />);
    const items = [...container.querySelectorAll('[role="listitem"]')];
    expect(items.map((item) => [...item.children].map((cell) => cell.textContent))).toEqual([
      ["1:10 AM", "First said about 2:10 AM"],
      ["2:05 AM", "Moved to about 3:00 AM: the tests failed once and ran again"],
      ["3:34 AM", "Finished 1 hr 25 min later than first said, 34 min later than last said"],
    ]);
    for (const item of items) expect(item.children[0].className).toContain("tabular-nums");
    expect(items.at(-1)!.children[1].className).toContain("text-foreground");
    expect(items[0].children[1].className).toContain("text-muted-foreground");
    // No colour says late: the words do.
    expect(container.innerHTML).not.toMatch(/warning|destructive|success/);
  });

  it("says that nothing was kept for a thread whose host kept no times, never an empty list", () => {
    const { container } = render(<PastList past={undefined} now={NOW} />);
    expect(container.textContent).toBe("No expected times were kept");
  });
});

describe("a Landed row", () => {
  it("has one row more in its menu, Expected times, which holds the list; none for a thread no time was ever said for", () => {
    const rows = pastMenuRows(moved, NOW);
    expect(rows.map((row) => row.kind)).toEqual(["sep", "sub"]);
    const sub = rows[1] as Extract<(typeof rows)[number], { kind: "sub" }>;
    expect(sub.label).toBe("Expected times");
    expect(sub.items.map((item) => item.kind)).toEqual(["note"]);
    // A thread from before its host kept times still has the row: it says so.
    expect(pastMenuRows(undefined, NOW).map((row) => row.kind)).toEqual(["sep", "sub"]);
    expect(pastMenuRows(neverSaid, NOW)).toEqual([]);
  });

  it("draws nothing new at rest: the clock says when it landed, and describes how its times went for a reader with no pointer", () => {
    const meta = { id: "a", environmentId: "local", parentId: null, title: "Sync engine", status: "idle", threadType: "implementation", provider: "claude", model: "claude-opus-5-5", archived: false, createdAt: at(1, 0), updatedAt: at(3, 34) } as unknown as SessionMeta;
    const row = (past?: EtaPast) => (
      <TooltipProvider>
        <MasterRowView meta={meta} digest={{ since: at(3, 34), ...(past ? { past } : {}) }} agents={null} landed host={null} hostGlyph={() => null} onOpen={noop} menu={{ rowsFor: () => [], onPick: noop, onOpenChange: noop }} group="landed" dense clock="3:34 AM" now={NOW} />
      </TooltipProvider>
    );
    const { container, rerender } = render(row(moved));
    const clock = container.querySelector("[data-clock]")!;
    expect(clock.textContent).toBe("3:34 AM");
    expect(clock.getAttribute("aria-description")).toBe("Expected 2:10 AM at first; finished 3:34 AM, 1 hr 25 min later");
    expect(container.querySelector("[data-past-times]")).toBeNull();
    // The clock stands in the row's last column, on the Done by edge, after the Model column and an empty Done one.
    const cell = clock.closest("[data-due-cell]")!;
    expect(cell.firstElementChild).toBe(clock);
    const ends = cell.parentElement!;
    expect(ends.lastElementChild).toBe(cell);
    expect(ends.firstElementChild!.hasAttribute("data-model-column")).toBe(true);
    expect(ends.children[1].textContent).toBe("");
    expect(clock.getAttribute("class")!.split(/\s+/)).toContain("w-24");
    rerender(row());
    expect(container.querySelector("[data-clock]")!.hasAttribute("aria-description")).toBe(false);
  });
});

describe("the thread's own strip, at rest", () => {
  const past = () => document.querySelector("[data-thread-past]");

  it("says when it finished against the time first said, and its press opens the list", async () => {
    render(<ThreadPast past={moved} now={NOW} />);
    expect(past()!.textContent).toBe("Finished 3:34 AM, 1 hr 25 min later than first said");
    expect(past()!.className).toContain("text-muted-foreground");
    expect(document.querySelector("[data-past-times]")).toBeNull();
    fireEvent.click(past()!);
    await settle();
    expect(document.querySelectorAll('[data-past-times] [role="listitem"]')).toHaveLength(3);
  });

  it("says the end alone for a thread nothing was kept for, and nothing for one no time was ever said for", () => {
    const { rerender } = render(<ThreadPast past={{ kept: false, moves: [], finish: at(3, 34) }} now={NOW} />);
    expect(past()!.textContent).toBe("Finished 3:34 AM");
    rerender(<ThreadPast past={neverSaid} now={NOW} />);
    expect(past()).toBeNull();
  });

  it("asks a batch thread's host once it rests, and never for a thread of no batch, a subagent or a thread at work", async () => {
    const asks: unknown[] = [];
    vi.spyOn(registry, "link").mockReturnValue({
      request: (method: string, params: unknown) => {
        if (method === "eta.get") asks.push(params);
        return Promise.resolve(method === "eta.get" ? { eta: null, past: moved } : null);
      },
      onOpen: () => () => undefined,
    } as never);
    const session = (over: Partial<Session>): Session => ({ ...newSession("env-local"), id: "a", status: "idle", ...over });
    const strip = (s: Session) => <WorkingStrip session={s} onStop={noop} onResume={noop} />;
    const { rerender } = render(strip(session({ masterId: "m" })));
    await settle();
    expect(asks).toEqual([{ sessionId: "a" }]);
    expect(past()!.textContent).toMatch(/^Finished .+ later than first said$/);
    for (const other of [session({}), session({ masterId: "m", parentId: "root" }), session({ masterId: "m", status: "running", busy: true })]) {
      rerender(strip({ ...other, id: "b" }));
      await settle();
      expect(past()).toBeNull();
    }
    expect(asks).toEqual([{ sessionId: "a" }]);
  });
});
