import { useSyncExternalStore } from "react";
import type { ActProgress, HeldRef } from "@shared/work";

/**
 * How far each running press has got, by host and row: what the host's `work.outbox.progress` pushes say, held while
 * the row sends and dropped when it ends. Apart from the Outbox's lists, so a push a few times a second redraws the
 * one row it names and asks nothing of the host.
 */
const running = new Map<string, ActProgress>();
const listeners = new Set<() => void>();
const keyOf = (environmentId: string, id: string): string => `${environmentId}\u0000${id}`;
const tell = (): void => {
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void): (() => void) => (listeners.add(fn), () => void listeners.delete(fn));

/** A host said how far one of its rows has got. */
export function noteProgress(environmentId: string, id: string, progress: ActProgress): void {
  running.set(keyOf(environmentId, id), progress);
  tell();
}

/** A row stopped running: what it said of its progress goes. */
export function dropProgress(environmentId: string, id: string): void {
  if (running.delete(keyOf(environmentId, id))) tell();
}

/** How far a row has got, while it says so. */
export function useCarryProgress(environmentId: string | undefined, ref: HeldRef): ActProgress | null {
  const key = environmentId && ref.at === "host" ? keyOf(environmentId, ref.id) : null;
  return useSyncExternalStore(subscribe, () => (key ? (running.get(key) ?? null) : null));
}

/** A row's progress in its own words: "4.0 of 9.0 MB" for a file's bytes, "38 of 212" for a folder's files. */
export function progressWords(p: ActProgress): string {
  if (p.unit === "files") return `${p.done} of ${p.total}`;
  const mb = (n: number): string => (n < 10 * 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) : String(Math.round(n / 1024 / 1024)));
  return `${mb(p.done)} of ${mb(p.total)} MB`;
}
