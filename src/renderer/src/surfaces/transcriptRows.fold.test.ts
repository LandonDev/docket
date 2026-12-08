import { describe, expect, it } from "vitest";
import type { Block } from "../lib/session";
import { groupTurnItems, groupTurns } from "./transcriptActivity";
import { flattenTurns, reportFoldOf, type TranscriptRow } from "./transcriptRows";

let n = 0;
const user = (text = "go"): Block => ({ id: `u${n++}`, role: "user", text });
const prose = (text = "Noted."): Block => ({ id: `a${n++}`, role: "assistant", text });
const tool = (): Block => ({ id: `t${n++}`, role: "tool", text: "Read notes.md", tool: { name: "Read", kind: "read", status: "completed", preview: { kind: "read", path: "notes.md" } as never } });
const report = (title: string, status = "idle"): Block => ({ id: `r${n++}`, role: "system", text: `Agent ${title}: ${status}`, agent: { id: `c-${title}`, title, status } });
const spawned = (): Block => ({ id: `s${n++}`, role: "system", text: "Spawned agent x", agent: { id: "x" } });
const question = (): Block => ({ id: `q${n++}`, role: "tool", text: "", tool: { kind: "question", status: "running" }, question: { questions: [] } as never });

/** A wake turn: the report, what the master did for it, what it said. */
const wake = (title: string, status?: string): Block[] => [report(title, status), tool(), prose(`${title} is in.`)];

const kinds = (rows: TranscriptRow[]) => rows.map((row) => (row.kind === "item" ? (row.item.type === "activity" ? "group" : row.item.block.role) : row.kind));
const all = { open: () => false };

describe("reportFoldOf", () => {
  it("folds from the first report through each wake turn, and leaves the last one's closing words out", () => {
    const items = groupTurnItems([user(), prose("On it."), ...wake("A"), ...wake("B"), ...wake("C")]);
    // user, answer, [A group, A words, B group, B words, C group], C words
    expect(reportFoldOf(items, false)).toEqual({ from: 2, to: 7, reports: 3, failed: 0 });
  });

  it("keeps the newest words in view when the master ran a step after them", () => {
    const items = groupTurnItems([user(), prose("On it."), ...wake("A"), report("B"), tool(), prose("All work has landed."), tool()]);
    // user, answer, [A group, A words, B group], B words, B's last step
    expect(reportFoldOf(items, false)).toEqual({ from: 2, to: 5, reports: 2, failed: 0 });
  });

  it("keeps the newest words in view when a step and a failure followed them", () => {
    const failure: Block = { id: `e${n++}`, role: "system", text: "The turn failed", failure: { kind: "harness_crashed" } as never };
    const items = groupTurnItems([user(), prose("On it."), ...wake("A"), report("B"), tool(), prose("All work has landed."), tool(), failure]);
    // user, answer, [A group, A words, B group], B words, B's last step, the failure
    expect(reportFoldOf(items, false)).toEqual({ from: 2, to: 5, reports: 2, failed: 0 });
  });

  it("a newest wake with no words of its own leaves the last words before it in view, and itself", () => {
    const items = groupTurnItems([user(), prose("On it."), ...wake("A"), ...wake("B"), report("C"), tool()]);
    // user, answer, [A group, A words, B group], B words, C group
    expect(reportFoldOf(items, false)).toEqual({ from: 2, to: 5, reports: 2, failed: 0 });
    // With one report before those words, nothing folds.
    expect(reportFoldOf(groupTurnItems([user(), prose("On it."), ...wake("A"), report("B"), tool()]), false)).toBeNull();
  });

  it("is nothing for one report: its row and its reply stand as before", () => {
    expect(reportFoldOf(groupTurnItems([user(), prose(), ...wake("A")]), false)).toBeNull();
  });

  it("is nothing where no thread reported, and a spawn is no report", () => {
    expect(reportFoldOf(groupTurnItems([user(), spawned(), tool(), prose()]), false)).toBeNull();
  });

  it("leaves the wake turn under way in view, from its report on", () => {
    const items = groupTurnItems([user(), prose(), ...wake("A"), ...wake("B"), report("C"), tool()]);
    // user, answer, [A group, A words, B group, B words], C group (live)
    expect(reportFoldOf(items, true)).toEqual({ from: 2, to: 6, reports: 2, failed: 0 });
  });

  it("counts the reports of a failure", () => {
    const items = groupTurnItems([user(), prose(), ...wake("A", "error"), ...wake("B"), ...wake("C", "blocked")]);
    expect(reportFoldOf(items, false)).toMatchObject({ reports: 3, failed: 2 });
  });

  it("never folds a step that waits on him, nor what follows it", () => {
    const items = groupTurnItems([user(), prose(), ...wake("A"), ...wake("B"), question(), ...wake("C")]);
    // user, answer, [A group, A words, B group, B words], question, …
    expect(reportFoldOf(items, false)).toEqual({ from: 2, to: 6, reports: 2, failed: 0 });
  });

  it("a report never joins the run the turn before it ended in: his answer's last steps stay out of the fold", () => {
    // The answer ends in a step with no words after it; the first report opens its own run.
    const items = groupTurnItems([user(), prose("On it."), tool(), ...wake("A"), ...wake("B")]);
    // user, answer, [answer's step], [A group, A words, B group], B words
    expect(items[2]).toMatchObject({ type: "activity" });
    expect(items[2].type === "activity" && items[2].blocks).toHaveLength(1);
    expect(reportFoldOf(items, false)).toEqual({ from: 3, to: 6, reports: 2, failed: 0 });
  });

  it("wake turns with no words of their own still fold, each its own run, the one under way left out", () => {
    const quiet = (title: string): Block[] => [report(title), tool()];
    const items = groupTurnItems([user(), prose(), ...quiet("A"), ...quiet("B"), ...quiet("C")]);
    expect(items).toHaveLength(5);
    expect(reportFoldOf(items, true)).toEqual({ from: 2, to: 4, reports: 2, failed: 0 });
    expect(reportFoldOf(items, false)).toEqual({ from: 2, to: 5, reports: 3, failed: 0 });
  });

  it("reports that rode ahead of his next message, with no turn of their own, leave the master's last words in view", () => {
    const items = groupTurnItems([user(), prose(), ...wake("A"), ...wake("B"), report("C"), report("D")]);
    // user, answer, [A group, A words, B group], B words, C+D group
    expect(reportFoldOf(items, false)).toEqual({ from: 2, to: 5, reports: 2, failed: 0 });
  });
});

describe("flattenTurns with a master's report fold", () => {
  const blocks = (): Block[] => [user(), prose("On it."), ...wake("A"), ...wake("B"), ...wake("C")];

  it("draws no fold unless folding is asked for (a thread that is not a master)", () => {
    const { rows } = flattenTurns(groupTurns(blocks()), false);
    expect(kinds(rows)).toEqual(["user", "assistant", "group", "assistant", "group", "assistant", "group", "assistant", "end"]);
  });

  it("closed, the reports read as one line between his message's answer and the master's newest words", () => {
    const { rows } = flattenTurns(groupTurns(blocks()), false, { reports: all });
    expect(kinds(rows)).toEqual(["user", "assistant", "fold", "assistant", "end"]);
    const fold = rows[2];
    expect(fold).toMatchObject({ kind: "fold", reports: 3, failed: 0, open: false });
    // A line under prose is a block's 12px away; the words after it likewise.
    expect(fold.gap).toBe(12);
    expect(rows[3].gap).toBe(12);
  });

  it("open, the line is followed by every row it stands for, as each always drew", () => {
    const turns = groupTurns(blocks());
    const closed = flattenTurns(turns, false, { reports: all });
    const key = closed.rows[2].key;
    const { rows } = flattenTurns(turns, false, { reports: { open: (k) => k === key } });
    expect(kinds(rows)).toEqual(["user", "assistant", "fold", "group", "assistant", "group", "assistant", "group", "assistant", "end"]);
    expect(rows[2]).toMatchObject({ kind: "fold", open: true, key });
  });

  it("a block inside a closed fold is shown by the fold's line", () => {
    const b = blocks();
    const { rows, rowOfBlock } = flattenTurns(groupTurns(b), false, { reports: all });
    const foldAt = rows.findIndex((row) => row.kind === "fold");
    expect(rowOfBlock().get(b[2].id)).toBe(foldAt);
    expect(rowOfBlock().get(b[4].id)).toBe(foldAt);
    // The newest words stand outside it.
    expect(rowOfBlock().get(b[b.length - 1].id)).toBe(foldAt + 1);
  });

  it("a settled turn's kept rows are made again when its fold opens, closes, or folding is no longer asked", () => {
    const turns = groupTurns([...blocks(), user("next"), prose("Done.")]);
    const closed = flattenTurns(turns, false, { reports: all });
    expect(kinds(closed.rows).filter((k) => k === "fold")).toHaveLength(1);
    const again = flattenTurns(turns, false, { reports: all });
    expect(again.rows[2]).toBe(closed.rows[2]);
    const key = closed.rows[2].key;
    const opened = flattenTurns(turns, false, { reports: { open: (k) => k === key } });
    expect(kinds(opened.rows).filter((k) => k === "group")).toHaveLength(3);
    const plain = flattenTurns(turns, false);
    expect(kinds(plain.rows)).not.toContain("fold");
  });

  it("while a wake turn runs, the settled ones above it are folded and its own rows are live", () => {
    const live = [user(), prose(), ...wake("A"), ...wake("B"), report("C"), tool()];
    const { rows } = flattenTurns(groupTurns(live), true, { reports: all });
    expect(kinds(rows)).toEqual(["user", "assistant", "fold", "group", "end"]);
    expect(rows[3]).toMatchObject({ kind: "item", live: true, working: true });
  });
});
