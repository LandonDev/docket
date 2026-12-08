import type { LookTheme } from "@shared/designSystem";
import { letterOf, looksOfRound, notesOf, pickOf, pointHere, roundsOf, type Look, type LookNote, type LooksDoc, type ThreadLooks } from "@shared/looks";

/**
 * The look stage's rules (docs/LAYOUT.md "Prototype", "The stage"): which
 * looks stand on it, how a step moves among them, how large a frame of a
 * given size draws in its place, the address a theme asks for, and the few
 * words a look and a round say of themselves. Pure, so the view, its
 * preview and its tests read the same rules.
 */

/** What the board shows: every look, one look at full size, or a few side by side. */
export type BoardMode = { kind: "grid" } | { kind: "one"; id: string } | { kind: "compare"; ids: string[]; /** the look compare was opened from, where it was opened from the stage */ from?: string };

export const GRID: BoardMode = { kind: "grid" };

/** The looks in the strip's order: rounds newest first, each in the order pinned. */
export const stripOrder = (looks: readonly Look[]): Look[] => roundsOf(looks).flatMap((round) => round.looks);

/** The look a step from `id` lands on, in the strip's order; it stops at the ends. */
export function stepLook(looks: readonly Look[], id: string, by: 1 | -1): string {
  const order = stripOrder(looks);
  const at = order.findIndex((look) => look.id === id);
  if (at < 0) return order[0]?.id ?? id;
  return order[Math.min(order.length - 1, Math.max(0, at + by))].id;
}

/** The mode with only looks that still exist; the grid when none of its looks do. */
export function liveMode(mode: BoardMode, looks: readonly Look[]): BoardMode {
  if (mode.kind === "grid") return mode;
  const has = (id: string): boolean => looks.some((look) => look.id === id);
  if (mode.kind === "one") return has(mode.id) ? mode : GRID;
  const ids = mode.ids.filter(has);
  return ids.length ? (ids.length === mode.ids.length ? mode : { ...mode, ids }) : GRID;
}

/** "62%": the scale a frame is drawn at, for the toolbar's one fact. */
export const scaleWords = (scale: number): string => `${Math.round(scale * 100)}%`;

/** The address a look is asked at in a theme: its own, with the theme's query laid over it. */
export function themedAddress(url: string, theme: Pick<LookTheme, "query"> | undefined): string {
  if (!theme?.query) return url;
  try {
    const at = new URL(url);
    for (const [key, value] of new URLSearchParams(theme.query)) at.searchParams.set(key, value);
    return at.href;
  } catch {
    return url;
  }
}

/** The size or theme chosen by name, else the first: a setting changed under an open stage never leaves it on nothing. */
export const chosenOf = <T extends { name: string }>(all: readonly T[], name: string | null): T => all.find((each) => each.name === name) ?? all[0];

/** A look's round, said beside its title once a thread has more than one: "round 2". Picked is its edge and Open build. */
export function lookFacts(doc: LooksDoc, look: Look): string {
  return roundsOf(doc.looks).length > 1 ? `round ${look.round}` : "";
}

/**
 * A round's line: "4 looks", and for a round before the newest what he picked from it ("4 looks, picked B"). The
 * newest round's picks are the view's own state line ("Picked B"), so its line does not say them twice.
 */
export function roundFacts(doc: LooksDoc, round: number, newest = false): string {
  const shown = looksOfRound(doc.looks, round);
  const picked = newest ? [] : shown.filter((look) => pickOf(doc, look)).map((look) => letterOf(doc.looks, look.id));
  const count = `${shown.length} look${shown.length === 1 ? "" : "s"}`;
  return picked.length ? `${count}, picked ${picked.length > 1 ? `${picked.slice(0, -1).join(", ")} and ${picked.at(-1)}` : picked[0]}` : count;
}

/** His notes on one look, each with the number its pin wears: its place among the thread's notes on that look. */
export function numberedNotes(doc: Pick<ThreadLooks, "notes"> | null | undefined, lookId: string): { note: LookNote; number: number }[] {
  return notesOf(doc)
    .filter((note) => note.lookId === lookId)
    .map((note, i) => ({ note, number: i + 1 }));
}

/**
 * The pins a frame draws: the pointed notes made in this view, on this picture of the look. A live page's are the ones
 * made at this size and in this theme (a theme can lay a page out anew); a picture has one view, so its are the ones
 * made on the picture. A point placed before the look was pinned again, or kept before points had a revision, is no
 * pin: its words say where it was (`notePointWords`).
 */
export function pinsFor(notes: readonly { note: LookNote; number: number }[], view: { size: string; theme: string; live: boolean; rev?: string }): { note: LookNote; number: number }[] {
  return notes.filter(({ note }) => pointHere(note, { rev: view.rev }) && (view.live ? note.size === view.size && note.theme === view.theme : !note.size));
}

/** "Send 3 notes" / "Send note". */
export const sendNotesWords = (count: number): string => (count === 1 ? "Send note" : `Send ${count} notes`);

/** A point placed on an earlier picture of its look than the one it has now: no pin, and its line says so. */
export const earlierPicture = (point: { rev?: string } | null | undefined, look: Pick<Look, "rev">): boolean => !!point && point.rev !== undefined && point.rev !== look.rev;

/** What a note says of where it was made, for its muted line: `Earlier picture, the button "Save", Phone, Dark, sent`. */
export function noteFacts(note: LookNote, look?: Pick<Look, "rev">): string {
  const line = [look && note.point && earlierPicture(note, look) ? "earlier picture" : "", note.point?.what, [note.size, note.theme].filter(Boolean).join(", "), note.sentAt === undefined ? "" : "sent"].filter(Boolean).join(", ");
  return line ? line[0].toUpperCase() + line.slice(1) : "";
}
