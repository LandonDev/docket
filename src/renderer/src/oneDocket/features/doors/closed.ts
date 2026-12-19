import { useSyncExternalStore } from "react";
import type { UpdateRowState } from "../../../chrome/UpdateRow";

/**
 * The notices he closed, by notice: what each showed when he closed it. A
 * notice stays hidden while it still shows that; a notice that shows
 * something else (a newer version, a limit that came back, another watcher)
 * is drawn again. Kept in localStorage, as the boot-resume line's seen mark
 * is: per computer, across this app's windows and launches. Closing a notice
 * only hides it.
 */
const KEY = "docket.notices.closed.v1";

type Closed = Readonly<Record<string, string>>;

const NONE: Closed = {};
let raw: string | null | undefined;
let closed: Closed = NONE;
const listeners = new Set<() => void>();

function parse(text: string | null): Closed {
  if (!text) return NONE;
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return NONE;
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return NONE;
  }
}

function read(): Closed {
  let text: string | null = null;
  try {
    text = localStorage.getItem(KEY);
  } catch {
    // No store: a close lasts as long as the window.
    return closed;
  }
  if (text !== raw) {
    raw = text;
    closed = parse(text);
  }
  return closed;
}

function write(next: Closed): void {
  closed = next;
  raw = Object.keys(next).length > 0 ? JSON.stringify(next) : null;
  try {
    if (raw) localStorage.setItem(KEY, raw);
    else localStorage.removeItem(KEY);
  } catch {
    // Private mode or a full store: the close holds in this window.
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  // Another window's close: the store says it here.
  const heard = (event: StorageEvent): void => {
    if (event.key === KEY || event.key === null) l();
  };
  listeners.add(l);
  window.addEventListener("storage", heard);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", heard);
  };
}

/** Hide `notice` while it shows `shown`. */
export function closeNotice(notice: string, shown: string): void {
  const now = read();
  if (now[notice] !== shown) write({ ...now, [notice]: shown });
}

/** The state `notice` spoke of is over: its next showing is a new one. */
export function forgetNotice(notice: string): void {
  const { [notice]: gone, ...rest } = read();
  if (gone !== undefined) write(rest);
}

/** What `notice` showed when he closed it; undefined when it is not closed. */
export function useClosed(notice: string): string | undefined {
  return useSyncExternalStore(subscribe, () => read()[notice]);
}

/** Every closed notice: the limit lines read theirs by key. */
export function useAllClosed(): Closed {
  return useSyncExternalStore(subscribe, read);
}

/**
 * What the update row shows, for a close: the version it offers, downloads
 * or has ready, so the next release is a new notice; a failed update is not
 * the offer he closed. Null for the rows that take no close: the check (not
 * drawn here), its few seconds of Checking…, and Updated to 1.0.N, which
 * has its own dismissal.
 */
export function updateShown(state: UpdateRowState, version = ""): string | null {
  switch (state.kind) {
    case "available":
      return `${state.retry ? "retry" : "available"}:${state.version}`;
    case "downloading":
      return `downloading:${version}`;
    case "ready":
      return `ready:${state.subject ?? version}`;
    default:
      return null;
  }
}

type Watcher = { id: string; driving?: boolean };

/** Who watches, and whether one of them drives: a close covers these viewers at this reach. */
export function watchShown(watchers: readonly Watcher[]): string {
  return JSON.stringify([watchers.some((w) => w.driving), ...watchers.map((w) => w.id).sort()]);
}

/** A closed watch sign stays closed while no one new watches and no one has taken the controls since. */
export function watchClosed(was: string | undefined, watchers: readonly Watcher[]): boolean {
  const [drove, ...ids] = list(was);
  if (ids.length === 0) return false;
  return (drove === true || !watchers.some((w) => w.driving)) && watchers.every((w) => ids.includes(w.id));
}

type Line = { title?: string; resetsAt: number | null; ids: readonly string[]; presses: { resume: readonly string[] } };

/** Two reads of one reset: the host's reads of a limit's end move by minutes, a new limit's by hours. */
const SAME_RESET_MS = 30 * 60_000;

/** A limit line is out until its reset, or back: its threads can go on. */
const back = (line: Line): boolean => line.resetsAt === null && line.presses.resume.length > 0;

/** What a limit line shows, for a close: out or back, the reset it waits for, and its threads. */
export function limitShown(line: Line): string {
  return JSON.stringify([back(line), line.resetsAt, ...line.ids]);
}

/**
 * A closed limit line. Out: hidden until that reset, however many more
 * threads stop on it; the limit coming back is news, and is drawn. Back:
 * an event, hidden for good; only a thread that was not in it (a later
 * limit's) draws the line again.
 */
export function limitClosed(was: string | undefined, line: Line): boolean {
  const [wasBack, at, ...ids] = list(was);
  if (ids.length === 0 || wasBack !== back(line)) return false;
  if (wasBack) return line.ids.every((id) => ids.includes(id));
  const sameReset = at === line.resetsAt || (typeof at === "number" && line.resetsAt !== null && Math.abs(at - line.resetsAt) < SAME_RESET_MS);
  return sameReset && line.ids.some((id) => ids.includes(id));
}

function list(text: string | undefined): unknown[] {
  if (!text) return [];
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/** Test seam. */
export function resetClosed(): void {
  raw = undefined;
  closed = NONE;
}
