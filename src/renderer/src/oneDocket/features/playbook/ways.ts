import { MASTER_SHARE, PLAYBOOK_LINES_MAX, masterPlaybookBlock, type Floor, type LineReach, type PlaybookLine, type PlaybookPage } from "@shared/playbook/page";
import { utf8Bytes } from "@shared/playbook/share";
import { STANDING_LINE_CHARS } from "@shared/standingRules";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import type { WorkspaceTab } from "../../identity";

/**
 * "Your ways" in rules alone (docs/agents/master-playbook.md "His page in the window"): which parts the page has for
 * the workspace in front, what an edit writes, and what a new master's first request carries of it. No React and no
 * host call, so each rule is tested as a function.
 */

/** The part every master reads. */
export const EVERYWHERE = "all";

/** One part of the page: everywhere, or one member of the workspace in front (its job, each of its repos). */
export type Level = {
  /** `EVERYWHERE`, else the member's key (`job:<sector>`, `code:<linkId>`). */
  id: string;
  title: string;
  /** The computer the part is read from and written on, as this window names it. */
  environmentId: string;
  /** The member's row on that computer; null for everywhere. */
  workspaceId: string | null;
  /** A job: its masters' rules read as Work's (standingSentences). */
  work: boolean;
};

export type Pages = Readonly<Record<string, PlaybookPage | null>>;

/**
 * The parts of the page, in the order a master reads them: everywhere, then each member of the workspace that has a
 * row on a computer this window can ask. `home` is the computer that holds the one copy when this window reaches it
 * (the box), else this window's own; a member with no row there is asked on the first computer in `reachable` order
 * that has one, and that computer forwards a write to the home itself (remote/rulesSync.ts).
 */
export function levelsOf(tab: WorkspaceTab | null, home: string, reachable: readonly string[]): Level[] {
  const levels: Level[] = [{ id: EVERYWHERE, title: "Everywhere", environmentId: home, workspaceId: null, work: false }];
  if (!tab) return levels;
  const order = [home, ...reachable.filter((env) => env !== home)];
  const rowOf = (copies: readonly WorkspaceMeta[]): WorkspaceMeta | undefined => {
    for (const env of order) {
      const copy = copies.find((w) => w.environmentId === env);
      if (copy) return copy;
    }
    return undefined;
  };
  for (const member of [...(tab.job ? [tab.job] : []), ...tab.code]) {
    const row = rowOf(member.copies);
    if (row) levels.push({ id: member.key, title: member.label, environmentId: row.environmentId, workspaceId: row.id, work: member.kind === "job" });
  }
  return levels;
}

/**
 * The parts a line can be offered for and added to: the workspace's parts kept on the home computer, which counts the
 * offer and adds the line under its own row. A part kept on another computer is offered nothing here, and no offered
 * line is ever put in Everywhere.
 */
export function offeredParts(levels: readonly Level[]): Level[] {
  const home = levels[0]?.environmentId;
  return levels.filter((level) => level.id !== EVERYWHERE && level.workspaceId !== null && level.environmentId === home);
}

const linesOf = (page: PlaybookPage | null | undefined): PlaybookLine[] => page?.lines ?? [];
const withLines = (page: PlaybookPage | null | undefined, lines: PlaybookLine[]): PlaybookPage => ({ ...(page ?? {}), lines });

/** A line's words as the host keeps them: one line, no run of spaces. */
export const tidy = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Why a line cannot be saved in a part, in words; null when it can. `self` is the line being edited. */
export function lineRefusal(page: PlaybookPage | null | undefined, text: string, self?: string): string | null {
  const said = tidy(text);
  if (!said) return "Write the line first.";
  if (said.length > STANDING_LINE_CHARS) return `A line holds ${STANDING_LINE_CHARS} characters at most.`;
  const others = linesOf(page).filter((line) => line.id !== self);
  if (others.some((line) => line.text === said)) return "This line is already here.";
  if (others.length >= PLAYBOOK_LINES_MAX) return `This part holds ${PLAYBOOK_LINES_MAX} lines already.`;
  return null;
}

/** The page with one line a place up (-1) or down (1); itself when the line is at that end. */
export function shifted(page: PlaybookPage, id: string, by: -1 | 1): PlaybookPage {
  const at = page.lines.findIndex((line) => line.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= page.lines.length) return page;
  const lines = [...page.lines];
  [lines[at], lines[to]] = [lines[to], lines[at]];
  return { ...page, lines };
}

export const without = (page: PlaybookPage, id: string): PlaybookPage => ({ ...page, lines: page.lines.filter((line) => line.id !== id) });

/** The page with a line put back where it stood (an Undo), or at its end when the place is gone. */
export function restored(page: PlaybookPage | null | undefined, line: PlaybookLine, at: number): PlaybookPage {
  const lines = linesOf(page).filter((one) => one.id !== line.id);
  lines.splice(Math.min(Math.max(at, 0), lines.length), 0, line);
  return withLines(page, lines);
}

export type LineEdit = { text: string; reach: LineReach; level: string };

/**
 * What saving a line's dialog writes: one part for an edit in place, the part it goes to first and then the part it
 * left for a move (so a write that fails between the two leaves the line twice, never nowhere). A new line goes at
 * its part's end; an edited one keeps its place, its id and where it came from.
 */
export function saved(pages: Pages, edit: LineEdit, was?: { line: PlaybookLine; level: string }, at: { id: string; now: number } = { id: "", now: 0 }): { level: string; page: PlaybookPage }[] {
  const text = tidy(edit.text);
  const line: PlaybookLine = was ? { ...was.line, text, reach: edit.reach } : { id: at.id, text, reach: edit.reach, addedAt: at.now };
  const target = pages[edit.level];
  if (was && was.level === edit.level) return [{ level: edit.level, page: withLines(target, linesOf(target).map((one) => (one.id === line.id ? line : one))) }];
  const writes = [{ level: edit.level, page: withLines(target, [...linesOf(target).filter((one) => one.id !== line.id), line]) }];
  if (was) writes.push({ level: was.level, page: without(withLines(pages[was.level], linesOf(pages[was.level])), line.id) });
  return writes;
}

/** What a new master's first request carries of his page in one part of a workspace, and its size against the share. */
export type Carry = {
  /** The block as the master reads it; "" when the page holds nothing for it. */
  text: string;
  bytes: number;
  cap: number;
  /** His lines for this master, everywhere's first, and how many of them the block holds whole. */
  lines: number;
  kept: number;
};

const MORE = /\(and (\d+) more lines? of his, on his playbook page\)\s*$/;

export function carryOf(everywhere: PlaybookPage | null, here: PlaybookPage | null, work = false): Carry {
  const text = masterPlaybookBlock(everywhere, here, { work });
  const lines = linesOf(everywhere).length + linesOf(here).length;
  const more = Number(MORE.exec(text)?.[1] ?? 0);
  return { text, bytes: utf8Bytes(text), cap: MASTER_SHARE, lines, kept: text ? lines - more : 0 };
}

/**
 * Where the cut falls in one part's list: the count of its lines a master reads whole, or null when it reads them
 * all. Everywhere's lines come first, so a part's cut is what is left of `kept` after them.
 */
export function cutIn(carry: Carry, everywhereLines: number, part: "everywhere" | "here"): number | null {
  if (carry.kept >= carry.lines) return null;
  if (part === "everywhere") return carry.kept < everywhereLines ? carry.kept : null;
  return Math.max(0, carry.kept - everywhereLines);
}

/** "1,204 of 2,048 bytes" */
export const sizeWords = (carry: Carry): string => `${carry.bytes.toLocaleString("en-US")} of ${carry.cap.toLocaleString("en-US")} bytes`;

/** The Lowest effort choices, in the page's order: his answer of 2026-12-19 is High. */
export const FLOORS: { value: Floor; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
];
