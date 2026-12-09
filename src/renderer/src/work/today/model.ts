import type { SectorKey } from "@shared/work";
import type { LifeosDown } from "../shell/lifeosDown";
import type { TodayAnswer, TodayFailure, TodayMark, TodayRow, TodaySection, TodaySource, TodayWorkspace } from "./types";

/**
 * Today's page worked out from what its sources answered, with no React
 * (docs/agents/work-today.md "The page"): one row per key, marks laid on,
 * sections by order, rows by `at`, the folds last. The view draws what this
 * answers; the tests read it.
 */

/** Today's own section for what no other section reads: drawn only while it has a row, never with an empty line. */
export const ALSO: TodaySection = { id: "also", title: "Also", order: 90, empty: "" };

/** Today in local time: this midnight to the next. Worked out by the calendar, so a day of 23 or 25 hours is one day. */
export function dayBounds(now: number): { from: number; to: number } {
  const d = new Date(now);
  return { from: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), to: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() };
}

/** The local midnight `days` days after the one that starts `from`. */
export function dayAfter(from: number, days: number): number {
  const d = new Date(from);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

type CatalogRow = { id: string; environmentId: string; name: string; path: string; kind?: string; sector?: string | null };

/** The jobs: every Work workspace with a sector on a host with Work on, in the catalog's order. */
export function jobsOf(catalog: readonly CatalogRow[], workHosts: ReadonlySet<string>, openHosts: ReadonlySet<string>): TodayWorkspace[] {
  return catalog
    .filter((w) => w.kind === "work" && !!w.sector && workHosts.has(w.environmentId))
    .map((w) => ({ environmentId: w.environmentId, workspaceId: w.id, sector: w.sector as SectorKey, name: w.name, path: w.path, open: openHosts.has(w.environmentId) }));
}

/**
 * The job a LifeOS row of `sector` opens in. Work workspaces are matched by
 * sector, never by link: where two hosts hold one for the sector, the one on
 * the Work home, else the first whose link is open, else the first.
 */
export function workspaceFor(sector: SectorKey, jobs: readonly TodayWorkspace[], home: string | null): TodayWorkspace | null {
  const held = jobs.filter((w) => w.sector === sector);
  return held.find((w) => w.environmentId === home) ?? held.find((w) => w.open) ?? held[0] ?? null;
}

/** The hosts that hold a job and whose link is not open: each is named once at the page's foot. */
export function offlineHosts(jobs: readonly TodayWorkspace[]): string[] {
  return [...new Set(jobs.filter((w) => !w.open).map((w) => w.environmentId))];
}

const NO_KEYS: ReadonlySet<string> = new Set();

/** One source and what it last answered. `kept`: the rows are its last whole answer, shown while it reads again (store.ts `putAnswer`). */
export type Fed = { source: Pick<TodaySource, "id" | "section">; answer: TodayAnswer; kept?: boolean; away?: boolean };

/** A row with its marks laid on. */
function lay(row: TodayRow, marks: readonly TodayMark[]): TodayRow {
  if (marks.length === 0) return row;
  const out: TodayRow = { ...row };
  // A fault's note (a clash) is said before a plain one (prep is ready).
  const noted = marks.find((m) => m.note && m.late) ?? marks.find((m) => m.note);
  // The row's own line (its place and people) stays after the note.
  if (noted) {
    out.detail = noted.note;
    out.detailLate = !!noted.late;
    if (noted.tone) out.detailTone = noted.tone;
    if (row.detail && row.detail !== noted.note) out.detailAfter = row.detail;
  }
  // One Leave shows: a mark's line takes the place of the row's own.
  const lined = marks.find((m) => m.whenLine);
  if (lined) out.whenLine = lined.whenLine;
  const opened = marks.find((m) => m.open);
  if (opened?.open) out.open = opened.open;
  const acts = [...marks.flatMap((m) => (m.act ? [m.act] : [])), ...(row.acts ?? [])].slice(0, 2);
  if (acts.length) out.acts = acts;
  return out;
}

export type MergedSection = {
  def: TodaySection;
  rows: TodayRow[];
  /** A source that feeds it has not answered yet. */
  loading: boolean;
  /** A source that feeds it has nothing to show yet: not one that only reads again a whole answer it had (`stale`). Bones are for this. */
  waiting: boolean;
  /** A source that feeds it answered with rows and a read still out: what it shows is not all of it. Not while it only reads again what it had. */
  partial: boolean;
  failed: TodayFailure[];
  /** A read it needs failed on, or skipped, a host whose link is not open: the foot says so, and the section never says it is empty. */
  away: boolean;
  /** A read it needs is lost to a down session the page says once (`page`): the section never says it is empty. */
  left?: boolean;
  /** One muted line at its foot, from the source that owns it. */
  note?: string;
};

/**
 * Every source's answer as sections of rows. One row per key: the first
 * source to give it wins, in the registry's order. A mark is laid on the row
 * of its key and draws nothing when there is none. A row whose section no
 * source declares is left out (the Files section before Files lands). A
 * read that failed in a source with no section of its own (rows for Also,
 * marks) is said under Also: no failure is dropped.
 */
export function merge(fed: readonly Fed[], gone: ReadonlySet<string> = NO_KEYS): MergedSection[] {
  const sections = new Map<string, MergedSection>();
  const add = (def: TodaySection): void => {
    if (!sections.has(def.id)) sections.set(def.id, { def, rows: [], loading: false, waiting: false, partial: false, failed: [], away: false });
  };
  for (const { source } of fed) if (source.section) add(source.section);
  add(ALSO);
  const marks = new Map<string, TodayMark[]>();
  for (const { answer } of fed) for (const mark of answer.marks ?? []) marks.set(mark.key, [...(marks.get(mark.key) ?? []), mark]);
  const seen = new Set<string>();
  for (const { source, answer, kept, away } of fed) {
    for (const row of answer.rows ?? []) {
      const section = sections.get(row.section);
      // A row his own act took off the page is gone before its source drops it.
      if (!section || seen.has(row.key) || gone.has(row.key)) continue;
      seen.add(row.key);
      section.rows.push(lay(row, marks.get(row.key) ?? []));
    }
    const own = source.section ? sections.get(source.section.id) : undefined;
    // The same line twice (two sources that say one thing of one host) is drawn once.
    const into = (own ?? sections.get(ALSO.id)!).failed;
    // Two down sessions of one host (a silent one, one kept from this computer) are two facts, never one.
    for (const f of answer.failed ?? []) if (!into.some((g) => g.environmentId === f.environmentId && g.said === f.said && g.error === f.error && g.down === f.down && g.waits === f.waits && g.sector === f.sector)) into.push(f);
    if (away || answer.away) (own ?? sections.get(ALSO.id)!).away = true;
    if (!own) continue;
    if (answer.loading) own.loading = true;
    if (answer.loading && !answer.stale) own.waiting = true;
    if (answer.loading && answer.rows !== undefined && !kept && !answer.stale) own.partial = true;
    if (answer.note) own.note = answer.note;
  }
  const ordered = [...sections.values()].sort((a, b) => a.def.order - b.def.order);
  // A section with no empty line (Also, a pillar's "Owed") is drawn only while it has something to show:
  // a row, or a host that did not answer. It never draws bones or a bare heading.
  const shows = (s: MergedSection): boolean => !!s.def.empty || s.rows.length > 0 || s.failed.length > 0;
  for (const section of ordered) {
    // Stable: rows with no `at` keep their source's order after those with one.
    section.rows = section.rows.map((row, i) => ({ row, i })).sort((a, b) => (a.row.at ?? Infinity) - (b.row.at ?? Infinity) || a.i - b.i).map((x) => x.row);
  }
  return ordered.filter(shows);
}

/** What he has unfolded, by section id: its "N more", and its "N earlier". */
export type Folds = { more: ReadonlySet<string>; earlier: ReadonlySet<string> };
export const NO_FOLDS: Folds = { more: new Set(), earlier: new Set() };

export type ShownSection = {
  id: string;
  title: string;
  /** `bones`: never answered; `rows`; `empty`: answered, nothing in it. */
  state: "bones" | "rows" | "empty";
  /** A read that feeds it is still out: what it shows may not be all of it. */
  pending: boolean;
  /** It shows rows and a read some job needs is still out: one bone under them says more may come. */
  partial: boolean;
  /** The shape of its bones (`TodaySection.bones`). */
  bones?: TodaySection["bones"];
  empty: string;
  /** Rows that are over, folded at the head: how many, 0 once unfolded or with none. */
  earlier: number;
  rows: TodayRow[];
  /** Rows under the fold: how many, 0 once unfolded or with none. */
  more: number;
  failed: TodayFailure[];
  /** A read it needs is lost to an offline host: no empty line. */
  away: boolean;
  /** A read it needs is lost to a down session, said once for the page (a `lost` block): no empty line either. */
  left?: boolean;
  note?: string;
};

/** A section as the page draws it: its past rows folded at the head, then its first `fold` rows and how many more. */
export function fold(section: MergedSection, folds: Folds = NO_FOLDS): ShownSection {
  const { def } = section;
  const past = section.rows.filter((r) => r.past);
  const ahead = section.rows.filter((r) => !r.past);
  const showEarlier = folds.earlier.has(def.id);
  const cap = def.fold !== undefined && !folds.more.has(def.id) && ahead.length > def.fold ? def.fold : ahead.length;
  const rows = [...(showEarlier ? past : []), ...ahead.slice(0, cap)];
  // Rows it kept from before a slow or failed read still show; bones are for a section that has never answered.
  // A section that only reads again an empty answer it had says it is empty, though it is not clear until the read is back.
  const state = section.rows.length > 0 ? "rows" : section.waiting ? "bones" : "empty";
  return {
    id: def.id,
    title: def.title,
    state,
    pending: section.loading,
    partial: section.partial && section.rows.length > 0,
    ...(def.bones ? { bones: def.bones } : {}),
    empty: def.empty,
    earlier: showEarlier ? 0 : past.length,
    rows,
    more: ahead.length - cap,
    failed: section.failed,
    away: section.away,
    ...(section.left ? { left: true } : {}),
    ...(section.note ? { note: section.note } : {}),
  };
}

/**
 * Whether the one LifeOS session can be read: `waiting` while it is on its way and its host's status is not heard yet
 * (or its session is asked for); `connecting` while that host says its LifeOS is connecting, a wait the page's one line
 * names; `offline` while no host that holds a job is linked; else the true state of a session that is down
 * (`LifeosDown`), which the page's one line says.
 */
export type LifeosReach = "ok" | "waiting" | "connecting" | "offline" | LifeosDown;

export type Block = { kind: "section"; section: ShownSection } | { kind: "lifeos"; reach: LifeosDown | "connecting" } | { kind: "lost"; failure: TodayFailure };

export type TodayPage =
  /** No Work workspace has a sector. */
  | { kind: "no-jobs" }
  /** Everything answered, and nothing left; `line` is what the day's last section said of tomorrow, when it said it. */
  | { kind: "clear"; line?: string }
  /** `keys`: every stop of the arrows in page order, the rows and the fold lines between them. */
  | { kind: "day"; blocks: Block[]; offline: string[]; keys: string[] };

/**
 * The 32px lines a tall window shows of the page at once (a 960px column): its first commit draws the blocks that
 * fill them, and the rest follows right after it (TodayView.tsx), so the open draws what is on screen first.
 */
export const FIRST_SCREEN_LINES = 30;

/** How many of the page's blocks fill its first screen: a section is its heading and its rows and folds, three rows of bones before it answers, or its one empty line; another block one line. At least one. */
export function firstScreen(blocks: readonly Block[], lines = FIRST_SCREEN_LINES): number {
  let used = 0;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    used += block.kind === "section" ? 1 + (block.section.state === "rows" ? block.section.rows.length + (block.section.more > 0 ? 1 : 0) + (block.section.earlier > 0 ? 1 : 0) : block.section.state === "bones" ? 3 : 1) : 1;
    if (used >= lines) return i + 1;
  }
  return blocks.length;
}

/** A fold line's place in the arrows' order: "2 earlier" at a section's head, "4 more" at its foot. */
export const foldKey = (which: keyof Folds, section: string): string => `fold:${which}:${section}`;
/** The fold a key names, or null for a row's. */
export function foldOf(key: string): { which: keyof Folds; section: string } | null {
  const [lead, which, ...rest] = key.split(":");
  return lead === "fold" && (which === "more" || which === "earlier") ? { which, section: rest.join(":") } : null;
}

/**
 * A section with nothing left in it: it answered whole, none of its reads
 * failed, and it holds no row but those that are over, whether its "N
 * earlier" is folded or open (the day settles the same way either way).
 */
const done = (s: ShownSection): boolean =>
  // Not while a read is out (an empty answer read again says it is empty, but may yet bring a row), nor while one was
  // lost to an offline host.
  s.failed.length === 0 && !s.pending && !s.away && !s.left && (s.state === "empty" || (s.state === "rows" && s.more === 0 && s.rows.every((row) => row.past)));

/**
 * A read that failed because its host's link is not open is no fault of the
 * host's and nothing Retry can mend (the Outbox and the digest ask every
 * host with Work on, and the link refuses at once): it is taken out of its
 * section, and the host is named once at the page's foot with the others
 * that are offline. A failure that names no host (a source that threw) stays.
 */
function apart(fed: readonly Fed[], open: ReadonlySet<string>): { fed: Fed[]; away: string[] } {
  const away: string[] = [];
  const closed = (f: TodayFailure): boolean => f.environmentId !== "" && !open.has(f.environmentId);
  const out = fed.map((one) => {
    const failed = one.answer.failed;
    if (!failed?.some(closed)) return one;
    for (const f of failed) if (closed(f)) away.push(f.environmentId);
    return { ...one, answer: { ...one.answer, failed: failed.filter((f) => !closed(f)) }, away: true };
  });
  return { fed: out, away };
}

/**
 * Rows the store kept from before a source read again (a reopen) were made
 * for the jobs there were then: one of a sector no job holds now, or built
 * for a workspace that is no longer a job (removed while Today was closed,
 * though another holds its sector), would act on a place that is gone, so it
 * is left out until the source answers for the jobs there are.
 */
function jobsOnly(fed: readonly Fed[], jobs: readonly TodayWorkspace[]): readonly Fed[] {
  const held = new Set(jobs.map((job) => job.sector));
  const gone = (w: NonNullable<TodayRow["workspace"]>): boolean => !jobs.some((job) => job.environmentId === w.environmentId && job.workspaceId === w.workspaceId);
  const left = (row: TodayRow): boolean => (!!row.sector && !held.has(row.sector)) || (!!row.workspace && gone(row.workspace));
  return fed.map((one) => (one.kept && one.answer.rows?.some(left) ? { ...one, answer: { ...one.answer, rows: one.answer.rows.filter((row) => !left(row)) } } : one));
}

/**
 * The whole page. While no host can read LifeOS, or the host it reads
 * through says LifeOS is connecting, the sections that read it give way to
 * one line in the first one's place. "All clear" is said only
 * when every source answered whole, none failed, no host is offline and
 * nothing is left: a meeting that ended is not left. A source still out
 * that draws nothing while it waits (a section with no empty line, rows for
 * Also) counts too: it may yet bring a row.
 */
export function page(fed: readonly Fed[], opts: { jobs: readonly TodayWorkspace[]; lifeos: LifeosReach; folds?: Folds; gone?: ReadonlySet<string>; open?: ReadonlySet<string> }): TodayPage {
  if (opts.jobs.length === 0) return { kind: "no-jobs" };
  // A down session and a known wait alike: one line for every section that reads LifeOS.
  const down = opts.lifeos === "ok" || opts.lifeos === "waiting" || opts.lifeos === "offline" ? null : opts.lifeos;
  const { fed: apartFed, away } = opts.open ? apart(fed, opts.open) : { fed, away: [] };
  const reached = jobsOnly(apartFed, opts.jobs);
  const blocks: Block[] = [];
  let said = false;
  // A job's session on another host that is down is said once for the page, in the place of the first section it fed,
  // never once a section: one line a host and state (`lostLine`).
  const lostAt = new Map<string, TodayFailure[]>();
  // The hosts the foot names: a section whose only read was lost to one of them is left out (below).
  const offline = [...new Set([...offlineHosts(opts.jobs), ...away])];
  // A section left out of the page held a read that did not come back: the page is never clear over it.
  let leftOut = false;
  for (let section of merge(reached, opts.gone)) {
    if (down && section.def.lifeos) {
      if (!said) blocks.push({ kind: "lifeos", reach: down });
      said = true;
      continue;
    }
    // No linked host to read LifeOS through: the foot names the hosts, and the sections that read it say nothing more.
    if (opts.lifeos === "offline" && section.def.lifeos) {
      said = true;
      continue;
    }
    const lost = section.failed.filter(lostTo);
    if (lost.length) {
      for (const f of lost) {
        const key = lostKey(f);
        if (!lostAt.has(key)) blocks.push({ kind: "lost", failure: f });
        lostAt.set(key, [...(lostAt.get(key) ?? []), f]);
      }
      section = { ...section, failed: section.failed.filter((f) => !lostTo(f)), left: true };
    }
    // A session on its way: a LifeOS section that has no rows yet is still to answer.
    const waiting = opts.lifeos === "waiting" && !!section.def.lifeos;
    const shownSection = fold(waiting ? { ...section, loading: true, waiting: true } : section, opts.folds);
    // All it would draw is its heading: what it lost is said once already, by the page's line for a down session or the
    // foot for an offline host, so a bare heading is left out (DESIGN.md "Today", States).
    if (bare(shownSection, offline.length > 0)) {
      leftOut = true;
      continue;
    }
    blocks.push({ kind: "section", section: shownSection });
  }
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (block.kind === "lost") blocks[i] = { kind: "lost", failure: lostLine(lostAt.get(lostKey(block.failure))!) };
  }
  const shown = blocks.flatMap((b) => (b.kind === "section" ? [b.section] : []));
  // LifeOS out of reach matters only where a section reads it: `said` is set when one gave way.
  const drawn = new Set(shown.map((s) => s.id));
  const out = reached.some(({ source, answer }) => !!answer.loading && !(source.section && drawn.has(source.section.id)));
  if (!said && !leftOut && !out && offline.length === 0 && shown.every(done)) {
    // A section's note is a muted line with no stop, as its empty lines are; under "All clear" it is a sentence.
    const line = shown.find((s) => s.note)?.note;
    return { kind: "clear", ...(line ? { line: `${line}.` } : {}) };
  }
  const keys = shown.flatMap((s) => (s.state !== "rows" ? [] : [...(s.earlier > 0 ? [foldKey("earlier", s.id)] : []), ...s.rows.map((r) => r.key), ...(s.more > 0 ? [foldKey("more", s.id)] : [])]));
  return { kind: "day", blocks, offline, keys };
}

/**
 * A section that would draw its heading and nothing under it: no row, no line of its own, no note, and a read lost to a
 * down session (`left`, said by the page's line) or to an offline host the foot names (`away`).
 */
const bare = (s: ShownSection, footNames: boolean): boolean => s.state === "empty" && s.failed.length === 0 && !s.note && (!!s.left || (s.away && footNames));

/** A read lost to a job's session on another host, said once for the page: down, or waiting on that host's LifeOS. */
const lostTo = (f: TodayFailure): boolean => !!f.down || !!f.waits;
/** One line a host and state: a wait is its own state beside the down ones. */
const lostKey = (f: TodayFailure): string => `${f.environmentId}|${f.down ?? (f.waits ? "connecting" : "")}`;

/** "a", "a and b", "a, b and c". */
const listed = (items: readonly string[]): string => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * One down session's line for the page: what every section lost to it, named once ("Refereeing's meetings, tasks and
 * mail left out"), and one Retry that asks that host again for each of its sessions that is down, once each, and no
 * other host (`TodayFailure.retry` is bound to its own host and sector).
 */
export function lostLine(failures: readonly TodayFailure[]): TodayFailure {
  const first = failures[0]!;
  const jobs = [...new Set(failures.flatMap((f) => (f.left?.job ? [f.left.job] : [])))];
  const whats = [...new Set(failures.flatMap((f) => (f.left ? [f.left.what] : [])))];
  const of = jobs.length ? `${listed(jobs.map((job) => `${job}'s`))} ${listed(whats)}` : listed(whats);
  const said = whats.length ? `${of.charAt(0).toUpperCase()}${of.slice(1)} left out` : first.said;
  const bySector = new Map<string, () => void | Promise<void>>();
  for (const f of failures) if (f.retry && !bySector.has(String(f.sector ?? ""))) bySector.set(String(f.sector ?? ""), f.retry);
  const retries = [...bySector.values()];
  return {
    environmentId: first.environmentId,
    error: first.error,
    ...(first.down ? { down: first.down } : {}),
    ...(first.waits ? { waits: true as const } : {}),
    ...(said ? { said } : {}),
    ...(retries.length ? { retry: async () => void (await Promise.all(retries.map((r) => r()))) } : {}),
  };
}
