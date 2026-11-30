import { useSyncExternalStore } from "react";
import type { OutboxRow } from "work-kit/mail";

/**
 * The drafts an agent made that he has opened, kept by this window's profile (work-kit's `MailKit.draftMark`): a
 * Drafts row carries the unread dot until he opens it, here or beside its thread. Only ids are kept, newest last.
 */

const KEY = "tc.mail.draftsSeen";
const LIMIT = 500;
const listeners = new Set<() => void>();
let seen: Set<string> | null = null;

function read(): Set<string> {
  if (seen) return seen;
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    seen = new Set(Array.isArray(kept) ? kept.filter((v): v is string => typeof v === "string") : []);
  } catch {
    seen = new Set();
  }
  return seen;
}

/** Marks a draft opened. */
export function draftOpened(id: string): void {
  const now = read();
  if (now.has(id)) return;
  seen = new Set([...now, id].slice(-LIMIT));
  try {
    localStorage.setItem(KEY, JSON.stringify([...seen]));
  } catch {
    // A full store keeps the mark for this window alone.
  }
  for (const listener of listeners) listener();
}

/** A draft an agent made (a thread's or a bot's) that he has not opened. */
export function useDraftFresh(row: OutboxRow): boolean {
  const all = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    read,
  );
  return Boolean(row.origin || row.botId) && row.status === "draft" && !all.has(row.id);
}

/** Forgets every mark (tests). */
export function resetDraftsSeen(): void {
  seen = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing kept.
  }
}
