import type { BatchState } from "@server/shared/contract-batch";
import { qualifies, type BatchAction, type BatchScope } from "../../../lib/threadBatch";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { doneRows, type HostIdOf } from "./boardActions";

/**
 * The rows he selected on a master's board (docs/LAYOUT.md "Master",
 * "Selection"), pure. The Files place's rule (DESIGN.md): ⌘ adds or takes
 * one, Shift takes the run from the row he last picked, ⌘A all, Escape
 * none; a plain click still opens the thread. Only threads are selected: a
 * step, a limit and what the master raised have one press of their own.
 * The fleet switches then act on the selection as they do on a project or
 * a host (`selectionScope`, lib/threadBatch.ts).
 */

/** The selected rows by the id of the thread each shows, and the row a run is measured from. By thread, not by the
 *  row's key: a plan's row is taken over by its build, and a build he never picked is not selected. */
export type Selection = { keys: ReadonlySet<string>; anchor: string | null };

export const NO_SELECTION: Selection = { keys: new Set(), anchor: null };

export type PickHow = "one" | "run";

/**
 * A pick. `one` adds the row or takes it out and makes it the anchor. `run`
 * selects from the anchor to the row, both in, in the list's order, and
 * keeps the anchor; with no anchor on the list it runs from `from` (the row
 * the keyboard left), else it is the row alone.
 */
export function pick(selection: Selection, order: readonly string[], key: string, how: PickHow, from?: string): Selection {
  if (!order.includes(key)) return selection;
  if (how === "one") {
    const keys = new Set(selection.keys);
    if (!keys.delete(key)) keys.add(key);
    return { keys, anchor: key };
  }
  const anchor = selection.anchor !== null && order.includes(selection.anchor) ? selection.anchor : from !== undefined && order.includes(from) ? from : key;
  const a = order.indexOf(anchor);
  const b = order.indexOf(key);
  return { keys: new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)), anchor };
}

/** Every row the list shows. */
export function pickAll(order: readonly string[]): Selection {
  return order.length ? { keys: new Set(order), anchor: order[0] } : NO_SELECTION;
}

/** The selection less the rows the list no longer shows (archived, folded away): the same object while none left. */
export function prune(selection: Selection, order: readonly string[]): Selection {
  if (selection.keys.size === 0) return selection;
  const shown = new Set(order);
  const keys = [...selection.keys].filter((key) => shown.has(key));
  if (keys.length === selection.keys.size) return selection;
  if (keys.length === 0) return NO_SELECTION;
  return { keys: new Set(keys), anchor: selection.anchor !== null && shown.has(selection.anchor) ? selection.anchor : null };
}

/** The next thread row from `key` in the list's order, up or down; null at the list's end. */
export function stepFrom(order: readonly string[], key: string, by: 1 | -1): string | null {
  const at = order.indexOf(key);
  return at < 0 ? null : (order[at + by] ?? null);
}

// ── the fleet switches over a selection ─────────────────────────────────

/** The switches the selection's bar and menu offer. Archive done is not one (I R14-S1): it is the batch's whole-list
 *  act and lives in Batch actions alone, so a press over a selection never reaches a row outside it. */
export const SELECTION_ACTIONS: readonly BatchAction[] = ["pause", "resume", "stop"];

type SelectedRow = { meta: SessionMeta };

/** The selection as a scope of the fleet switches: the threads by id, fixed at his press, and the ones their host
 *  counts done whenever it is asked (`batch` reads the batch's state as it stands then). */
export function selectionScope(rows: readonly SelectedRow[], batch: () => Pick<BatchState, "done" | "blocked"> | null | undefined, hostIdOf?: HostIdOf): Extract<BatchScope, { kind: "threads" }> {
  return { kind: "threads", ids: rows.map((r) => r.meta.id), done: () => doneRows(rows, batch(), hostIdOf).map((r) => r.meta.id) };
}

/** How many of the selected rows each switch would reach now: a switch with none rests. Pause, Resume and Stop by
 *  the fleet's own rule; Archive done by the host's word for the batch. */
export function selectionCounts(rows: readonly SelectedRow[], batch?: Pick<BatchState, "done" | "blocked"> | null, hostIdOf?: HostIdOf, now = Date.now()): Record<BatchAction, number> {
  const count = (action: BatchAction) => rows.filter((r) => qualifies(action, r.meta, {}, 0, now)).length;
  return { pause: count("pause"), resume: count("resume"), stop: count("stop"), archiveDone: doneRows(rows, batch, hostIdOf).length };
}

/** "3 selected": the bar's one fact. */
export const selectedWords = (n: number): string => `${String(n)} selected`;
