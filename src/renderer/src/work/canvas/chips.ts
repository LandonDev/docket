import { useSyncExternalStore } from "react";
import { CHIP_NOUN, chipRefWords, chipUnder, type ContextChip } from "@shared/work";
import { enabled as oneDocketEnabled } from "../../oneDocket/switch";
import { chipPort } from "../../lib/contextChips";
import { sessionStore } from "../../lib/tcserver/store";

/**
 * What a message is about (docs/DESIGN.md "The canvas pane", "A chip in the
 * composer"): a task, a mail, an event or a selection in a canvas item, held
 * per thread until its composer sends. A view that starts a thread from a
 * task puts the chip on the draft (`addContextChip`), Ask in a canvas puts a
 * selection on the thread beside it, and the composer draws the row, lets a
 * chip alone be sent and writes each chip into the message as a line the
 * model reads. A draft's first chip, when it is a LifeOS row, also rides
 * `session.create` as `about`, so the host links the thread to it. The composer is in the first paint and
 * this is not: it reaches the store through `chipPort` (lib/contextChips.ts),
 * which this module fills as it loads.
 */

const NONE: readonly ContextChip[] = [];
/** A composer holds a few things a message is about, not a list. */
export const CHIPS_MAX = 8;
const submitted = new Map<string, { text: string; chips: readonly ContextChip[] }>();
const chips = new Map<string, readonly ContextChip[]>();
/** Chips a draft's first send carries that sit in no composer: a docked chat whose head already names its subject (work/dock). */
const sendChips = new Map<string, readonly ContextChip[]>();
/** What a draft's first send was about, until its create takes it. */
const abouts = new Map<string, ContextChip>();
const listeners = new Set<() => void>();

const same = (a: ContextChip, b: ContextChip): boolean => a.kind === b.kind && a.quote === b.quote && JSON.stringify(a.ref) === JSON.stringify(b.ref);

function put(sessionId: string, next: readonly ContextChip[]): void {
  if (next.length === 0) chips.delete(sessionId);
  else chips.set(sessionId, next);
  for (const listener of listeners) listener();
  chipPort.changed();
}

export const contextChipsOf = (sessionId: string | undefined): readonly ContextChip[] => (sessionId ? chips.get(sessionId) : undefined) ?? NONE;

/** Puts a chip in a thread's composer; one already there is not added twice. */
export function addContextChip(sessionId: string, chip: ContextChip): void {
  const have = contextChipsOf(sessionId);
  if (have.length >= CHIPS_MAX || have.some((c) => same(c, chip))) return;
  put(sessionId, [...have, chip]);
}

/**
 * A thread started about something (Start thread, Open a code thread…): its
 * chip leads, so it is what the first send says the thread is about, and a
 * LifeOS chip an unsent draft there still held from an earlier start goes.
 */
export function startAboutChip(sessionId: string, chip: ContextChip): void {
  const rest = contextChipsOf(sessionId).filter((c) => c.ref.at !== "lifeos" && !same(c, chip));
  put(sessionId, [chip, ...rest].slice(0, CHIPS_MAX));
}

/** One chip in a composer becomes another where it sits; a composer without it is left as it is. */
export function swapContextChip(sessionId: string, from: ContextChip, to: ContextChip): void {
  const have = contextChipsOf(sessionId);
  const at = have.findIndex((c) => same(c, from));
  if (at < 0) return;
  put(sessionId, have.flatMap((c, i) => (i === at ? [to] : same(c, to) ? [] : [c])));
}

export function removeContextChip(sessionId: string, index: number): void {
  put(sessionId, contextChipsOf(sessionId).filter((_, i) => i !== index));
}

/** The chips a draft's first send carries before its composer's own, unseen in the composer; null forgets them. */
export function setSendChips(sessionId: string, next: readonly ContextChip[] | null): void {
  if (next?.length) sendChips.set(sessionId, next);
  else sendChips.delete(sessionId);
}

/**
 * The composer sent: its chips go with the message. A draft's first send leads with the chips set for it
 * (`setSendChips`) and keeps its first chip for the create. `pressed`: the chips at a press that waited (an
 * upload): those go, whatever the row holds now, and a chip picked since stays for the next message.
 */
export function takeContextChips(sessionId: string, firstSend: boolean, pressed?: readonly ContextChip[]): readonly ContextChip[] {
  const have = contextChipsOf(sessionId);
  const mine = pressed ?? have;
  const lead = (firstSend && sendChips.get(sessionId)) || NONE;
  const sent = lead.length ? [...lead, ...mine.filter((c) => !lead.some((l) => same(l, c)))].slice(0, CHIPS_MAX) : mine;
  if (sent.length === 0) return sent;
  if (firstSend) {
    abouts.set(sessionId, sent[0]);
    sendChips.delete(sessionId);
  }
  const left = pressed ? have.filter((c) => !pressed.some((p) => same(p, c))) : NONE;
  if (left.length !== have.length) put(sessionId, left);
  return sent;
}

/**
 * What `session.create` says the new thread is about. Kept until the thread
 * exists, so a create that failed and is tried again still says it.
 */
export function aboutFor(sessionId: string, created: (id: string) => boolean = (id) => !!sessionStore.metaOf(id)): ContextChip | undefined {
  if (!created(sessionId)) return abouts.get(sessionId);
  abouts.delete(sessionId);
  return undefined;
}

/**
 * What `session.create` carries as `about`: a LifeOS row alone, the one thing a host links a new thread to
 * (work/lifeos/links.ts `entityOf`). A file's chip is a line of the message and an item the thread holds; its
 * path may be another computer's, and a host's fence refuses such a path in a create (Ask beside a Teams file
 * once made no thread for it).
 */
export function createAbout(sessionId: string): ContextChip | undefined {
  const about = aboutFor(sessionId);
  return about?.ref.at === "lifeos" ? about : undefined;
}

const quoted = (text: string): string => text.split("\n").map((line) => `> ${line}`).join("\n");

/**
 * One chip as the model reads it: a line of its own, quoted under it a
 * selection's words, a mention's excerpt, or a task's notes for a code thread
 * that cannot read LifeOS (its `quote`, past an excerpt's length); for a file,
 * its place and path and no word from inside it (`chipUnder`).
 */
export function chipLine(chip: ContextChip): string {
  // One line, whatever the label holds: a label that ran onto a second line would read as the person's own words.
  const head = `About this ${CHIP_NOUN[chip.kind] ?? chip.kind}: ${chip.label.replace(/\s+/g, " ").trim()} (${chipRefWords(chip)})`;
  const under = chipUnder(chip);
  return under ? `${head}\n${quoted(under)}` : head;
}

/**
 * The message as sent: each chip's line, then the person's words. A message
 * that opens with a slash command keeps the command first, since a harness
 * reads a command only at the start, and the chips follow it.
 */
export function withContextChips(sent: readonly ContextChip[], text: string): string {
  if (sent.length === 0) return text;
  const lines = sent.map(chipLine).join("\n");
  if (!text) return lines;
  return text.startsWith("/") ? `${text}\n\n${lines}` : `${lines}\n\n${text}`;
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** A thread's chips, live. */
export function useContextChips(sessionId: string | undefined): readonly ContextChip[] {
  return useSyncExternalStore(subscribe, () => contextChipsOf(sessionId));
}

/** Test seam: forget everything (a module-level store). */
export function resetContextChips(): void {
  submitted.clear();
  chips.clear();
  abouts.clear();
  sendChips.clear();
}

chipPort.set({
  count: (sessionId) => contextChipsOf(sessionId).length,
  snapshot: (sessionId) => contextChipsOf(sessionId),
  send(sessionId, firstSend, text, pressed) {
    const sent = takeContextChips(sessionId, firstSend, pressed);
    if (firstSend && sent.length && oneDocketEnabled()) submitted.set(sessionId, { text, chips: sent });
    return withContextChips(sent, text);
  },
  submittedText: id => submitted.get(id)?.text,
  settleSend(id, created) {
    const held = submitted.get(id);
    if (!held) return;
    submitted.delete(id);
    if (!created) {
      abouts.delete(id);
      const later = contextChipsOf(id).filter(c => !held.chips.some(prev => same(prev, c)));
      put(id, [...held.chips, ...later]);
    }
  },
  about: createAbout,
});
