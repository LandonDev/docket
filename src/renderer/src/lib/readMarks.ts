import type { SeenMap, HostMarks } from "./sessionSeen";

/**
 * The hosts' read marks on the desktop (CLAUDE.md "Read and unread: the
 * host's mark"). A host that keeps them sends `readAt` on every thread's
 * meta; a thread reads unread while its `updatedAt` is past that mark, on
 * every client alike. This module:
 * - collects the marks off the metas into one map `sessionSeen` lays over
 *   this window's own (a thread whose host sends none is left to the window);
 * - writes the mark when the person sees a thread: the thread they are
 *   looking at (the focused pane, the window focused, the person at the
 *   machine: `FocusSignal.attended`), again as its updatedAt moves, and every
 *   thread Mark all read names;
 * - coalesces those writes per host into one `session.markRead` a beat after
 *   the last (`QUIET_MS`, never later than `MAX_WAIT_MS` after the first),
 *   holding them while the host's link is down and sending them when it opens.
 * The window's own on-screen thread is left out of the overlay, so it never
 * reads unread under the person while a write is on its way, and a write not
 * yet heard back covers its thread meanwhile (`pending`).
 */

export const QUIET_MS = 1500;
export const MAX_WAIT_MS = 5000;
/** At most this many marks in one request (the contract caps at 5,000). */
export const BATCH = 2000;

export type MarkMeta = { id: string; updatedAt: number; readAt?: number; unreadVersion?: number };

export type MarkLink = {
  readonly connected: boolean;
  request(method: string, params: unknown, options?: { retry?: boolean }): Promise<unknown>;
  onOpen(listener: () => void): () => void;
};

export type ReadMarksDeps = {
  metas(): readonly MarkMeta[];
  metaOf(id: string): MarkMeta | null;
  environmentOf(id: string): string | undefined;
  /** Fires once per meta flush with the ids that changed or left. */
  onMetaChange(listener: (ids: ReadonlySet<string>) => void): () => void;
  linkOf(environmentId: string): MarkLink | undefined;
  /** The thread the person looks at, the one on screen, and their changes. */
  attended(): string | null;
  mayRead?(): boolean;
  /** The enabled frame requires a visible, attended pane and exact marks. */
  exact?(): boolean;
  canOperate?(environmentId: string): boolean;
  bulkIds?(ids: readonly string[]): readonly string[];
  shown(): string | null;
  onFocusChange(listener: () => void): () => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

type Mark = { sessionId: string; at: number; unreadVersion?: number };
type HostQueue = { items: Map<string, Mark>; first: number | null; timer: unknown; offOpen: (() => void) | null };

export type ReadMarks = HostMarks & { dispose(): void; flushNow(): Promise<void> };

export function createReadMarks(deps: ReadMarksDeps): ReadMarks {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const listeners = new Set<(ids?: ReadonlySet<string>) => void>();
  /** Each mark-keeping host's mark, by thread. */
  const hostRead = new Map<string, number>();
  /** What this window sent and has not heard back yet, by thread. */
  const pending = new Map<string, Mark>();
  const versions = new Map<string, number>();
  let held: string | null = null;
  let disposed = false;
  const queues = new Map<string, HostQueue>();
  let snapshot: SeenMap | null = null;
  let shownId = deps.shown();

  /** `ids`: the threads whose overlay entry may have moved. */
  const notify = (ids: ReadonlySet<string>) => {
    snapshot = null;
    for (const listener of listeners) listener(ids);
  };

  function cancel(id: string) {
    if (pending.delete(id)) for (const queue of queues.values()) queue.items.delete(id);
  }

  /** Folds a meta's mark in; true when the overlay moved. */
  const take = (id: string, meta: MarkMeta | null): boolean => {
    const before = hostRead.get(id);
    if (!meta || meta.readAt === undefined) {
      cancel(id);
      versions.delete(id);
      if (before === undefined) return false;
      hostRead.delete(id);
      return true;
    }
    const version = versions.get(id);
    const reset = deps.exact?.() && before !== undefined && (
      meta.unreadVersion === undefined ? meta.readAt < before : version !== undefined && version !== meta.unreadVersion
    );
    if (meta.unreadVersion !== undefined) versions.set(id, meta.unreadVersion);
    else versions.delete(id);
    const want = pending.get(id);
    if (reset) {
      cancel(id);
      if (meta.readAt === 0 && deps.attended() === id) held = id;
    } else if (want && meta.readAt >= Math.min(want.at, meta.updatedAt)) cancel(id);
    if (!reset && before === meta.readAt) return false;
    if (meta.readAt > 0 && held === id) held = null;
    hostRead.set(id, meta.readAt);
    return true;
  };

  for (const meta of deps.metas()) take(meta.id, meta);

  const send = async (environmentId: string): Promise<void> => {
    const queue = queues.get(environmentId);
    if (!queue || queue.items.size === 0) return;
    if (queue.timer != null) clearTimer(queue.timer);
    queue.timer = null;
    const link = deps.linkOf(environmentId);
    if (!link?.connected) {
      // Held until the host's link opens again.
      if (link && !queue.offOpen) queue.offOpen = link.onOpen(() => void send(environmentId));
      return;
    }
    queue.offOpen?.();
    queue.offOpen = null;
    const items = [...queue.items.values()];
    queue.items.clear();
    queue.first = null;
    for (let i = 0; i < items.length; i += BATCH) {
      if (disposed) return;
      const chunk = items.slice(i, i + BATCH).filter((mark) => {
        const id = mark.sessionId;
        if (pending.get(id) !== mark) return false;
        if (deps.environmentOf(id) === environmentId && deps.canOperate?.(environmentId) !== false) return true;
        cancel(id);
        notify(new Set([id]));
        return false;
      });
      if (!chunk.length) continue;
      try {
        await link.request("session.markRead", { items: chunk }, { retry: false });
      } catch (error) {
        if (disposed) return;
        if (/forbidden|unauthorized/i.test(String(error))) {
          for (const mark of chunk) if (pending.get(mark.sessionId) === mark) cancel(mark.sessionId);
          notify(new Set(chunk.map((mark) => mark.sessionId)));
          continue;
        }
        // Not delivered for sure: back in line for the next open or mark.
        for (const mark of chunk) {
          if (pending.get(mark.sessionId) === mark) queue.items.set(mark.sessionId, mark);
        }
        if (queue.items.size && !queue.offOpen) queue.offOpen = link.onOpen(() => void send(environmentId));
      }
    }
  };

  const schedule = (environmentId: string) => {
    const queue = queues.get(environmentId)!;
    const now = Date.now();
    queue.first ??= now;
    if (queue.timer != null) clearTimer(queue.timer);
    const wait = Math.max(0, Math.min(QUIET_MS, queue.first + MAX_WAIT_MS - now));
    queue.timer = setTimer(() => void send(environmentId), wait);
  };

  const read = (ids: Iterable<string>, at?: number) => {
    const moved = new Set<string>();
    const touched = new Set<string>();
    for (const id of ids) {
      const meta = id ? deps.metaOf(id) : null;
      if (!meta || meta.readAt === undefined) continue; // the host keeps no marks: the window's map answers
      const mark = Math.min(at ?? meta.updatedAt, meta.updatedAt);
      if (mark <= Math.max(meta.readAt, pending.get(id)?.at ?? -1)) continue;
      const environmentId = deps.environmentOf(id);
      if (!environmentId || deps.canOperate?.(environmentId) === false) continue;
      const item: Mark = { sessionId: id, at: mark };
      if (deps.exact?.() && meta.unreadVersion !== undefined) item.unreadVersion = meta.unreadVersion;
      pending.set(id, item);
      let queue = queues.get(environmentId);
      if (!queue) queues.set(environmentId, (queue = { items: new Map(), first: null, timer: null, offOpen: null }));
      queue.items.set(id, item);
      touched.add(environmentId);
      if (id !== shownId) moved.add(id);
    }
    for (const environmentId of touched) schedule(environmentId);
    if (moved.size > 0) notify(moved);
  };

  // The thread the person looks at is read, and stays read as it moves.
  let attendedId = deps.attended();
  const readAttended = () => {
    if (!attendedId || deps.mayRead?.() === false) return;
    if (deps.exact?.() && (held === attendedId || deps.shown() !== attendedId || deps.attended() !== attendedId)) return;
    read([attendedId]);
  };
  readAttended();

  const offMeta = deps.onMetaChange((ids) => {
    const moved = new Set<string>();
    // The on-screen thread is out of the overlay: its moves repaint nothing.
    for (const id of ids) if (take(id, deps.metaOf(id)) && id !== shownId) moved.add(id);
    if (attendedId && ids.has(attendedId)) readAttended();
    if (moved.size > 0) notify(moved);
  });
  const offFocus = deps.onFocusChange(() => {
    const leaving = attendedId;
    attendedId = deps.attended();
    // Never sample a hidden pane on departure. Its last observed update is already queued.
    if (held && deps.shown() !== held) held = null;
    if (!deps.exact?.() && leaving && leaving !== attendedId && deps.mayRead?.() !== false) read([leaving]);
    readAttended();
    const shown = deps.shown();
    if (shown !== shownId) {
      const swapped = new Set([shownId, shown].filter((id): id is string => !!id));
      shownId = shown;
      notify(swapped);
    }
  });

  return {
    marks() {
      if (snapshot) return snapshot;
      const out: SeenMap = {};
      for (const [id, at] of hostRead) out[id] = Math.max(at, pending.get(id)?.at ?? 0);
      // The window's own on-screen thread is the window's to say.
      if (shownId) delete out[shownId];
      return (snapshot = out);
    },
    markOf(id) {
      const at = id === shownId ? undefined : hostRead.get(id);
      return at === undefined ? undefined : Math.max(at, pending.get(id)?.at ?? 0);
    },
    updatedAtOf(id) {
      return deps.metaOf(id)?.updatedAt;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read(ids, at) {
      if (deps.exact?.() && deps.bulkIds) read(deps.bulkIds([...ids]));
      else read(ids, at);
    },
    async flushNow() {
      await Promise.all([...queues.keys()].map((environmentId) => send(environmentId)));
    },
    dispose() {
      disposed = true;
      offMeta();
      offFocus();
      for (const queue of queues.values()) {
        if (queue.timer != null) clearTimer(queue.timer);
        queue.offOpen?.();
      }
      listeners.clear();
    },
  };
}
