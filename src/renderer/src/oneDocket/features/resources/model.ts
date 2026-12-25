import type { MadeKind, MadeList, MadeRow, MadeScope, MadeVersion } from "@shared/contract-resources-made";

/**
 * The Resources list's model (docs/agents/resources.md): rows from every computer that holds a thread of the
 * scope, merged newest first, grouped by day the way look A draws them. Pure, so the tests read it whole.
 */

/** A host's row, with the host it came from. */
export type Made = MadeRow & { environmentId: string };

/** Who to ask: one computer and the scope as that computer names it. */
export type Ask = { environmentId: string; scope: MadeScope };

export const KIND_ORDER: readonly MadeKind[] = ["run", "page", "looks", "plan", "report", "document", "sheet", "deck", "board", "file"];

export const KIND_WORD: Record<MadeKind, { one: string; many: string }> = {
  file: { one: "File", many: "Files" },
  page: { one: "Page", many: "Pages" },
  looks: { one: "Pictures", many: "Pictures" },
  plan: { one: "Plan", many: "Plans" },
  report: { one: "Report", many: "Reports" },
  document: { one: "Document", many: "Documents" },
  sheet: { one: "Sheet", many: "Sheets" },
  deck: { one: "Deck", many: "Decks" },
  run: { one: "Run record", many: "Run records" },
  board: { one: "Board", many: "Boards" },
};

/** The kind and what it holds, the row's second line: "Pictures, 4 pictures" (or "1 picture") reads twice, so a count that repeats the kind's word stands alone. */
export function kindFact(row: Pick<MadeRow, "kind" | "count">): string {
  const word = KIND_WORD[row.kind].one;
  if (!row.count) return word;
  const count = `${row.count.n} ${row.count.noun}`;
  const [noun, kind] = [row.count.noun.toLowerCase(), word.toLowerCase()];
  return noun.startsWith(kind) || kind.startsWith(noun) ? count : `${word}, ${count}`;
}

/** A row's second line where the pane is wide: a master's page says what it was about after its kind. */
export const factLine = (row: Pick<MadeRow, "kind" | "count" | "about">): string => (row.about ? `${KIND_WORD[row.kind].one}: ${row.about}` : kindFact(row));

/** An earlier page under a row's title, as a row of its own: the thread and the house are the row's. */
export const versionRow = (row: Made, version: MadeVersion): Made => ({ ...row, previews: undefined, earlier: undefined, about: undefined, pinned: false, filed: false, ...version });

/** The live page a master's row draws and opens, in its thread's own store. */
export function livePage(row: Made): { sessionId: string; pageId: string } | null {
  if (row.open.at === "page") return row.open;
  const from = `page:${row.by.sessionId}:`;
  return row.shown && row.id.startsWith(from) ? { sessionId: row.by.sessionId, pageId: row.id.slice(from.length) } : null;
}

const newest = (a: Made, b: Made): number => Number(!!b.pinned) - Number(!!a.pinned) || b.changedAt - a.changedAt || (a.environmentId + a.id < b.environmentId + b.id ? -1 : 1);

/**
 * Every list's pages as one list, newest first, no row twice. A list with a page left has read only down to its last
 * row, so nothing older than the newest such edge is shown yet: rows past it could be missing from that list and
 * would break the order (a list's older day shown while another's newer one waits).
 */
export function merge(lists: readonly { environmentId: string; list: Pick<MadeList, "rows" | "next"> }[]): Made[] {
  const stamp = (m: MadeRow) => m.changedAt + (m.pinned ? 1e15 : 0);
  let edge = -Infinity;
  for (const { list } of lists) {
    const last = list.rows[list.rows.length - 1];
    if (list.next && last) edge = Math.max(edge, stamp(last));
  }
  const seen = new Set<string>();
  const out: Made[] = [];
  for (const { environmentId, list } of lists) {
    for (const row of list.rows) {
      const key = environmentId + "\u0000" + row.id;
      if (seen.has(key) || stamp(row) < edge) continue;
      seen.add(key);
      out.push({ ...row, environmentId });
    }
  }
  return out.sort(newest);
}

/** Every computer's counts as one. */
export function sumCounts(lists: readonly Pick<MadeList, "counts">[]): Partial<Record<MadeKind, number>> {
  const out: Partial<Record<MadeKind, number>> = {};
  for (const list of lists) for (const kind of KIND_ORDER) if (list.counts[kind]) out[kind] = (out[kind] ?? 0) + list.counts[kind]!;
  return out;
}

const dayStart = (t: number): number => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const monthWords = new Map<string, Intl.DateTimeFormat>();
function monthOf(t: number, now: number, locale?: string): string {
  const sameYear = new Date(t).getFullYear() === new Date(now).getFullYear();
  const key = `${locale ?? ""}:${sameYear}`;
  let fmt = monthWords.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, sameYear ? { month: "long" } : { month: "long", year: "numeric" });
    monthWords.set(key, fmt);
  }
  return fmt.format(t);
}

/** The heading a time falls under: Today, Yesterday, Earlier this week, Earlier this month, then the month. */
export function dayGroup(t: number, now = Date.now(), locale?: string): string {
  const today = dayStart(now);
  const day = dayStart(t);
  if (day >= today) return "Today";
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day >= yesterday.getTime()) return "Yesterday";
  const week = new Date(today);
  week.setDate(week.getDate() - ((week.getDay() + 6) % 7));
  if (day >= week.getTime()) return "Earlier this week";
  const n = new Date(now);
  const d = new Date(t);
  if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth()) return "Earlier this month";
  return monthOf(t, now, locale);
}

/** Rows under their day headings, in order. A heading with no row is not drawn. */
export function byDay<T extends Pick<MadeRow, "changedAt" | "pinned">>(rows: readonly T[], now = Date.now(), locale?: string): { name: string; rows: T[] }[] {
  const groups: { name: string; rows: T[] }[] = [];
  for (const row of rows) {
    const name = row.pinned ? "Pinned" : dayGroup(row.changedAt, now, locale);
    const last = groups[groups.length - 1];
    if (last?.name === name) last.rows.push(row);
    else groups.push({ name, rows: [row] });
  }
  return groups;
}

/** Whether a group's times read as a clock: today's and yesterday's say the hour, older ones the day. */
export const clockGroup = (name: string): boolean => name === "Today" || name === "Yesterday";

/** The two views of one screen. */
export type MadeView = "list" | "previews";
const VIEW_KEY = "docket.resources.view.";

/** The view he left a scope on, kept by this window (as Beside thread is): the list unless he chose previews. */
export function viewOf(scopeKey: string, store: Pick<Storage, "getItem"> | null = globalThis.localStorage ?? null): MadeView {
  try {
    return store?.getItem(VIEW_KEY + scopeKey) === "previews" ? "previews" : "list";
  } catch {
    return "list";
  }
}

export function keepView(scopeKey: string, view: MadeView, store: Pick<Storage, "setItem" | "removeItem"> | null = globalThis.localStorage ?? null): void {
  try {
    if (view === "list") store?.removeItem(VIEW_KEY + scopeKey);
    else store?.setItem(VIEW_KEY + scopeKey, view);
  } catch {
    // A window with no storage keeps the choice until it closes.
  }
}

/** A scope's key for the view it is left on: one per master, project or workspace, the same on every computer. */
export const scopeKey = (scope: MadeScope): string => ("master" in scope ? "master:" + scope.master : "project" in scope ? "project:" + scope.project : "workspace:" + scope.workspace);

/**
 * A markdown file's words without what its row already says: its frontmatter, and a first heading that is its
 * title. The reader's dialog and a tile's caption name it once; the file is not made to say it again.
 */
export function bodyOf(text: string, title: string): string {
  let body = text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "");
  const lead = /^\s*#\s+(.+?)[ \t]*(?:\r?\n|$)/.exec(body);
  if (lead && lead[1]!.trim().slice(0, 200) === title.trim()) body = body.slice(lead[0].length);
  return body.replace(/^\s+/, "");
}

/** Whether every row is housed in one place (or in none): then saying the place on each row says nothing. */
export function oneHouse<T>(rows: readonly T[], houseOf: (row: T) => string | null): boolean {
  let first: string | null | undefined;
  for (const row of rows) {
    const house = houseOf(row);
    if (first === undefined) first = house;
    else if (house !== first) return false;
  }
  return true;
}
