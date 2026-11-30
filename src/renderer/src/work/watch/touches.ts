import { useEffect, useSyncExternalStore } from "react";
import type { WatchAnswer, WatchName, WorkingPush, WorkingWhere } from "@shared/contract-work-working";
import { busyOn, DWELL_MS, type WorkingEffect } from "@shared/work/working";
import { registry } from "../../lib/connection";
import { subagentPort } from "../../lib/subagentPort";
import { AGENT_GLYPHS } from "../../surfaces/threads/threadTypes";
import type { BarAgent } from "../canvas/kind";
import { sessionStore } from "../../lib/tcserver/store";
import { setWriteClock } from "./follow";

/**
 * What a Work thread's subagents touch, as this window hears it (docs/agents/work-subagent-file.md "Watching"): a mounted
 * seat whose thread has a subagent with a record asks `work.watch` for its pane while it is mounted, again when its
 * socket reopens, and lets go on unmount. Each `work.touch` is kept as the newest per item and agent; one older than
 * what the pane holds (`seq`) is dropped. From them: who is at work on each item (`busyOn`'s ten seconds, while the
 * agent's row says it is working), one timer a pane, and a primitive key a seat reads, so a touch that changes no one's
 * state renders nothing; when each agent last wrote each thing, for Follow's dwell (`setWriteClock`); and the names of
 * the things with no item, for their tabs. Times are this window's, when the touch arrived: the host's clock may differ.
 */

export interface Touch {
  by: string;
  ref: string;
  effect: WorkingEffect;
  where?: WorkingWhere;
  /** this window's time the touch arrived */
  at: number;
  /** the host's order of the pane's touches: a later one wins a merge */
  seq: number;
}

interface Pane {
  env: string;
  id: string;
  watchers: number;
  seq: number;
  names: readonly WatchName[];
  /** item → agent → its newest touch there, agents in the order they first touched the item */
  items: Map<string, Map<string, Touch>>;
  /** item → agent → its newest write there, kept apart so a read after it moves neither the dot nor Follow's place */
  wrote: Map<string, Map<string, Touch>>;
  /** the watch has answered once: its names are the start's */
  answered: boolean;
  /** `by ref` of things with no item the window asked the names of again, once each */
  named: Set<string>;
  /** `by ref` → the item it was seated as: a later touch naming only the ref is that item's (a write by path) */
  seated: Map<string, string>;
  /** `by ref` → the newest write with a place but no item (a document written by path), until its item is known (`seatRef`) */
  places: Map<string, Touch>;
  /** `by ref` → when it was last written, kept for Follow's dwell (`DWELL_MS`) and no longer */
  writes: Map<string, number>;
  /** an item and the agents at work on it, one line each, items in the pane's touch order (`busyOf`) */
  busy: string;
  /** the items a working agent wrote in its last ten seconds, one a line: a tab's writing dot (`useWritingKey`) */
  writing: string;
  timer: ReturnType<typeof setTimeout> | null;
}

const panes = new Map<string, Pane>();
const listeners = new Map<string, Set<() => void>>();
/** Who hears each touch of an item (a kind's body: a document's tint, a deck's slide), by `env pane item`. */
const itemListeners = new Map<string, Set<(touch: Touch) => void>>();
const clockListeners = new Set<() => void>();
const keyOf = (env: string, pane: string): string => `${env}\n${pane}`;
const CHANGES: ReadonlySet<WorkingEffect> = new Set(["write", "suggest", "held"]);
/** An agent counts as at work while its row says it is (`busyOn`'s `working`). */
const working = (by: string): boolean => {
  const status = sessionStore.metaOf(by)?.status;
  return status === "running" || status === "starting";
};

function emit(key: string): void {
  for (const listener of listeners.get(key) ?? []) listener();
}

/** Who is at work on each item now, and one timer for when that next changes. */
function rebusy(pane: Pane): void {
  if (pane.timer) clearTimeout(pane.timer);
  pane.timer = null;
  const now = Date.now();
  let wait: number | null = null;
  const lines: string[] = [];
  const writing: string[] = [];
  const sooner = (at: number | null): void => {
    if (at !== null) wait = wait === null ? at : Math.min(wait, at);
  };
  for (const [item, agents] of pane.items) {
    const busy = busyOn([...agents.values()], now, working);
    if (busy.by.length) lines.push(`${item}\u0001${busy.by.join("\u0001")}`);
    sooner(busy.wait);
  }
  // A tab says "being written" only for a write, held through a read that came after it: a read, an open or a suggestion
  // is work on the file, not writing it.
  for (const [item, agents] of pane.wrote) {
    const wrote = busyOn([...agents.values()], now, working);
    if (wrote.by.length) writing.push(item);
    sooner(wrote.wait);
  }
  const next = lines.join("\n");
  const wrote = writing.join("\n");
  if (wait !== null) pane.timer = setTimeout(() => rebusy(pane), wait);
  if (next === pane.busy && wrote === pane.writing) return;
  pane.busy = next;
  pane.writing = wrote;
  emit(keyOf(pane.env, pane.id));
}

function ask(pane: Pane, on: boolean): void {
  void registry
    .linkOf(pane.env)
    .request<WatchAnswer>("work.watch", { sessionId: pane.id, on })
    .then(
      (answer) => {
        if (!on || panes.get(keyOf(pane.env, pane.id)) !== pane) return;
        pane.names = answer.names;
        pane.answered = true;
        emit(keyOf(pane.env, pane.id));
      },
      () => undefined,
    );
}

/** A mounted seat watches its thread's pane on its host while this is held. Returns its off. */
export function watchPane(env: string, paneId: string): () => void {
  const key = keyOf(env, paneId);
  let pane = panes.get(key);
  if (!pane) {
    pane = { env, id: paneId, watchers: 0, seq: -1, names: [], items: new Map(), wrote: new Map(), places: new Map(), seated: new Map(), answered: false, named: new Set(), writes: new Map(), busy: "", writing: "", timer: null };
    panes.set(key, pane);
  }
  const held = pane;
  if (held.watchers++ === 0) ask(held, true);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--held.watchers > 0) return;
    ask(held, false);
    if (held.timer) clearTimeout(held.timer);
    panes.delete(key);
    emit(key);
    for (const listener of clockListeners) listener();
  };
}

/** One `work.touch`, and a test's seam for it. */
export function applyTouch(env: string, push: WorkingPush, now = Date.now()): void {
  const pane = panes.get(keyOf(env, push.pane));
  if (!pane || push.seq <= pane.seq) return;
  pane.seq = push.seq;
  const touch: Touch = { by: push.by, ref: push.ref, effect: push.effect, ...(push.where ? { where: push.where } : {}), at: now, seq: push.seq };
  // A touch that names only its ref, of a thing already seated (a write by path after its tab opened), is its item's.
  const item = push.item ?? pane.seated.get(`${push.by} ${push.ref}`);
  if (item) {
    const agents = pane.items.get(item) ?? new Map<string, Touch>();
    agents.set(push.by, touch);
    pane.items.set(item, agents);
    if (push.effect === "write") {
      const wrote = pane.wrote.get(item) ?? new Map<string, Touch>();
      wrote.set(push.by, touch);
      pane.wrote.set(item, wrote);
    }
    for (const listener of itemListeners.get(`${keyOf(env, push.pane)}\n${item}`) ?? []) listener(touch);
  } else if (push.effect === "write" && push.where) {
    pane.places.set(`${push.by} ${push.ref}`, touch);
  }
  if (CHANGES.has(push.effect)) {
    for (const [key, at] of pane.writes) if (now - at >= DWELL_MS) pane.writes.delete(key);
    pane.writes.set(`${push.by} ${push.ref}`, now);
    for (const listener of clockListeners) listener();
  }
  rebusy(pane);
}

/** Hears each touch of one item as it lands: the item's body alone wakes, never the pane. Returns its off. */
export function onItemTouch(env: string, paneId: string, item: string, listener: (touch: Touch) => void): () => void {
  const key = `${keyOf(env, paneId)}\n${item}`;
  const set = itemListeners.get(key) ?? new Set<(touch: Touch) => void>();
  itemListeners.set(key, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) itemListeners.delete(key);
  };
}

/**
 * A thing of an agent's record now has its item (the seat answered it, or the record names it): the place a write by path
 * left under its ref becomes the item's, unless the agent wrote there since. Follow then finds it (`touchOf`).
 */
export function seatRef(env: string, paneId: string, by: string, ref: string, item: string): void {
  const pane = panes.get(keyOf(env, paneId));
  const key = `${by} ${ref}`;
  if (!pane) return;
  // Kept after seating, so a later touch naming only the ref reaches the item's body as its own.
  pane.seated.set(key, item);
  const touch = pane.places.get(key);
  if (!touch) return;
  pane.places.delete(key);
  const wrote = pane.wrote.get(item) ?? new Map<string, Touch>();
  // The host's order decides: a write it sent later than this one, already the item's, stays.
  if ((wrote.get(by)?.seq ?? -Infinity) > touch.seq) return;
  wrote.set(by, touch);
  pane.wrote.set(item, wrote);
}

/** Where an agent last wrote in an item (a document's block, a deck's slide), else its newest touch there, or null: a read after a write leaves Follow's place on the write. */
export function touchOf(env: string, paneId: string, item: string, by: string): Touch | null {
  const pane = panes.get(keyOf(env, paneId));
  return pane?.wrote.get(item)?.get(by) ?? pane?.items.get(item)?.get(by) ?? null;
}

const subscribers = new Map<string, (listener: () => void) => () => void>();
/** One subscribe a pane, so a re-render does not subscribe again. */
function subscribe(key: string): (listener: () => void) => () => void {
  let made = subscribers.get(key);
  if (!made) {
    made = (listener) => {
      const set = listeners.get(key) ?? new Set<() => void>();
      listeners.set(key, set);
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(key);
      };
    };
    subscribers.set(key, made);
  }
  return made;
}

/** Who is at work on each item of a pane now, as one string (`busyOf` reads it). */
export const readBusy = (env: string, paneId: string): string => panes.get(keyOf(env, paneId))?.busy ?? "";
/** `readBusy`, live: primitive, so an equal answer renders nothing. */
export function useBusyKey(env: string, paneId: string): string {
  return useSyncExternalStore(subscribe(keyOf(env, paneId)), () => readBusy(env, paneId));
}

/** The items a working agent wrote in its last ten seconds, one a line: primitive, read back by splitting on new lines. */
export const readWriting = (env: string, paneId: string): string => panes.get(keyOf(env, paneId))?.writing ?? "";
export function useWritingKey(env: string, paneId: string): string {
  return useSyncExternalStore(subscribe(keyOf(env, paneId)), () => readWriting(env, paneId));
}

/**
 * The pane's items now: a touch kept for an item that closed goes, so a long-lived thread holds the files it shows.
 * The seat tells it each time the pane's list changes.
 */
export function pruneItems(env: string, paneId: string, open: ReadonlySet<string>): void {
  const pane = panes.get(keyOf(env, paneId));
  if (!pane) return;
  let gone = false;
  for (const item of pane.items.keys()) if (!open.has(item)) gone = pane.items.delete(item) || gone;
  for (const item of pane.wrote.keys()) if (!open.has(item)) gone = pane.wrote.delete(item) || gone;
  // A ref seated as a closed item maps to nothing: a later write naming only the ref waits for its item again.
  for (const [key, item] of pane.seated) if (!open.has(item)) pane.seated.delete(key);
  if (gone) rebusy(pane);
}

/** `useBusyKey` read back: item → the agents at work on it, newest first. */
export function busyOf(key: string): Map<string, string[]> {
  return new Map(
    key
      ? key.split("\n").map((line) => {
          const [item, ...agents] = line.split("\u0001");
          return [item, agents] as const;
        })
      : [],
  );
}

const NO_NAMES: readonly WatchName[] = [];
/** The names of the pane's things with no item, as the watch answered them. */
export const namesOf = (env: string, paneId: string): readonly WatchName[] => panes.get(keyOf(env, paneId))?.names ?? NO_NAMES;
/**
 * A record gained things with no item and no name since the watch began (the watch answers names as it starts): the
 * pane asks the watch again, which answers them, at most once a thing. The subscription stands as it was.
 */
export function askNames(env: string, paneId: string, by: string, refs: readonly string[]): void {
  const pane = panes.get(keyOf(env, paneId));
  if (!pane || pane.watchers === 0 || !pane.answered) return;
  const fresh = refs.filter((ref) => !pane.named.has(`${by} ${ref}`) && !pane.names.some((n) => n.by === by && n.ref === ref));
  if (!fresh.length) return;
  for (const ref of fresh) pane.named.add(`${by} ${ref}`);
  ask(pane, true);
}

/** `namesOf`, live. */
export function useWatchNames(env: string, paneId: string): readonly WatchName[] {
  return useSyncExternalStore(subscribe(keyOf(env, paneId)), () => namesOf(env, paneId));
}

/** A seat asks for its pane's touches while `on` (its thread has a subagent with a record) and it is mounted. */
export function useWatchPane(env: string, paneId: string, on: boolean): void {
  useEffect(() => (on ? watchPane(env, paneId) : undefined), [env, paneId, on]);
}

/** The presence hues an agent may wear: never 4 or 7, which sit too near failed's red and needs-you's amber. */
const AGENT_HUES = [1, 2, 3, 5, 6, 8] as const;
/**
 * Each agent's hue in one file: distinct from the people's (`taken`) and from each other's while there are hues left,
 * in the order the agents came. The same list answers the same hues, so the bar's faces and the file's outlines agree.
 */
export function agentHues(agents: readonly string[], taken: readonly number[] = []): Map<string, number> {
  const free = AGENT_HUES.filter((hue) => !taken.includes(hue));
  const pool = free.length ? free : AGENT_HUES;
  return new Map(agents.map((by, index) => [by, pool[index % pool.length]]));
}

/** The agents that have touched an item, in the order they first did: the order their hues are given in. */
export function agentsOn(env: string, paneId: string, item: string): string[] {
  return [...(panes.get(keyOf(env, paneId))?.items.get(item)?.keys() ?? [])];
}

/**
 * The kind's bar's agents for an item: those at work on it now (`busy`, from `busyOf`), but the one whose view this is,
 * each named for its thread and ringed in its hue in this file (`taken`: the people's hues there).
 */
export function barAgentsOf(env: string, paneId: string, item: string, busy: readonly string[], taken: readonly number[], except: string | null): BarAgent[] {
  const hues = agentHues(agentsOn(env, paneId, item), taken);
  return busy.flatMap((by) => {
    if (by === except) return [];
    const meta = sessionStore.metaOf(by);
    return [{ id: by, name: meta?.title || "Subagent", glyph: AGENT_GLYPHS[meta?.agentType ?? "implementer"], hue: hues.get(by) ?? 1, onOpen: () => subagentPort.openChild(by) }];
  });
}

/** When an agent last wrote (or suggested, or held an act on) a thing of its record, in any watched pane; null when it has not. */
export function lastWriteAt(by: string, ref: string): number | null {
  let at: number | null = null;
  for (const pane of panes.values()) {
    const got = pane.writes.get(`${by} ${ref}`);
    if (got !== undefined && (at === null || got > at)) at = got;
  }
  return at;
}

// Follow's dwell reads when the shown subagent last wrote each thing.
setWriteClock({
  lastWriteAt,
  subscribe(listener) {
    clockListeners.add(listener);
    return () => clockListeners.delete(listener);
  },
});

registry.onLink((link, event) => {
  if (event === "removed") return;
  link.onPush((push) => {
    if (push.push === "work.touch") applyTouch(link.environmentId, push);
  });
  // A socket that came back holds no watch: each watched pane of its host asks again.
  // Its seq is the new socket's own, from wherever its host starts counting: the old high-water mark is forgotten.
  link.onOpen(() => {
    for (const pane of panes.values()) {
      if (pane.env !== link.environmentId || pane.watchers === 0) continue;
      pane.seq = -1;
      ask(pane, true);
    }
  });
});

// An agent's row that stops working ends its busy marks at once; a change to any other row is no work here.
sessionStore.onMetaChange((changes) => {
  for (const pane of panes.values()) {
    if ([...pane.items.values()].some((agents) => [...agents.keys()].some((by) => changes.ids.has(by)))) rebusy(pane);
  }
});

/** Test seam: forget every pane. */
export function resetTouches(): void {
  for (const pane of panes.values()) if (pane.timer) clearTimeout(pane.timer);
  panes.clear();
}
