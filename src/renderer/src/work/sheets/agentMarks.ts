import { useEffect, useMemo, useRef, useState } from "react";
import type { SheetHandle, SheetMark, SheetPresence, SheetRange } from "work-kit/sheet";
import type { CanvasItem } from "@shared/work";
import type { SheetMutationJson } from "@shared/contract-work-sheets";
import { WRITTEN } from "../../lib/ease";
import { sessionStore } from "../../lib/tcserver/store";
import { useWatchState, watchOf } from "../canvas/store";
import { onRejoin } from "../watch/follow";
import { agentHues, agentsOn, busyOf, useBusyKey } from "../watch/touches";
import type { SheetSync } from "./sync";

/**
 * An agent's work, marked on a sheet's grid (docs/DESIGN.md "Presence", docs/agents/work-subagent-file.md "The view"):
 * the cells of each op an agent made, as the grid laid it from elsewhere (`SheetSync.onApplied`, read by its `by`),
 * tinted `add-bg-soft` at once (the grid's `recent` mark, under every review mark) and let go when `WRITTEN`'s hold and
 * fade end; and the agent among the grid's presence, a 2px outline in its hue on the cells it last wrote, named for its
 * thread (the shown subagent's own outline unnamed: its view's head names it), while it is at work on the item as the
 * seat's touches say (work/watch/touches.ts: the bar's faces read the same).
 * A subagent's view that follows it brings each of its writes into view (`showRange`: the tab picked first, a range
 * already in view left where it is), and the last one again on a rejoin; one owed before the grid is up waits for it,
 * and his taking over (the view leaves Follow) drops it.
 */

const SET_RANGE_VALUES = "sheet.mutation.set-range-values";

/** The thread an op's principal names, when an agent made it (`agent:<host>:<session>`, shared/work/ids.ts). */
export function agentOf(by: string): string | null {
  return /^agent:[^:]+:(.+)$/.exec(by)?.[1] ?? null;
}

/** The cells each mutation of an op wrote, one box a mutation; a change with no cells of its own (a style, a rule) has none. */
export function writtenRanges(mutations: readonly SheetMutationJson[]): SheetRange[] {
  return mutations.flatMap((m): SheetRange[] => {
    const p = m.params as { subUnitId?: string; cellValue?: Record<string, Record<string, unknown>> } | undefined;
    if (m.id !== SET_RANGE_VALUES || !p?.subUnitId || !p.cellValue) return [];
    const rows = Object.keys(p.cellValue).map(Number);
    const cols = Object.values(p.cellValue).flatMap((row) => Object.keys(row ?? {}).map(Number));
    if (!rows.length || !cols.length) return [];
    return [{ sheet: p.subUnitId, startRow: Math.min(...rows), endRow: Math.max(...rows), startColumn: Math.min(...cols), endColumn: Math.max(...cols) }];
  });
}

interface Written {
  id: string;
  range: SheetRange;
  until: number;
}

/**
 * Brings a range into view without touching his selection: the grid's own `reveal` selects what it shows, so this asks
 * Univer's Facade (`handle.api`, what the handle does not name) to pick the range's tab and scroll to it, gliding for
 * `ms`, and leaves a range already in view where it is. The glide's curve is Univer's.
 */
export function showRange(handle: SheetHandle, range: SheetRange, ms = 0): void {
  const book = handle.api?.getActiveWorkbook();
  const sheet = book?.getSheetBySheetId(range.sheet);
  if (!book || !sheet) return;
  if (book.getActiveSheet()?.getSheetId() !== range.sheet) sheet.activate();
  const view = sheet.getVisibleRange();
  const inView = !!view && range.startRow >= view.startRow && range.endRow <= view.endRow && range.startColumn >= view.startColumn && range.endColumn <= view.endColumn;
  if (!inView) sheet.scrollToCell(Math.max(0, range.startRow - 3), Math.max(0, range.startColumn - 1), ms);
}

export function useAgentMarks({ sync, item, env, handle, people }: { sync: SheetSync; item: CanvasItem; env: string; handle: SheetHandle | null; people: readonly SheetPresence[] }): { marks: SheetMark[]; presence: SheetPresence[] } {
  const [written, setWritten] = useState<readonly Written[]>([]);
  // The last range each agent wrote here lives with the item's sync, so it outlives this body (a tab shown again, a rejoin).
  const [last, setLast] = useState<ReadonlyMap<string, SheetRange>>(() => new Map(sync.agentLast));
  const busyKey = useBusyKey(env, item.sessionId);
  const [now, setNow] = useState(() => Date.now());
  const watch = useWatchState(item.sessionId);
  const following = watch?.following ? watch.child : null;
  // A reveal owed to the followed subagent: laid on the grid once it is up, dropped when he takes over.
  const owed = useRef<SheetRange | null>(null);
  const reveal = (range: SheetRange | undefined): void => {
    if (!range) return;
    owed.current = range;
    if (handle) {
      owed.current = null;
      // At once: Univer glides only on its own curve and gives the seat no way to stop it, so nothing is left in flight.
      showRange(handle, range);
    }
  };
  const revealRef = useRef(reveal);
  useEffect(() => {
    revealRef.current = reveal;
  });
  useEffect(() => {
    if (!following) owed.current = null;
  }, [following]);
  const lastRef = useRef(last);
  useEffect(() => {
    lastRef.current = last;
  }, [last]);

  useEffect(
    () =>
      sync.onApplied(({ by, mutations }) => {
        const agent = agentOf(by);
        const ranges = agent ? writtenRanges(mutations) : [];
        if (!agent || !ranges.length) return;
        const at = Date.now();
        const until = at + WRITTEN.holdMs + WRITTEN.fadeMs;
        setWritten((prev) => [...prev.filter((w) => w.until > at), ...ranges.map((range, i) => ({ id: `written-${agent}-${at}-${i}`, range, until }))]);
        sync.agentLast.set(agent, ranges.at(-1)!);
        setLast((prev) => new Map(prev).set(agent, ranges.at(-1)!));
        setNow(at);
        // Read from the store at the moment the write lands: a takeover just made moves nothing.
        const now = watchOf(item.sessionId);
        if (now?.following && now.child === agent) revealRef.current(ranges.at(-1));
      }),
    [sync, item.sessionId],
  );
  // Following again brings the subagent's last write into view.
  // Read from the store: the rejoin is told before the view renders again.
  useEffect(
    () =>
      onRejoin(item.sessionId, item.id, () => {
        const now = watchOf(item.sessionId);
        if (!now?.following) return;
        revealRef.current(sync.agentLast.get(now.child) ?? lastRef.current.get(now.child));
      }),
    [item.sessionId, item.id, sync],
  );
  // A grid that comes up after a write it was owed shows it.
  useEffect(() => {
    if (handle && owed.current && watchOf(item.sessionId)?.following) reveal(owed.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new grid lays what is owed
  }, [handle]);

  // One timer: the next tint to let go.
  useEffect(() => {
    const ends = written.map((w) => w.until).filter((t) => t > now);
    if (!ends.length) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(...ends) - now);
    return () => clearTimeout(timer);
  }, [written, now]);

  const shown = watch?.child ?? null;
  const marks = useMemo(() => written.filter((w) => w.until > now).map((w): SheetMark => ({ id: w.id, range: w.range, kind: "recent" })), [written, now]);
  const presence = useMemo(() => {
    const busy = busyOf(busyKey).get(item.id) ?? [];
    const agents = busy.flatMap((by) => {
      const range = last.get(by);
      return range ? [[by, range] as const] : [];
    });
    if (!agents.length) return people as SheetPresence[];
    const order = [...new Set([...agentsOn(env, item.sessionId, item.id), ...last.keys()])];
    const hues = agentHues(order, people.map((p) => p.hue));
    return [...people, ...agents.map(([by, range]): SheetPresence => ({ id: `agent:${by}`, name: by === shown ? "" : sessionStore.metaOf(by)?.title || "Subagent", hue: hues.get(by) ?? 1, range }))];
  }, [people, last, busyKey, env, item.sessionId, item.id, shown]);
  return { marks, presence };
}
