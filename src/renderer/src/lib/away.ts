import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
// Values from the zod-free leaves only (awaySpaces.ts, awayKinds.ts): this module is in the window's first paint.
import type { AwayDecided, AwayState } from "@server/shared/away";
import { awayKindsOf, AWAY_OFF_STATE } from "@server/shared/awayKinds";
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
import { loadToast } from "../components/ui/toaster";
import { awayPlace, resetAwayPlaceForTest, useAwayPlace, watchAwayPlace, type AwayPlace } from "./awayPlace";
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
    const after = { state: push.state, decided: push.decided };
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

/** Away as the control draws it: the workspace in front and its switch, and whether Away is on anywhere or everywhere. */
export interface AwayView {
  /** The key of the workspace in front; null holds the control. */
  key: string | null;
  label: string;
  here: boolean;
  /** When the workspace in front last flipped. */
  at: number;
  any: boolean;
  all: boolean;
}

/** A state as the control draws it for a place; `work` is whether some computer has Work. */
export function awayViewOf(state: AwayState, { key, label }: AwayPlace, work: boolean): AwayView {
  const mark = markOf(state, key);
  return { key, label, here: mark.on, at: mark.at, any: anywhere(state, work), all: everywhere(state, work) };
}

/** Read now, outside React (the menu, a command). */
export const awayView = (): AwayView => awayViewOf(shown(awayStore.getState()), awayPlace(), workSwitch.anyOn());

/** This machine's Away (the page's host at /ui) for the workspace in front. */
export function useAway(): AwayView {
  const { key, label } = useAwayPlace();
  const work = useWorkOn();
  const here = useStore(awayStore, (s) => markOf(shown(s), key).on);
  const at = useStore(awayStore, (s) => markOf(shown(s), key).at);
  const any = useStore(awayStore, (s) => anywhere(shown(s), work));
  const all = useStore(awayStore, (s) => everywhere(shown(s), work));
  return { key, label, here, at, any, all };
}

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
    awayStore.setState({ hosts: { ...hosts, [environmentId]: { decided: heard?.decided ?? { since: 0, threads: [] }, state: joined } } });
  } catch (err) {
    settle();
    throw err;
  }
}

/**
 * The person's flip from the rail or a menu: a refusal (a key without approve, a host from before Away) puts the
 * row back and says so in the shared toast. Answers whether the host saved it.
 */
export async function setAway(ask: AwayAsk): Promise<boolean> {
  try {
    await sendAway(ask);
    return true;
  } catch {
    void loadToast().then((toast) => toast.error("Couldn't change Away"));
    return false;
  }
}

/** Flip the workspace in front (the rail's press, the menu's tick). Nothing while it has no key. */
export function toggleAway(): void {
  const { key, here } = awayView();
  if (key) void setAway({ space: { key, on: !here } });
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
