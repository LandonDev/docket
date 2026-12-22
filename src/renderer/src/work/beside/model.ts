import type { CanvasSource } from "@shared/work";
import type { MentionHit } from "@shared/work/mentions";
import type { SearchHit } from "@shared/work/search";
import type { ProjectMeta, SessionMeta, WorkspaceMeta } from "../../lib/tcserver/types";
import { jobPlaceIdOf } from "../mail/threadJob";
import { asksNetwork, type Row } from "../search/model";

/**
 * Open beside chat… (docs/agents/work-canvas.md "Open beside chat"), as plain data: the rows of Work search held to
 * what a thread's pane can show, under the thread's own items, with the desktop's pick last. Pure, so each rule is
 * a unit test; the picker (Picker.tsx) draws the rows with Work search's own `Results`.
 */

/** The kinds a thread's pane opens from Work search: files of every place, LifeOS documents and Microsoft forms. */
export const BESIDE_KINDS: ReadonlySet<string> = new Set(["file", "doc", "msform"]);

/** The heading over the thread's own items. */
export const THIS_CHAT = "This chat";
/** The last row: the system's open dialog, today's Open file…. */
export const FROM_COMPUTER = "From this computer…";
export const COMPUTER_ROW = "computer";

/** What a row opens beside the thread: one of its own items again, or a thing by its source. */
export type BesideTarget = { itemId: string } | { ref: CanvasSource; name: string };

/** A hit's target: a file, a form or a LifeOS document by its source; a canvas item of this thread by its id. */
export function targetOf(hit: SearchHit): BesideTarget | null {
  const open = hit.open;
  if (open.to === "file") return { ref: open.ref as CanvasSource, name: open.name };
  if (open.to === "chip") {
    const ref = open.chip.ref;
    if (ref.at === "item") return { itemId: ref.id };
    if (ref.at === "lifeos" && ref.table === "docs") return { ref: { at: "lifeos", table: "docs", id: ref.id }, name: open.chip.label };
  }
  if (open.to === "view" && open.view === "docs") {
    const doc = (open.with as { doc?: { id: string; title?: string } } | undefined)?.doc;
    if (doc) return { ref: { at: "lifeos", table: "docs", id: doc.id }, name: doc.title || "Untitled" };
  }
  return null;
}

/** What Open beside a chat… sends from a Work search row: a hit of a job that a thread's pane opens by its source. */
export function besideOf(hit: SearchHit): { workspaceId: string; ref: CanvasSource; name: string } | null {
  const target = targetOf(hit);
  return target && "ref" in target && hit.workspaceId ? { workspaceId: hit.workspaceId, ref: target.ref, name: target.name } : null;
}

/**
 * The thread's own items (the `@` list's `item` kind: open and closed, last touched first) as rows, those its tab row
 * shows already left out: the tabs say them. A closed one opens again as the same item.
 */
export function itemRows(hits: readonly MentionHit[], open: ReadonlySet<string>, workspaceId: string | null): Row[] {
  const rows: Row[] = [];
  for (const { chip, detail } of hits) {
    if (chip.ref.at !== "item" || open.has(chip.ref.id)) continue;
    const hit: SearchHit = { key: `item:${chip.ref.id}`, kind: "item", title: chip.label, ...(detail ? { detail } : {}), workspaceId, open: { to: "chip", chip } };
    rows.push({ type: "hit", id: `hit:${hit.key}`, hit, host: "" });
  }
  return rows.length ? [{ type: "heading", id: "heading:this-chat", label: THIS_CHAT }, ...rows] : [];
}

/**
 * Work search's rows held to what opens beside a thread: hits of `BESIDE_KINDS` (Recent's too), a group's "All …" row
 * only for those kinds, a heading only over rows still standing, and no "Search all jobs": the thread is of one job.
 * A thing the thread's own items name by title stands once, among them. With words asked and nothing left to open,
 * one note says so; what could not be searched stays at the foot.
 */
export function besideRows(rows: readonly Row[], o: { text: string; settled: boolean; items: readonly Row[] }): Row[] {
  const own = new Set(o.items.flatMap((row) => (row.type === "hit" ? [row.hit.title] : [])));
  const kept: Row[] = [];
  let heading: Row | null = null;
  let hits = 0;
  for (const row of rows) {
    if (row.type === "heading") {
      heading = row;
      continue;
    }
    if (row.type === "hit") {
      if (!BESIDE_KINDS.has(row.hit.kind) || own.has(row.hit.title)) continue;
      if (heading) kept.push(heading);
      heading = null;
      kept.push(row);
      hits++;
      continue;
    }
    if (row.type === "all") {
      if (BESIDE_KINDS.has(row.kind)) kept.push(row);
      continue;
    }
    if (row.type === "widen" || (row.type === "note" && !row.cause)) continue;
    kept.push(row);
  }
  const causes = kept.filter((row) => row.type === "note");
  const found = kept.filter((row) => row.type !== "note");
  const nothing: Row[] = hits === 0 && o.items.length === 0 && o.settled && asksNetwork(o.text) ? [{ type: "note", id: "nothing", text: `Nothing to open for “${o.text}”` }] : [];
  return [...o.items, ...found, ...nothing, { type: "widen", id: COMPUTER_ROW, label: FROM_COMPUTER }, ...causes];
}

/** A chat a thing can go beside: an existing root Work thread of the job. */
export interface ChatRow {
  sessionId: string;
  environmentId: string;
  title: string;
  updatedAt: number;
  /** its pane holds the thing already */
  holds: boolean;
}

/** The most chats the picker lists for his words; the job's newest first. */
export const CHATS_MAX = 30;

/**
 * Open beside a chat…'s list: the job's live root threads, in its folder and in its repos (a subagent has
 * no pane of its own; an archived one is put away), the thread that holds the thing first, then the newest; his words narrow by title.
 * A thread is the job's where the rail puts it, or by the job a repo thread carries (`jobPlaceIdOf`): one filed under a project is its project's workspace's.
 */
export function chatRows(
  metas: readonly { id: string; environmentId: string; title: string; updatedAt: number; parentId: string | null; archived: boolean; cwd: string; scope?: string; linkFrom?: SessionMeta["linkFrom"]; projectId?: string | null; workspaceId: string | null }[],
  o: { jobIds: readonly string[]; projects: readonly ProjectMeta[]; workspaces: readonly WorkspaceMeta[]; holder: string | null; text: string },
): ChatRow[] {
  const words = o.text.toLowerCase().split(/\s+/).filter(Boolean);
  const jobIds = new Set(o.jobIds);
  return metas
    .filter((m) => !m.parentId && !m.archived && jobIds.has(jobPlaceIdOf(m, o.projects, o.workspaces) ?? ""))
    .filter((m) => words.every((w) => (m.title || "New thread").toLowerCase().includes(w)))
    .map((m) => ({ sessionId: m.id, environmentId: m.environmentId, title: m.title || "New thread", updatedAt: m.updatedAt, holds: m.id === o.holder }))
    .sort((a, b) => Number(b.holds) - Number(a.holds) || b.updatedAt - a.updatedAt)
    .slice(0, CHATS_MAX);
}
