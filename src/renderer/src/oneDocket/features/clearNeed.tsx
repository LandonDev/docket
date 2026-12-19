import type { SessionStatus } from "@shared/events";
import { needCleared } from "@shared/needEnds";
import { useSyncExternalStore } from "react";
import { hostsHeld } from "../../chrome/hostOffline";
import { X } from "../../chrome/icons";
import type { MenuRow } from "../../chrome/menuRows";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { loadToast } from "../../components/ui/toaster";
import { registry } from "../../lib/connection";
import { cn } from "../../lib/cn";
import { hostFactsStore } from "../../lib/hostFacts";
import { nameInLine } from "../../lib/hostWords";
import { linkMay, useLinksMay } from "../../lib/linkMayCore";
import { needLinePort, type LineNeed } from "../../lib/threads/needLinePort";
import { sessionStore } from "../../lib/tcserver/store";
import { lineNeedOf, threadKey, type NeedTarget } from "./activity/activity";
import { NeedTop } from "./needTop";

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

/** Said where this window links to none of the needs' computers. */
export const CLEAR_NO_REACH = "This window does not reach that thread's computer";
/** Said where this window's key may not clear on `host`: who can, by the act (lib/linkMayCore.ts). */
export const clearElsewhere = (host: string): string => `Clear it from a computer that manages ${nameInLine(host)}`;

/**
 * Why a press would clear none of `targets`, or null when it would clear some: no computer of theirs this
 * window links to, a key that may not approve there, or every such computer unable to take the call.
 * Clear is drawn wherever a need is and is off with these words: never hidden (docs/agents/one-docket.md).
 */
export function clearBlock(targets: readonly NeedTarget[], may: May = linkMay): string | null {
  const mine = clearable(targets, may);
  if (mine) return hostsHeld([...placeTargets(mine).keys()]);
  const linked = [...placeTargets(targets).keys()].find((environmentId) => registry.holds(environmentId));
  return linked ? clearElsewhere(registry.environment(linked)?.name ?? linked) : CLEAR_NO_REACH;
}

/** The needs a row's mark stands for: its family's (Overview's rows and tiles, a peek), null when the row reads none. */
export function useClear(item: Family, on: boolean): NeedTarget[] | null {
  const targets = on ? clearTargets(item, true) : [];
  return targets.length > 0 ? targets : null;
}

/** What `clearBlock` reads: the links, each computer's state, and which computer holds a thread. */
const subscribeHosts = (fn: () => void): (() => void) => {
  const offRegistry = registry.subscribe(fn);
  const offFacts = hostFactsStore.subscribe(fn);
  const offMetas = sessionStore.onMetaChange(fn);
  return () => {
    offRegistry();
    offFacts();
    offMetas();
  };
};

/** What a press puts away, for the control's tooltip and name: Needs you, counted where the mark stands for more than one thread. */
export function clearWords(mine: number, all: number): string {
  if (all < 2) return CLEAR_NEED;
  return mine < all ? `${CLEAR_NEED} on ${mine} of ${all} threads` : `${CLEAR_NEED} on ${all} threads`;
}

/** The toast after a press. Where this window could clear only part, it says how many stay and on which computer. */
export function clearedWords(targets: readonly NeedTarget[], mine: readonly NeedTarget[]): string {
  const stay = targets.filter((target) => !mine.includes(target));
  if (stay.length === 0) return "Needs you cleared";
  const hosts = [...new Set(stay.map(({ ref }) => environmentOf(ref.sessionId)))];
  const name = hosts.length === 1 && hosts[0] ? registry.environment(hosts[0])?.name : undefined;
  const where = name ? nameInLine(name) : hosts.length > 1 ? "other computers" : "another computer";
  return `Needs you cleared, but ${stay.length} on ${where} ${stay.length === 1 ? "stays" : "stay"}`;
}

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

/** One press: the needs he may clear put away on their computers, then a toast that says what stayed and whose Undo brings the same ones back. */
export function clearNeeds(targets: readonly NeedTarget[]): void {
  const mine = clearable(targets) ?? [];
  void loadToast().then((toast) =>
    send(mine, false).then(
      () =>
        toast(clearedWords(targets, mine), {
          action: {
            label: "Undo",
            onClick: () => void send(mine, true).catch(() => toast.error("Could not bring Needs you back")),
          },
        }),
      () => toast.error("Could not clear Needs you"),
    ),
  );
}

/** The row for a thread's menu. Where a press would clear nothing it is disabled, `clearBlock`'s words its reason. */
export function clearRow(targets: readonly NeedTarget[]): MenuRow {
  const block = clearBlock(targets);
  return { kind: "item", id: CLEAR_ROW, label: CLEAR_NEED, icon: X, ...(block ? { disabled: true, reason: block } : {}) };
}

/**
 * The control on a row, a tile or the line above the composer, drawn wherever a need is: the board's Dismiss
 * glyph, a 24 px ghost button whose label names the thread. The caller places it as a sibling of the row's own
 * button and gives it every target the mark stands for: the control asks what this window may clear
 * (`clearable`). The cross's tooltip and name say what a press clears (`clearWords`), so it reads as neither
 * Close nor Archive. Where a press would clear nothing it is off with the reason (`clearBlock`) as its tooltip
 * and description; it still takes keyboard focus, so the reason can be read without a pointer. A press never
 * reaches the row beneath. With `words` it says what it does in place of the glyph, where a bare cross would
 * read as Close (the peek's head); with `line` it says Clear, after a line that has said Needs you.
 */
export function ClearNeed({ targets, title, words, line }: { targets: readonly NeedTarget[]; title: string; words?: boolean; line?: boolean }) {
  const may = useLinksMay();
  const block = useSyncExternalStore(subscribeHosts, () => clearBlock(targets, may));
  const mine = useSyncExternalStore(subscribeHosts, () => clearable(targets, may)?.length ?? 0);
  const what = clearWords(block ? targets.length : mine, targets.length);
  const button = (
    <Button
      variant="ghost"
      size={line ? "xs" : words ? "sm" : "icon-xs"}
      className={cn(line && "text-muted-foreground", "aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:active:bg-transparent")}
      aria-label={`${what} for ${title}`}
      aria-disabled={block ? true : undefined}
      aria-description={block ?? undefined}
      {...(block ? {} : { "data-clear-need": "" })}
      onClick={(event) => {
        event.stopPropagation();
        if (!block) clearNeeds(targets);
      }}
    >
      {line ? "Clear" : words ? CLEAR_NEED : <X />}
    </Button>
  );
  const tip = block ?? (words || line ? null : what);
  return tip ? <Tip label={tip}>{button}</Tip> : button;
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
  return <ClearNeed line targets={lineTargets(needs)} title={title} />;
}

/**
 * One Docket's part of the line above the composer (lib/threads/needLinePort.ts): a need he
 * cleared is left out of its words, Clear stands at the line's right, and the open thread's need is said at the
 * top of its pane in the line's place. The root binds it at load,
 * so the old app's line never reads the record.
 */
export function bindNeedLine(): () => void {
  needLinePort.adds = {
    ownNeed: lineNeedOf,
    askQuiet: (asker) => needCleared.own(asker),
    sendQuiet: (writerId, sendId) => needCleared.send(sessionStore.metaOf(writerId)?.clearedNeed, sendId),
    Clear: LineClear,
    Top: NeedTop,
  };
  return () => void (needLinePort.adds = null);
}
