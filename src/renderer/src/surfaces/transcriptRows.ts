/**
 * The transcript as a flat list of rows for the viewport window
 * (lib/transcriptWindow.ts): one row per turn item (a block, or a group of
 * tool calls) and one closing row per turn (its duration line, the live
 * timer or the thinking tail). Each row carries what its view needs from
 * the turn, so a row renders on its own, wherever in the list it sits.
 *
 * Rows are keyed by the id of their first block (the turn id plus `:end`
 * for the closing row), so a row keeps its identity as the window moves,
 * as a turn grows into it, and across a rebuild with older turns added
 * above. Items are cached per turn array: `stableTurns` keeps a settled
 * turn's array, so only the live turn regroups on a delta, and that from
 * its change on (`extendTurns`, `turnItems`); an item's key, shape and
 * height are kept by item, so the live turn's rows rebuild without reading
 * a block that did not change.
 */
import type { Block } from "../lib/session";
import { isErrorBlock } from "../lib/turnOutcome";
import { awaitsUser, isReportBlock, isStepBlock, isThinkingBlock, isTodoBlock, reportFailed, standsAlone, stepRows, toldByWorkingLine, turnItems, turnUser, type TurnItem } from "./transcriptActivity";

export type TurnInfo = {
  id: string;
  index: number;
  isLast: boolean;
  /** Whether the turn is over, or the live turn is not running. */
  settled: boolean;
  blocks: Block[];
  userBlock: Block | undefined;
  durationMs: number | undefined;
  startedAt: number | undefined;
};

/**
 * The space above a row, in px: it belongs to the boundary between the row
 * and the one before it, never to the row (docs/DESIGN.md "The
 * transcript"). A row that draws nothing takes none (RowView applies it
 * only to a row with content).
 */
export const ROW_GAP = {
  /** Nothing above: the thread's first row. */
  first: 16,
  /** The previous turn to a turn's first row. */
  turn: 32,
  /** The person's bubble to its first reply row. */
  reply: 16,
  /** Two blocks, or a block and a line. */
  block: 12,
  /** Two lines. */
  line: 4,
  /** The last item to the turn's closing line. */
  end: 8,
  /** "Load earlier messages" to the first row. */
  more: 8,
} as const;

export type RowGap = (typeof ROW_GAP)[keyof typeof ROW_GAP];

export type TranscriptRow =
  | {
      kind: "item";
      key: string;
      turn: TurnInfo;
      item: TurnItem;
      /** The run the agent is in: the running turn's last item, a group. */
      live: boolean;
      /** The open turn (running or paused) works in this group: it is the
       *  turn's last item, or only a step waiting on the person follows it.
       *  The group opens on its own while this holds (ActionGroup). */
      working: boolean;
      gap: RowGap;
    }
  | { kind: "end"; key: string; turn: TurnInfo; gap: RowGap }
  /** A master's thread reports folded to one line (`reportFoldOf`): the rows it stands for follow it only while `open`. */
  | { kind: "fold"; key: string; turn: TurnInfo; reports: number; failed: number; open: boolean; items: readonly TurnItem[]; gap: RowGap }
  /** The remote profile's "Load earlier messages", above everything. */
  | { kind: "more"; key: "more"; gap: RowGap }
  /** "Load later messages" where a jump's window ends and the rows the thread has not read yet begin (the gap
   *  block's turn, `index`), before the tail. */
  | { kind: "later"; key: "later"; index: number; gap: RowGap };

/** The pages' rows, which draw a button and belong to no turn. */
export function isPagerRow(row: TranscriptRow): row is Extract<TranscriptRow, { kind: "more" | "later" }> {
  return row.kind === "more" || row.kind === "later";
}

export type TranscriptRows = {
  rows: TranscriptRow[];
  /** The row that shows each block, by block id; built on first use, so a
   *  streamed delta that nothing jumps on never walks the thread. */
  rowOfBlock: () => Map<string, number>;
};

export function turnUserBlock(blocks: Block[]): Block | undefined {
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i].role === "user") return blocks[i];
  }
  return undefined;
}

/** An approval or a question still waiting on the person: the work has not
 *  moved past the group above it. */
function waitsOnPerson(item: TurnItem): boolean {
  return item.type === "block" && awaitsUser(item.block);
}

/** What a turn item draws: one 28px line (a group, an action, a thought, a
 *  notice, an approval), the person's bubble, or a block (prose, a plan, a
 *  card: a question, a failure, a held review, a page, a task list). */
function shapeOf(item: TurnItem): "line" | "bubble" | "block" {
  if (item.type === "activity") return "line";
  const block = item.block;
  switch (block.role) {
    case "user":
      return "bubble";
    case "assistant":
    case "plan":
      return "block";
    case "approval":
      return "line";
    case "tool":
      return block.question || isTodoBlock(block) || standsAlone(block) ? "block" : "line";
    case "system":
      return isErrorBlock(block) || (block.review?.outcome === "held" && !block.review.resolved) ? "block" : "line";
    default:
      return "line";
  }
}

type Shape = ReturnType<typeof shapeOf>;

/** The gap above a turn item, from the shape of the item before it in its
 *  turn (null for the turn's first) and the row before it in the list. */
function gapAbove(shape: Shape, before: Shape | null, previousRow: TranscriptRow | undefined): RowGap {
  if (!previousRow) return ROW_GAP.first;
  if (!before) return previousRow.kind === "more" ? ROW_GAP.more : ROW_GAP.turn;
  if (before === "bubble") return ROW_GAP.reply;
  return before === "line" && shape === "line" ? ROW_GAP.line : ROW_GAP.block;
}

/** What a row reads of its item's blocks, kept by item (an item that did not change is the same object). */
type ItemFacts = { key: string; shape: Shape; height?: { working: boolean; settled: boolean; px: number } };
const itemFacts = new WeakMap<TurnItem, ItemFacts>();

function factsOf(item: TurnItem): ItemFacts {
  let facts = itemFacts.get(item);
  if (!facts) {
    facts = { key: rowKeyOf(item.type === "activity" ? item.blocks[0] : item.block), shape: shapeOf(item) };
    itemFacts.set(item, facts);
  }
  return facts;
}

/** The key a block's row is drawn under: its optimistic key once the echo
 *  renamed it (`Block.rowKey`), else its id. A row on screen never changes key. */
export const rowKeyOf = (block: Block): string => block.rowKey ?? block.id;

/** A settled turn's rows, by its blocks (the same array while the turn reads
 *  the same, `stableTurns`), kept with what else they were built from: its
 *  index, the kind of the row above it, and how its report fold stood
 *  (`foldStamp`). Only the last turn changes as a thread runs, so a send or
 *  a delta rebuilds that turn's rows alone. */
const settledRows = new WeakMap<Block[], { index: number; above: TranscriptRow["kind"] | undefined; foldKey: string | null; fold: string; rows: TranscriptRow[] }>();

type ReportFolds = { open: (key: string) => boolean };

/** How a turn's report fold stands: "" where no folding is asked, "-" with none to draw, else its key and whether it is open. */
function foldStamp(reports: ReportFolds | undefined, key: string | null): string {
  if (!reports) return "";
  return key === null ? "-" : `${key}:${reports.open(key) ? 1 : 0}`;
}

/** What an item holds for the report fold, kept by item. */
type ItemReports = { reports: number; failed: number; asks: boolean };
const itemReports = new WeakMap<TurnItem, ItemReports>();

function reportsOf(item: TurnItem): ItemReports {
  let facts = itemReports.get(item);
  if (!facts) {
    const blocks = item.type === "activity" ? item.blocks : [item.block];
    facts = { reports: 0, failed: 0, asks: false };
    for (const block of blocks) {
      if (isReportBlock(block)) {
        facts.reports++;
        if (reportFailed(block)) facts.failed++;
      }
      if (awaitsUser(block) || (block.review?.outcome === "held" && !block.review.resolved)) facts.asks = true;
    }
    itemReports.set(item, facts);
  }
  return facts;
}

/** The thread's own words: a paragraph or a plan, never a card or a host's line. */
const isWords = (item: TurnItem): boolean => item.type === "block" && (item.block.role === "assistant" || item.block.role === "plan");

/** The fewest reports a fold stands for: one report is its own row and its reply, as before. */
export const REPORT_FOLD_MIN = 2;

/**
 * The stretch of a master's turn that is its threads reporting, as item
 * indexes `[from, to)`: from the first report after the person's message
 * through everything the master did and said for them (each report wakes a
 * turn of its own, and the person wrote none of it). Left out, so they stay
 * in view: the wake turn under way (`live`: from the last report on), else
 * the master's last words with whatever followed them, and a step that
 * waits on the person with everything after it.
 * Null under REPORT_FOLD_MIN reports.
 */
export function reportFoldOf(items: readonly TurnItem[], live: boolean): { from: number; to: number; reports: number; failed: number } | null {
  let from = 0;
  while (from < items.length && reportsOf(items[from]).reports === 0) from++;
  if (from === items.length) return null;
  let to = items.length;
  if (live) {
    to--;
    while (to > from && reportsOf(items[to]).reports === 0) to--;
  } else {
    // The master's last words stay in view, with whatever it ran, raised or was told after them (a note kept, a
    // failure, a quiet wake): the fold ends before them. A newest wake with no words of its own leaves the words
    // of the one before it.
    let words = to - 1;
    while (words > from && !isWords(items[words])) words--;
    if (words > from) to = words;
  }
  let reports = 0;
  let failed = 0;
  for (let i = from; i < to; i++) {
    const facts = reportsOf(items[i]);
    if (facts.asks) {
      to = i;
      break;
    }
    reports += facts.reports;
    failed += facts.failed;
  }
  return reports < REPORT_FOLD_MIN ? null : { from, to, reports, failed };
}

/** The key a turn's report fold is drawn and remembered under: its first folded row's, marked. */
const foldKeyOf = (item: TurnItem): string => `${factsOf(item).key}:reports`;

/**
 * `busy`: the last turn runs, so its last activity row is live. `paused`
 * (options): it is paused mid-turn, so it stays open, with no closing line
 * until it settles, but nothing in it reads as running. Every turn but the
 * last takes its rows from `settledRows` when nothing they read moved.
 * `reports` (options, a master's transcript): each turn's thread reports
 * fold to one row (`reportFoldOf`), followed by the rows it stands for only
 * while `reports.open(key)` says a hand opened it.
 */
export function flattenTurns(
  turns: Block[][],
  busy: boolean,
  options: { loadEarlier?: boolean; paused?: boolean; reports?: ReportFolds } = {},
): TranscriptRows {
  const open = busy || !!options.paused;
  const rows: TranscriptRow[] = [];
  if (options.loadEarlier) rows.push({ kind: "more", key: "more", gap: ROW_GAP.first });
  turns.forEach((blocks, index) => {
    if (blocks[0]?.role === "gap") {
      rows.push({ kind: "later", key: "later", index, gap: rows.length > 0 ? ROW_GAP.turn : ROW_GAP.first });
      return;
    }
    const isLast = index === turns.length - 1;
    const above = rows[rows.length - 1]?.kind;
    const kept = isLast ? undefined : settledRows.get(blocks);
    if (kept && kept.index === index && kept.above === above && kept.fold === foldStamp(options.reports, kept.foldKey)) {
      for (const row of kept.rows) rows.push(row);
      return;
    }
    const first = rows.length;
    const userBlock = turnUser(blocks);
    // A steered turn closes its earlier sections by doneTs alone.
    const durationMs =
      userBlock?.durationMs ??
      (userBlock?.doneTs != null && userBlock.startedAt != null
        ? Math.max(0, userBlock.doneTs - userBlock.startedAt)
        : undefined);
    const turn: TurnInfo = {
      id: rowKeyOf(blocks[0]),
      index,
      isLast,
      settled: !(open && isLast),
      blocks,
      userBlock,
      durationMs,
      startedAt: userBlock?.startedAt,
    };
    const items = turnItems(blocks);
    // An item works while only steps waiting on the person follow it: every
    // item from the last that does not wait on.
    let workFrom = items.length - 1;
    if (open && isLast) while (workFrom >= 0 && waitsOnPerson(items[workFrom])) workFrom--;
    const fold = options.reports ? reportFoldOf(items, open && isLast) : null;
    const foldOpen = !!fold && options.reports!.open(foldKeyOf(items[fold.from]));
    // The shape of the row drawn before this one in its turn: a closed fold's line, not the rows it hides.
    let before: Shape | null = null;
    items.forEach((item, itemIndex) => {
      const facts = factsOf(item);
      if (fold && itemIndex === fold.from) {
        rows.push({ kind: "fold", key: foldKeyOf(item), turn, reports: fold.reports, failed: fold.failed, open: foldOpen, items: items.slice(fold.from, fold.to), gap: gapAbove("line", before, rows[rows.length - 1]) });
        before = "line";
      }
      if (fold && !foldOpen && itemIndex >= fold.from && itemIndex < fold.to) return;
      const gap = gapAbove(facts.shape, before, rows[rows.length - 1]);
      before = facts.shape;
      if (item.type === "activity") {
        rows.push({
          kind: "item",
          key: facts.key,
          turn,
          item,
          live: busy && isLast && itemIndex === items.length - 1,
          working: open && isLast && itemIndex >= workFrom,
          gap,
        });
        return;
      }
      rows.push({ kind: "item", key: facts.key, turn, item, live: false, working: false, gap });
    });
    rows.push({ kind: "end", key: `${turn.id}:end`, turn, gap: ROW_GAP.end });
    if (!isLast) {
      const foldKey = fold ? foldKeyOf(items[fold.from]) : null;
      settledRows.set(blocks, { index, above, foldKey, fold: foldStamp(options.reports, foldKey), rows: rows.slice(first) });
    }
  });
  let map: Map<string, number> | null = null;
  const rowOfBlock = (): Map<string, number> => {
    if (map) return map;
    map = new Map();
    rows.forEach((row, index) => {
      if (row.kind !== "item") return;
      if (row.item.type === "activity") {
        for (const block of row.item.blocks) map!.set(block.id, index);
      } else map!.set(row.item.block.id, index);
    });
    // A block inside a closed fold is shown by the fold's line.
    rows.forEach((row, index) => {
      if (row.kind !== "fold" || row.open) return;
      for (const item of row.items) {
        if (item.type === "activity") for (const block of item.blocks) map!.set(block.id, index);
        else map!.set(item.block.id, index);
      }
    });
    return map;
  };
  return { rows, rowOfBlock };
}

function sameItem(a: TurnItem, b: TurnItem): boolean {
  if (a === b) return true;
  if (a.type === "block") return b.type === "block" && a.block === b.block;
  if (b.type === "block") return false;
  return a.blocks.length === b.blocks.length && a.blocks.every((block, i) => block === b.blocks[i]);
}

function sameTurn(a: TurnInfo, b: TurnInfo): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.index === b.index &&
      a.isLast === b.isLast &&
      a.settled === b.settled &&
      a.blocks === b.blocks &&
      a.userBlock === b.userBlock &&
      a.durationMs === b.durationMs &&
      a.startedAt === b.startedAt)
  );
}

/**
 * Whether a row draws the same as before. Every flatten builds new rows, and
 * a delta into the live turn regroups it, so its other rows come back as new
 * objects holding the same blocks; RowView compares with this instead of
 * identity, so the delta re-renders the row it changed and the closing row.
 * An item row reads its turn's id, index, whether it is the last and whether
 * it is over (a group draws its running calls once it is); the closing row
 * reads the whole turn.
 */
export function sameRow(a: TranscriptRow, b: TranscriptRow): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind || a.key !== b.key || a.gap !== b.gap) return false;
  if (isPagerRow(a) || isPagerRow(b)) return true;
  if (a.kind === "end" || b.kind === "end") return sameTurn(a.turn, b.turn);
  if (a.kind === "fold" || b.kind === "fold") {
    return a.kind === "fold" && b.kind === "fold" && a.reports === b.reports && a.failed === b.failed && a.open === b.open && a.turn.id === b.turn.id;
  }
  return (
    a.live === b.live &&
    a.working === b.working &&
    a.turn.id === b.turn.id &&
    a.turn.index === b.turn.index &&
    a.turn.isLast === b.turn.isLast &&
    a.turn.settled === b.turn.settled &&
    sameItem(a.item, b.item)
  );
}

/** Pixels per wrapped line of prose (14px on 22px), and about how many
 *  characters fit one in the 768px column. */
const PROSE_LINE = 22;
const PROSE_CHARS = 100;
/** Every line row: an action, a group's line, a thought, a notice, the closing line;
 *  a row of an open group's table is 32px, with a 1px rule between two rows
 *  (transcript/stepLine.ts; the frame is drawn over the rows' edges). */
const LINE = 28;
const TABLE_ROW = 32;
/** How many rows a group shows while it works on its own (a thought counts). */
export const GROUP_WINDOW = 5;

/**
 * A row's height before it is measured, its gap included: close enough
 * that the scrollbar and the window's reach are right to within a screen,
 * never exact. A row that draws nothing (a closing row with no line, a run
 * of thoughts alone, one call the working line tells) is 0, gap and all.
 * Kept by row: a settled turn's rows are the same objects from one flatten
 * to the next (`settledRows`), so a send reads the text of the rows it built.
 */
export function estimateRowHeight(row: TranscriptRow): number {
  let height = estimates.get(row);
  if (height === undefined) estimates.set(row, (height = estimateOf(row)));
  return height;
}

const estimates = new WeakMap<TranscriptRow, number>();

function estimateOf(row: TranscriptRow): number {
  if (isPagerRow(row) || row.kind === "fold") return row.gap + LINE;
  if (row.kind === "end") return row.turn.durationMs != null || row.turn.isLast ? row.gap + LINE : 0;
  const facts = factsOf(row.item);
  const { working } = row;
  const { settled } = row.turn;
  let kept = facts.height;
  if (!kept || kept.working !== working || kept.settled !== settled) {
    kept = facts.height = { working, settled, px: itemHeight(row.item, working, settled) };
  }
  return kept.px ? row.gap + kept.px : 0;
}

function itemHeight(item: TurnItem, working: boolean, settled: boolean): number {
  if (item.type === "activity") {
    // The rows ActionGroup draws: no thought (a hand opens those), and no
    // call the working line tells while the turn is open; a step counts its
    // own rows (a wait's outcomes, a batch spawn's children). A lone run is
    // those rows; a group is its line, open on its newest five rows while
    // the turn works in it, else closed.
    const rows = (b: Block) => (isStepBlock(b) ? stepRows(b) : 1);
    const shown = item.blocks.filter((b) => !isThinkingBlock(b) && (settled || !toldByWorkingLine(b))).reduce((n, b) => n + rows(b), 0);
    if (item.blocks.reduce((n, b) => n + (isStepBlock(b) ? stepRows(b) : 0), 0) <= 1) return LINE * shown;
    const open = Math.min(GROUP_WINDOW, shown);
    return working && open ? LINE + (TABLE_ROW + 1) * open - 1 : LINE;
  }
  const block = item.block;
  switch (block.role) {
    case "user": {
      // The bubble's 8px padding top and bottom, 22px a line (12 at most),
      // an attachment strip, and the preamble's 24px line 4px above.
      const lines = Math.min(12, Math.max(1, block.text.split("\n").length));
      return 16 + PROSE_LINE * lines + (block.attachments?.length ? 40 : 0) + (block.preamble ? 28 : 0);
    }
    case "tool":
    case "approval":
      return LINE + (block.question ? 160 : 0);
    case "assistant":
    case "plan": {
      const text = block.text;
      const fences = (text.match(/```/g)?.length ?? 0) / 2;
      const lines = text.split("\n").reduce(
        (n, line) => n + Math.max(1, Math.ceil(line.length / PROSE_CHARS)),
        0,
      );
      return PROSE_LINE * lines + 40 * fences;
    }
    case "system":
      return isErrorBlock(block) ? 88 : LINE;
    default:
      return LINE;
  }
}
