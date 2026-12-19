import type { SessionStatus } from "@shared/events";
import { needCleared } from "@shared/needEnds";
import { useSyncExternalStore } from "react";
import { hostsHeld } from "../../chrome/hostOffline";
import { X } from "../../chrome/icons";
import type { MenuRow } from "../../chrome/menuRows";
import { HeldTip } from "../../components/heldTip";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { loadToast } from "../../components/ui/toaster";
import { registry } from "../../lib/connection";
import { hostFactsStore } from "../../lib/hostFacts";
import { linkMay, useLinksMay } from "../../lib/linkMayCore";
import { needLinePort, type LineNeed } from "../../lib/threads/needLinePort";
import { sessionStore } from "../../lib/tcserver/store";
import { threadKey, type NeedTarget } from "./activity/activity";

/**
 * Clearing a Needs you by hand (docs/agents/one-docket.md "Clearing a Needs you").
 * A press puts the need away and performs nothing: a held send stays in the
 * Outbox, a question stays answerable in its thread. The record is the host's
 * (`session.clearNeed`, the rule in src/shared/needEnds.ts), so it holds on
 * every computer of his; a new need on the same thread shows again.
 *
 * Clear stands where the amber mark stands and puts away what that mark
 * stands for: a row's own need, or its whole family where the row speaks for
 * the threads under it (a folded batch, an Overview row).
 */

export const CLEAR_NEED = "Clear Needs you";
/** The menu row's id. */
export const CLEAR_ROW = "clear-need";
const METHOD = "session.clearNeed";
/** The contract's caps: items in one call, sends on one item. */
const CALL_MAX = 500;
const SENDS_MAX = 200;

type Family = { row: { clear?: readonly NeedTarget[] }; children: readonly Family[] };
type Call = { sessionId: string; own?: SessionStatus; sends?: string[] };
type May = (environmentId: string, method: typeof METHOD) => boolean;

/** What a press on `item` puts away, one record a thread: its own row's needs, and with `deep` those under it. */
export function clearTargets(item: Family, deep: boolean): NeedTarget[] {
  const byThread = new Map<string, NeedTarget>();
  const walk = (at: Family) => {
    for (const target of at.row.clear ?? []) {
      const key = threadKey(target.ref);
      const had = byThread.get(key);
      const own = had?.own ?? target.own;
      const sends = [...new Set([...(had?.sends ?? []), ...(target.sends ?? [])])];
      byThread.set(key, { ref: target.ref, ...(own !== undefined ? { own } : {}), ...(sends.length > 0 ? { sends } : {}) });
    }
    if (deep) at.children.forEach(walk);
  };
  walk(item);
  return [...byThread.values()];
}

/** The computer that holds a thread's record: the session's own, never the row's host name. */
const environmentOf = (sessionId: string): string | undefined =>
  sessionStore.environmentOf(sessionId) ?? sessionStore.metaOf(sessionId)?.environmentId;

/** The calls a press makes, by computer. A thread this window knows no computer for is left out. */
export function placeTargets(targets: readonly NeedTarget[], where: (sessionId: string) => string | undefined = environmentOf): Map<string, Call[]> {
  const placed = new Map<string, Call[]>();
  for (const { ref, own, sends } of targets) {
    const environmentId = where(ref.sessionId);
    if (!environmentId) continue;
    const call: Call = { sessionId: ref.sessionId, ...(own !== undefined ? { own } : {}), ...(sends?.length ? { sends: sends.slice(-SENDS_MAX) } : {}) };
    placed.set(environmentId, [...(placed.get(environmentId) ?? []), call]);
  }
  return placed;
}

/** The targets he may clear from this window: on a computer it links to, with a key that may approve. Null when none. */
export function clearable(targets: readonly NeedTarget[], may: May = linkMay): NeedTarget[] | null {
  const mine = targets.filter(({ ref }) => {
    const environmentId = environmentOf(ref.sessionId);
    return !!environmentId && registry.holds(environmentId) && may(environmentId, METHOD);
  });
  return mine.length > 0 ? mine : null;
}

/** `clearable` for a list on screen: asked again when a link's hello lands or changes. */
export function useClearable(): (targets: readonly NeedTarget[]) => NeedTarget[] | null {
  const may = useLinksMay();
  return (targets) => clearable(targets, may);
}

/** One row's own gate, where no list reads it for all its rows (Overview's kept rows and tiles): the family's needs. */
export function useClear(item: Family, on: boolean): NeedTarget[] | null {
  const may = useLinksMay();
  return on ? clearable(clearTargets(item, true), may) : null;
}

/** Why Clear is held: the computer's own words while none of the targets' computers can take the call. */
export const clearHeld = (targets: readonly NeedTarget[]): string | null => hostsHeld([...placeTargets(targets).keys()]);

const subscribeHosts = (fn: () => void): (() => void) => {
  const offRegistry = registry.subscribe(fn);
  const offFacts = hostFactsStore.subscribe(fn);
  return () => {
    offRegistry();
    offFacts();
  };
};

async function send(targets: readonly NeedTarget[], undo: boolean): Promise<void> {
  const calls: Promise<unknown>[] = [];
  for (const [environmentId, items] of placeTargets(targets)) {
    const link = registry.link(environmentId);
    for (let at = 0; at < items.length; at += CALL_MAX) {
      const params = { items: items.slice(at, at + CALL_MAX), ...(undo ? { undo: true } : {}) };
      calls.push(link ? link.request(METHOD, params, { retry: false }) : Promise.reject(new Error("offline")));
    }
  }
  const results = await Promise.allSettled(calls);
  if (results.length === 0 || results.some((result) => result.status === "rejected")) throw new Error("refused");
}

/** One press: the needs put away on their computers, then a toast whose Undo brings the same ones back. */
export function clearNeeds(targets: readonly NeedTarget[]): void {
  void loadToast().then((toast) =>
    send(targets, false).then(
      () =>
        toast("Needs you cleared", {
          action: {
            label: "Undo",
            onClick: () => void send(targets, true).catch(() => toast.error("Could not bring Needs you back")),
          },
        }),
      () => toast.error("Could not clear Needs you"),
    ),
  );
}

/** The row for a thread's menu. Held, it is disabled with the computer's words as its reason. */
export function clearRow(targets: readonly NeedTarget[]): MenuRow {
  const held = clearHeld(targets);
  return { kind: "item", id: CLEAR_ROW, label: CLEAR_NEED, icon: X, ...(held ? { disabled: true, reason: held } : {}) };
}

/**
 * The control on a row, a tile or the line above the composer: the board's
 * Dismiss glyph, a small ghost button whose label names the thread. The
 * caller places it as a sibling of the row's own button and gives it targets
 * `clearable` has passed. A press never reaches the row beneath. With `words`
 * it says what it does in place of the glyph, where a bare cross would read
 * as Close (the peek's head).
 */
export function ClearNeed({ targets, title, words }: { targets: readonly NeedTarget[]; title: string; words?: boolean }) {
  const hosts = [...placeTargets(targets).keys()].join("\n");
  const held = useSyncExternalStore(subscribeHosts, () => hostsHeld(hosts ? hosts.split("\n") : []));
  const button = (
    <Button
      variant="ghost"
      size={words ? "sm" : "icon-xs"}
      aria-label={`${CLEAR_NEED} for ${title}`}
      disabled={!!held}
      {...(held ? {} : { "data-clear-need": "" })}
      onClick={(event) => {
        event.stopPropagation();
        clearNeeds(targets);
      }}
    >
      {words ? CLEAR_NEED : <X />}
    </Button>
  );
  if (held) return <HeldTip held={held}>{button}</HeldTip>;
  return words ? button : <Tip label={CLEAR_NEED}>{button}</Tip>;
}

/** The line above a composer names its needs by thread and send: the same records a row's press writes. */
export function lineTargets(needs: readonly LineNeed[]): NeedTarget[] {
  const clear: NeedTarget[] = [];
  for (const { sessionId, send } of needs) {
    const meta = sessionStore.metaOf(sessionId);
    if (!meta) continue;
    const ref = { host: sessionStore.hostIdOf(meta.environmentId), sessionId };
    clear.push(send === undefined ? { ref, own: meta.status } : { ref, sends: [send] });
  }
  return clearTargets({ row: { clear }, children: [] }, false);
}

function LineClear({ needs, title }: { needs: readonly LineNeed[]; title: string }) {
  const targets = useClearable()(lineTargets(needs));
  return targets ? <ClearNeed targets={targets} title={title} /> : null;
}

/**
 * One Docket's part of the line above the composer (lib/threads/needLinePort.ts): a need he
 * cleared is left out of its words, and Clear stands after them. The root binds it at load,
 * so the old app's line never reads the record.
 */
export function bindNeedLine(): () => void {
  needLinePort.adds = {
    askQuiet: (asker) => needCleared.own(asker),
    sendQuiet: (writerId, sendId) => needCleared.send(sessionStore.metaOf(writerId)?.clearedNeed, sendId),
    Clear: LineClear,
  };
  return () => void (needLinePort.adds = null);
}
