import { useMemo } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
// Values from the zod-free leaves only (awaySpaces.ts, awayKinds.ts): this module is in the window's first paint.
import type { AwayDecided, AwayState } from "@server/shared/away";
import { awayKindsOf, AWAY_OFF_STATE, AWAY_SPACE_HELD } from "@server/shared/awayKinds";
import {
  anyKindAway,
  awayRecordFor,
  awayRecordsOf,
  awayStateFrom,
  mergeAwayRecords,
  setAwayKinds,
  setAwaySpace,
  type AwayRecords,
} from "@server/shared/awaySpaces";
import type { AwaySnapshot } from "@server/shared/contract-away";
import { kindOfKey } from "@server/shared/workspaceKey";
import { loadToast } from "../components/ui/toaster";
import { awayPlace, awaySpaces, resetAwayPlaceForTest, useAwayPlace, useAwaySpaces, watchAwayPlace, type AwayPlace, type AwaySpace } from "./awayPlace";
import { registry } from "./connection/registry";
import type { EnvLink } from "./connection/link";
import { afterOpen } from "./tcserver/openPhase";
import { useWorkOn, workSwitch } from "./workSwitch";

/**
 * Away from computer (src/shared/away.ts): the person's own state, one copy
 * per host, mirrored between hosts by the hosts themselves. Each host's copy
 * and its tally of decisions come from one `away.get` when its link opens and
 * from every `away` push after. The rail's row (chrome/AwayRow.tsx) and the
 * menu read this machine's host (at /ui, the page's host); the return toast
 * (chrome/AwayReturn.tsx) reads every host's tally, live pushes only. One
 * switch a workspace, by its key (lib/awayPlace.ts names the one in front),
 * and one press for all of them.
 */

export type HostAway = AwaySnapshot;

type State = {
  /** Each host's copy as it last said it, by environment id. */
  hosts: Readonly<Record<string, HostAway>>;
  /** The person's flip on the primary host, shown until the host answers it. */
  pending: AwayState | null;
};

export const awayStore = createStore<State>(() => ({ hosts: {}, pending: null }));

/** A live push changed a host's copy: what it was and what it is now. */
export type AwayPushListener = (environmentId: string, before: HostAway | undefined, after: HostAway) => void;

const pushListeners = new Set<AwayPushListener>();

/** Hear every live `away` push (never the `away.get` at a link's open). */
export function onAwayPush(listener: AwayPushListener): () => void {
  pushListeners.add(listener);
  return () => {
    pushListeners.delete(listener);
  };
}

function setHost(environmentId: string, snapshot: HostAway): void {
  awayStore.setState({ hosts: { ...awayStore.getState().hosts, [environmentId]: snapshot } });
}

async function load(link: EnvLink): Promise<void> {
  try {
    const snapshot = await link.request<AwaySnapshot>("away.get", {});
    setHost(link.environmentId, snapshot);
  } catch {
    // A host from before Away answers nothing: it has no state to show.
  }
}

/** Follow one host: its state at open, then its pushes. */
export function attachAwayLink(link: EnvLink): () => void {
  // The primary host's state is read at once: its switch acts on it. Another host's tally may wait for the second
  // phase (tcserver/openPhase.ts).
  const offOpen = link.onOpen(() => (link.environmentId === registry.primaryEnvironmentId ? void load(link) : afterOpen(link, () => load(link))));
  const offPush = link.onPush((push) => {
    if (push.push !== "away") return;
    const before = awayStore.getState().hosts[link.environmentId];
    const after = { state: push.state, decided: push.decided, ...(push.spacesHeld ? { spacesHeld: true } : {}) };
    setHost(link.environmentId, after);
    for (const listener of pushListeners) listener(link.environmentId, before, after);
  });
  if (link.connected) void load(link);
  return () => {
    offOpen();
    offPush();
  };
}

let started = false;
const attached = new Map<string, () => void>();

/** Follow every host's Away state and the workspace in front; idempotent. */
export function startAway(): void {
  watchAwayPlace();
  if (started) return;
  started = true;
  registry.onLink((link, event) => {
    attached.get(link.environmentId)?.();
    attached.delete(link.environmentId);
    if (event === "added") {
      attached.set(link.environmentId, attachAwayLink(link));
      return;
    }
    const { [link.environmentId]: _gone, ...hosts } = awayStore.getState().hosts;
    awayStore.setState({ hosts });
  });
}

const shown = (s: State): AwayState => s.pending ?? s.hosts[registry.primaryEnvironmentId]?.state ?? AWAY_OFF_STATE;

/** One reading of the records a state, so a selector that asks twice parses once. */
let parsed: { state: AwayState; records: AwayRecords } | null = null;
function recordsOf(state: AwayState): AwayRecords {
  if (parsed?.state !== state) parsed = { state, records: awayRecordsOf(state) };
  return parsed.records;
}

/** This machine's records now (the flip in flight, else the host's word). */
export const awayRecords = (): AwayRecords => recordsOf(shown(awayStore.getState()));

/** Whether a workspace is away, and since when; off for no key. */
const markOf = (state: AwayState, key: string | null): { on: boolean; at: number } => {
  const mark = awayRecordFor(recordsOf(state), key)?.mark;
  return { on: mark?.on ?? false, at: mark?.at ?? 0 };
};

/** Whether every workspace is away: Code's and, where some computer has Work, Work's. */
const everywhere = (state: AwayState, work: boolean): boolean => {
  const kinds = awayKindsOf(awayStateFrom(recordsOf(state)));
  return kinds.code && (!work || kinds.work);
};

/** Whether any workspace is away, Work's counted only where some computer has Work. */
const anywhere = (state: AwayState, work: boolean): boolean => anyKindAway(recordsOf(state), "code") || (work && anyKindAway(recordsOf(state), "work"));

/** Whether this workspace is away on this machine's host, read now (a menu's tick). */
export const awayOn = (key: string | null | undefined): boolean => markOf(shown(awayStore.getState()), key ?? null).on;

/** One workspace's switch, live. */
export function useAwayOn(key: string | null | undefined): boolean {
  return useStore(awayStore, (s) => markOf(shown(s), key ?? null).on);
}

/** How much of a kind is away: every workspace of it, some, or none (Work's page says it of the jobs). */
export function useAwayKind(kind: "code" | "work"): "all" | "some" | "none" {
  return useStore(awayStore, (s) => {
    const records = recordsOf(shown(s));
    return awayKindsOf(awayStateFrom(records))[kind] ? "all" : anyKindAway(records, kind) ? "some" : "none";
  });
}

/** Away as the controls draw it: every workspace at once, the ones away, and the workspace in front. */
export interface AwayView {
  /** Every workspace is away: the foot's switch is on. */
  all: boolean;
  /** Some workspace is away. */
  any: boolean;
  /** When "all" last went on; 0 while it is not. */
  at: number;
  /** The workspaces that are away, in the order the window lists its workspaces, then any it cannot name. */
  away: readonly AwaySpace[];
  /** The key of the workspace in front; null where it has no switch. */
  key: string | null;
  /** The name of the workspace that key names. */
  label: string;
  /** Whether the workspace in front is away. */
  here: boolean;
  /** This machine's host refuses a press on one workspace for now (a linked computer runs the older build): none is offered. */
  held: boolean;
}

/** A key the window lists no workspace for (one since removed, or of a computer not linked now), as words: what follows its kind. */
const unnamed = (key: string): string => key.slice(key.lastIndexOf(":") + 1) || key;

/** A state as the controls draw it; `work` is whether some computer has Work. */
export function awayViewOf(state: AwayState, { key, label }: AwayPlace, spaces: readonly AwaySpace[], work: boolean, held = false): AwayView {
  const records = recordsOf(state);
  const counts = (space: string): boolean => work || kindOfKey(space) !== "work";
  const away = spaces.filter((space) => counts(space.key) && markOf(state, space.key).on);
  const named = new Set(spaces.map((space) => space.key));
  for (const own of Object.keys(records.spaces)) if (!named.has(own) && counts(own) && records.spaces[own].on) away.push({ key: own, label: unnamed(own) });
  const all = everywhere(state, work);
  const since = Math.max(records.all.code.at, work ? records.all.work.at : 0);
  return { all, any: anywhere(state, work), at: all ? since : 0, away, key, label, here: markOf(state, key).on, held };
}

/** Read now, outside React (the menu, a command). */
export const awayView = (): AwayView => awayViewOf(shown(awayStore.getState()), awayPlace(), awaySpaces(), workSwitch.anyOn(), awayHeld());

/** Whether this machine's host holds one-workspace presses, read now. */
export const awayHeld = (): boolean => awayStore.getState().hosts[registry.primaryEnvironmentId]?.spacesHeld === true;

/** This machine's Away (the page's host at /ui). */
export function useAway(): AwayView {
  const place = useAwayPlace();
  const spaces = useAwaySpaces();
  const work = useWorkOn();
  const state = useStore(awayStore, shown);
  const held = useStore(awayStore, (s) => s.hosts[registry.primaryEnvironmentId]?.spacesHeld === true);
  return useMemo(() => awayViewOf(state, place, spaces, work, held), [state, place, spaces, work, held]);
}

/** What a press on a workspace the window cannot name is refused with, before anything is sent. */
export const AWAY_NO_WORKSPACE = "This workspace has no Away switch yet";

/** What the person asks of Away: one workspace's switch, or all of them at once. */
export type AwayAsk = { space: { key: string; on: boolean } } | { all: boolean };

/**
 * A flip as `away.set` takes it. All workspaces is `enabled`; while no computer has Work it is `code` alone, so
 * the press never speaks for a Work thread left from when Work was on.
 */
export function awayParams(ask: AwayAsk, work = workSwitch.anyOn()): { space: { key: string; on: boolean } } | { enabled: boolean } | { code: boolean } {
  if ("space" in ask) return { space: ask.space };
  return work ? { enabled: ask.all } : { code: ask.all };
}

/** The state a flip makes of the one shown, by the hosts' own rules; null when it changes nothing. */
function flipped(state: AwayState, ask: AwayAsk, work: boolean): AwayState | null {
  const records = recordsOf(state);
  const now = Date.now();
  const next = "space" in ask ? setAwaySpace(records, ask.space.key, ask.space.on, now, "") : setAwayKinds(records, work ? { code: ask.all, work: ask.all } : { code: ask.all }, now, "");
  return next && awayStateFrom(next);
}

/**
 * Send one flip to this machine's host: shown at once through `pending` until the host answers, then the host's
 * stamped state, joined record by record with what its pushes said meanwhile. Rejects with the host's refusal
 * after putting the row back.
 */
export async function sendAway(ask: AwayAsk): Promise<void> {
  // The window turns on only a workspace it can name: a key from a layout or from a computer's own answer.
  if ("space" in ask && ask.space.on && !awaySpaces().some((space) => space.key === ask.space.key)) throw new Error(AWAY_NO_WORKSPACE);
  const environmentId = registry.primaryEnvironmentId;
  const work = workSwitch.anyOn();
  const flip = flipped(shown(awayStore.getState()), ask, work);
  if (flip) awayStore.setState({ pending: flip });
  const settle = (): boolean => {
    if (!flip || awayStore.getState().pending !== flip) return false;
    awayStore.setState({ pending: null });
    return true;
  };
  try {
    const { state } = await registry.linkOf(environmentId).request<{ state: AwayState }>("away.set", awayParams(ask, work));
    settle();
    const { hosts } = awayStore.getState();
    const heard = hosts[environmentId];
    const joined = heard ? awayStateFrom(mergeAwayRecords(awayRecordsOf(heard.state), awayRecordsOf(state))) : state;
    awayStore.setState({ hosts: { ...hosts, [environmentId]: { ...heard, decided: heard?.decided ?? { since: 0, threads: [] }, state: joined } } });
  } catch (err) {
    settle();
    throw err;
  }
}

/** What a refusal says in a person's words: the host's reason where it is one he can act on, else the plain line. */
export function awayRefusalWords(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes(AWAY_SPACE_HELD) ? AWAY_SPACE_HELD : "Couldn't change Away";
}

/**
 * The person's flip from the foot or a menu: a refusal (a key without approve, a host from before Away, one
 * workspace alone behind an older computer) puts the row back and says so in the shared toast. Answers whether
 * the host saved it.
 */
export async function setAway(ask: AwayAsk): Promise<boolean> {
  try {
    await sendAway(ask);
    return true;
  } catch (err) {
    void loadToast().then((toast) => toast.error(awayRefusalWords(err)));
    return false;
  }
}

/** The foot's press: all workspaces off when every one is away, else all on. */
export function toggleAway(): void {
  void setAway({ all: !awayView().all });
}

/** Flip one workspace by its key (its menu's tick, the menu bar's row for the one in front). Nothing for no key. */
export function toggleAwayIn(key: string | null | undefined): void {
  if (key) void setAway({ space: { key, on: !awayOn(key) } });
}

/** How many threads a tally holds that decided at least once. */
export function decidedThreads(decided: AwayDecided | undefined): number {
  return decided ? decided.threads.filter((t) => t.count > 0).length : 0;
}

/** Tests: forget every host, the flip and the listener. */
export function resetAwayForTest(state: Partial<State> = {}): void {
  for (const off of attached.values()) off();
  attached.clear();
  started = false;
  pushListeners.clear();
  resetAwayPlaceForTest();
  awayStore.setState({ hosts: {}, pending: null, ...state });
}
