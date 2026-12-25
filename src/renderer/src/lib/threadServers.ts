import { useMemo, useSyncExternalStore } from "react";
import { defineChunk } from "./lazyChunk";
import type { ServerStepAt } from "./serverSteps";
import { sessionStore } from "./tcserver/store";
import type { SessionMeta } from "./tcserver/types";

/**
 * Which servers stand beside a thread, and how its pane is set (docs/agents/servers.md "9. Terminals in threads").
 * Every thread that paints reads this, so it holds no more: which servers is on the thread's own row
 * (`SessionMeta.servers`), and one that used none costs that read. What stands in each, and his own open, are
 * lib/serverBeside.ts, loaded when there is one.
 */

/** What a dragged server carries: its id, under this type. */
export const SERVER_DRAG = "application/x-docket-server";

/** The threads a pane answers for: the thread, and a master's batch threads, whose agents he watches from the master. */
export const answersFor = (rootId: string): SessionMeta[] => {
  const root = sessionStore.metaOf(rootId);
  return root ? [root, ...sessionStore.threadsOf(rootId)] : [];
};
const readServers = (rootId: string): string => [...new Set(answersFor(rootId).flatMap((m) => m.servers?.map((u) => u.id) ?? []))].join("\n");
export const subscribeMetas = (fn: () => void): (() => void) => sessionStore.onMetaChange(fn);
const NONE: readonly string[] = [];

/** The ids of the servers a thread's pane shows, the first used first. */
export function useThreadServers(rootId: string | null): readonly string[] {
  const key = useSyncExternalStore(subscribeMetas, () => (rootId ? readServers(rootId) : ""));
  return useMemo(() => (key ? key.split("\n") : NONE), [key]);
}

export interface ServerSeat {
  /** the server on top; null: the newest */
  server: string | null;
  /** the ones he closed: a thread that goes on using one does not bring it back */
  closed: readonly string[];
  /** he opened it in a row too narrow for both: it takes the thread's place until he goes back */
  over: boolean;
  /** the pane's share of the row, in percent */
  split: number;
}
export const SPLIT_START = 54;
const SEAT: ServerSeat = { server: null, closed: [], over: false, split: SPLIT_START };
const SEATS_KEY = "docket.serverSeats";
const SEATS_KEPT = 60;

let seats: Map<string, ServerSeat> | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const tell = (): void => [...listeners].forEach((fn) => fn());

function readSeats(): Map<string, ServerSeat> {
  if (seats) return seats;
  try {
    const kept = JSON.parse(localStorage.getItem(SEATS_KEY) ?? "[]") as [string, Partial<ServerSeat>][];
    seats = new Map(kept.map(([id, seat]) => [id, { ...SEAT, ...seat, over: false }]));
  } catch {
    seats = new Map();
  }
  return seats;
}
export const seatOf = (rootId: string): ServerSeat => readSeats().get(rootId) ?? SEAT;
export function setSeat(rootId: string, patch: Partial<ServerSeat>): void {
  const all = readSeats();
  const next = { ...seatOf(rootId), ...patch };
  all.delete(rootId);
  all.set(rootId, next);
  while (all.size > SEATS_KEPT) all.delete(all.keys().next().value!);
  try {
    localStorage.setItem(SEATS_KEY, JSON.stringify([...all].map(([id, { server, closed, split }]) => [id, { server, closed, split }])));
  } catch {
    // no storage: it lasts as long as the window
  }
  tell();
}
export const useServerSeat = (rootId: string): ServerSeat => useSyncExternalStore(subscribe, () => seatOf(rootId));

/** The tab on top of a code thread's pane, of those he has not closed. */
export const shownServer = (ids: readonly string[], seat: ServerSeat): string | null => (seat.server && ids.includes(seat.server) ? seat.server : (ids.at(-1) ?? null));

// ── his own open ─────────────────────────────────────────────────────────

const beside = defineChunk("serverBeside", () => import("./serverBeside"));
/** He opens a server beside a thread, by its id or its name: a drop, a step of the transcript (`at`), the composer. `writing`: he is in the middle of a message, so the caret stays there. */
export const openServerNamed = (sessionId: string, server: string, at: ServerStepAt | null = null, writing = false): Promise<void> => beside.load().then((m) => m.openServerNamed(sessionId, server, at, writing));
