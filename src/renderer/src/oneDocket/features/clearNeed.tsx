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
import { failureReason } from "../../lib/threadActionFailure";
import { needLinePort, type LineNeed } from "../../lib/threads/needLinePort";
import { sessionStore } from "../../lib/tcserver/store";
import { lineNeedOf, threadKey, type NeedTarget } from "./activity/activity";
import { NeedTop } from "./needTop";
import { raised, raisedKey } from "./raised";

/**
 * Clearing a Needs you by hand (docs/agents/one-docket.md "Clearing a Needs you").
 * A press puts the need away and performs nothing: a held send stays in the
 * Outbox, a question stays answerable in its thread. The record is the host's
 * (`session.clearNeed`, the rule in src/shared/needEnds.ts), so it holds on
 * every computer of his; a new need on the same thread shows again. An item a
 * master raised (`needs_you`) is its batch's: `batch.clearNeed` drops it on the
 * master's computer, by the master's id and the item's, and the item leaves
 * this window at the press (raised.ts), back with the host's words if refused.
 *
 * Clear stands where the amber mark stands and puts away what that mark
 * stands for: a row's own need, or its whole family where the row speaks for
 * the threads under it (a folded batch, an Overview row).
 */

export const CLEAR_NEED = "Clear Needs you";
/** The menu row's id. */
export const CLEAR_ROW = "clear-need";
const METHOD = "session.clearNeed";
const ITEM_METHOD = "batch.clearNeed";
/** The contract's caps: items in one call, sends on one item. */
const CALL_MAX = 500;
const SENDS_MAX = 200;

type Family = { row: { clear?: readonly NeedTarget[] }; children: readonly Family[] };
type Call = { sessionId: string; own?: SessionStatus; sends?: string[] };
type May = (environmentId: string, method: typeof METHOD | typeof ITEM_METHOD) => boolean;

/** The thread's own record is part of the target: its status, its held sends. */
const ofThread = ({ own, sends }: NeedTarget): boolean => own !== undefined || !!sends?.length;
/** How many needs a target holds: the thread's own record is one, each raised item one. */
const sizeOf = (target: NeedTarget): number => (ofThread(target) ? 1 : 0) + (target.items?.length ?? 0);
/** A target's own record alone, without the items its thread raised. */
const threadPart = ({ items: _items, ...own }: NeedTarget): NeedTarget => own;
const total = (targets: readonly NeedTarget[]): number => targets.reduce((sum, target) => sum + sizeOf(target), 0);

/** What a press on `item` puts away, one record a thread: its own row's needs, and with `deep` those under it. */
export function clearTargets(item: Family, deep: boolean): NeedTarget[] {
  const byThread = new Map<string, NeedTarget>();
  const walk = (at: Family) => {
    for (const target of at.row.clear ?? []) {
      const key = threadKey(target.ref);
      const had = byThread.get(key);
      const own = had?.own ?? target.own;
      const sends = [...new Set([...(had?.sends ?? []), ...(target.sends ?? [])])];
      const items = [...new Map([...(had?.items ?? []), ...(target.items ?? [])].map((item) => [item.id, item])).values()];
      const kept = had?.kept ?? target.kept;
      byThread.set(key, { ref: target.ref, ...(kept ? { kept } : {}), ...(own !== undefined ? { own } : {}), ...(sends.length > 0 ? { sends } : {}), ...(items.length > 0 ? { items } : {}) });
    }
    if (deep) at.children.forEach(walk);
  };
  walk(item);
  return [...byThread.values()].filter((target) => sizeOf(target) > 0 || target.kept);
}

/** The computer that holds a thread's record: the session's own, never the row's host name. */
const environmentOf = (sessionId: string): string | undefined =>
  sessionStore.environmentOf(sessionId) ?? sessionStore.metaOf(sessionId)?.environmentId;

/** The threads' records a press writes, by computer. A thread this window knows no computer for is left out. */
export function placeTargets(targets: readonly NeedTarget[], where: (sessionId: string) => string | undefined = environmentOf): Map<string, Call[]> {
  const placed = new Map<string, Call[]>();
  for (const target of targets) {
    const { ref, own, sends } = target;
    const environmentId = where(ref.sessionId);
    if (!environmentId || !ofThread(target)) continue;
    const call: Call = { sessionId: ref.sessionId, ...(own !== undefined ? { own } : {}), ...(sends?.length ? { sends: sends.slice(-SENDS_MAX) } : {}) };
    placed.set(environmentId, [...(placed.get(environmentId) ?? []), call]);
  }
  return placed;
}

/** What he may clear of the targets from this window: on a computer it links to, with a key that may approve (a
 *  thread's own record) or operate (a raised item). Null when nothing. */
export function clearable(targets: readonly NeedTarget[], may: May = linkMay): NeedTarget[] | null {
  const mine = targets.flatMap((target): NeedTarget[] => {
    const environmentId = environmentOf(target.ref.sessionId);
    if (!environmentId || !registry.holds(environmentId)) return [];
    const thread = ofThread(target) && may(environmentId, METHOD);
    const items = !!target.items?.length && may(environmentId, ITEM_METHOD);
    if (!thread && !items) return [];
    if (thread === ofThread(target) && items === !!target.items?.length) return [target];
    return [thread ? threadPart(target) : { ref: target.ref, items: target.items }];
  });
  return total(mine) > 0 ? mine : null;
}

/** The computers that hold the targets, each once: those this window knows. */
const computersOf = (targets: readonly NeedTarget[]): string[] => [...new Set(targets.flatMap(({ ref }) => environmentOf(ref.sessionId) ?? []))];

/** Said where a mark stands for nothing this window knows of. */
export const CLEAR_NOTHING = "Nothing here to clear";
/** Said where the mark stands for a need Clear does not put away: where to look. */
export const CLEAR_FAILED = "Open it to see what failed";
export const CLEAR_SIGN_IN = "Answer its sign-in card";
export const CLEAR_SERVER = "Allow or deny what it asks to do";
/** Where to look for the first need Clear does not put away, or null when it clears all of them. */
function keptWords(targets: readonly NeedTarget[]): string | null {
  const kept = targets.find((target) => target.kept)?.kept;
  return kept ? { failed: CLEAR_FAILED, signIn: CLEAR_SIGN_IN, server: CLEAR_SERVER, far: CLEAR_NO_REACH }[kept] : null;
}
/** Said where this window links to none of the needs' computers. */
export const CLEAR_NO_REACH = "This window does not reach that thread's computer";
/** Said where this window's key may not clear on `host`: who can, by the act (lib/linkMayCore.ts). */
export const clearElsewhere = (host: string): string => `Clear it from a computer that manages ${nameInLine(host)}`;

/**
 * Why a press would clear none of `targets`, or null when it would clear some: no target at all, no computer of
 * theirs this window links to, a key that may not approve there, or every such computer unable to take the call.
 * Clear is drawn wherever a need is and is off with these words: never hidden (docs/agents/one-docket.md).
 */
export function clearBlock(targets: readonly NeedTarget[], may: May = linkMay): string | null {
  if (total(targets) === 0) return keptWords(targets) ?? CLEAR_NOTHING;
  const mine = clearable(targets, may);
  if (mine) return hostsHeld(computersOf(mine));
  const linked = computersOf(targets).find((environmentId) => registry.holds(environmentId));
  return linked ? clearElsewhere(registry.environment(linked)?.name ?? linked) : CLEAR_NO_REACH;
}

/** The needs a row's mark stands for: its family's (Overview's tiles, a peek). Null on a row with no mark; empty
 *  where the mark stands for nothing Clear puts away, and the control is off with the words. */
export function useClear(item: Family, on: boolean): NeedTarget[] | null {
  return on ? clearTargets(item, true) : null;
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

const counted = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;

/** What a press puts away, for the control's tooltip and name: Needs you, counted where the mark stands for more
 *  than one need, in the plainest word that is true of them all. */
export function clearWords(targets: readonly NeedTarget[], mine: readonly NeedTarget[]): string {
  const all = total(targets);
  if (all < 2) return CLEAR_NEED;
  const some = total(mine);
  const threads = targets.filter(ofThread).length;
  const items = all - threads;
  if (threads && items) return some < all ? `${CLEAR_NEED}, ${some} of ${all}` : `${CLEAR_NEED} on ${counted(threads, "thread")} and ${counted(items, "item")}`;
  const what = items ? "items" : "threads";
  return some < all ? `${CLEAR_NEED} on ${some} of ${all} ${what}` : `${CLEAR_NEED} on ${all} ${what}`;
}

/** The toast after a press. Where this window could clear only part, it says how many stay and on which computer. */
export function clearedWords(targets: readonly NeedTarget[], mine: readonly NeedTarget[]): string {
  const cleared = new Map<string, number>();
  for (const target of mine) cleared.set(threadKey(target.ref), (cleared.get(threadKey(target.ref)) ?? 0) + sizeOf(target));
  const stay = targets.map((target) => ({ ref: target.ref, left: sizeOf(target) - (cleared.get(threadKey(target.ref)) ?? 0) })).filter(({ left }) => left > 0);
  // The row keeps its mark for a need Clear does not put away: the toast says so, over where to look (`keptWords`).
  const kept = targets.filter((target) => target.kept).length;
  if (stay.length === 0) return kept ? `Needs you cleared, but ${kept} ${kept === 1 ? "stays" : "stay"}` : "Needs you cleared";
  const left = stay.reduce((sum, each) => sum + each.left, 0);
  if (kept) return `Needs you cleared, but ${left + kept} stay`;
  const hosts = [...new Set(stay.map(({ ref }) => environmentOf(ref.sessionId)))];
  const name = hosts.length === 1 && hosts[0] ? registry.environment(hosts[0])?.name : undefined;
  const where = name ? nameInLine(name) : hosts.length > 1 ? "other computers" : "another computer";
  return `Needs you cleared, but ${left} on ${where} ${left === 1 ? "stays" : "stay"}`;
}

const ask = (environmentId: string | undefined, method: string, params: unknown): Promise<unknown> => {
  const link = environmentId && registry.link(environmentId);
  return link ? link.request(method, params, { retry: false }) : Promise.reject(new Error("not connected"));
};

/** Said beside an Undo that brings back less than the press cleared. */
const UNDO_THREADS = "Undo does not bring back the master's items";

/** What one press did: the parts of the needs it cleared, and the first refusal, if a computer refused one. */
type Pressed = { cleared: NeedTarget[]; refused?: unknown };

/** Every call answered. `part` is what one call puts away. */
async function settle(calls: readonly { part: readonly NeedTarget[]; answer: Promise<unknown> }[]): Promise<Pressed> {
  const answers = await Promise.allSettled(calls.map((call) => call.answer));
  const refusal = answers.find((answer) => answer.status === "rejected");
  return { cleared: calls.flatMap((call, at) => (answers[at]!.status === "fulfilled" ? call.part : [])), ...(refusal ? { refused: refusal.reason } : {}) };
}

/** The threads' records, cleared or brought back. */
function recordCalls(targets: readonly NeedTarget[], undo: boolean) {
  return [...placeTargets(targets)].flatMap(([environmentId, all]) =>
    Array.from({ length: Math.ceil(all.length / CALL_MAX) }, (_, chunk) => {
      const items = all.slice(chunk * CALL_MAX, (chunk + 1) * CALL_MAX);
      const ids = new Set(items.map((item) => item.sessionId));
      return {
        part: targets.filter((target) => ids.has(target.ref.sessionId) && ofThread(target)).map(threadPart),
        answer: ask(environmentId, METHOD, { items, ...(undo ? { undo: true } : {}) }),
      };
    }),
  );
}

/** The raised items, each on its master's computer: gone from this window now, and back if that computer refuses. */
function itemCalls(targets: readonly NeedTarget[]) {
  const items = targets.flatMap(({ ref, items }) => (items ?? []).map((item) => ({ ref, item, key: raisedKey(ref.sessionId, item) })));
  raised.hide(items.map(({ key }) => key));
  return items.map(({ ref, item, key }) => ({
    part: [{ ref, items: [item] }],
    answer: ask(environmentOf(ref.sessionId), ITEM_METHOD, { masterId: ref.sessionId, id: item.id }).catch((error: unknown) => {
      raised.restore([key]);
      throw error;
    }),
  }));
}

async function bringBack(targets: readonly NeedTarget[]): Promise<void> {
  const { refused } = await settle(recordCalls(targets, true));
  if (refused !== undefined) (await loadToast()).error("Could not bring Needs you back", { description: failureReason(refused) });
}

/**
 * One press: the needs he may clear put away on their computers. The toast says what stayed, out of this window's
 * reach or refused, with the host's words for a refusal, and its Undo brings the threads' own needs back. An item a
 * master raised is dropped by its host: Undo leaves it cleared and the toast says so, and a press of items alone has
 * no Undo. No press is silent: one that would
 * clear nothing says why. Where the row's going is answer enough (the board's own Dismiss), `quiet` leaves out the
 * toast of a press that worked.
 */
export function clearNeeds(targets: readonly NeedTarget[], quiet = false): void {
  const block = clearBlock(targets);
  // Pressed again it is the same words: one toast, never a stack of them.
  if (block) return void loadToast().then((toast) => toast(block, { id: "clear-need-off" }));
  const mine = clearable(targets) ?? [];
  void settle([...recordCalls(mine, false), ...itemCalls(mine)]).then(async ({ cleared, refused }) => {
    if (quiet && refused === undefined) return;
    const toast = await loadToast();
    const undo = cleared.some(ofThread) ? { action: { label: "Undo", onClick: () => void bringBack(cleared) } } : {};
    const mixed = cleared.some(ofThread) && cleared.some((target) => target.items?.length);
    const description = [refused !== undefined && failureReason(refused), keptWords(targets), mixed && UNDO_THREADS].filter(Boolean).join(". ");
    const under = { ...(description ? { description } : {}), ...undo };
    if (refused === undefined) toast(clearedWords(targets, cleared), under);
    else toast.error(total(cleared) === 0 ? "Could not clear Needs you" : clearedWords(targets, cleared), under);
  });
}

/** The row for a thread's menu: it says how many needs it takes, as the cross does. Where a press would clear nothing it is disabled, `clearBlock`'s words its reason. */
export function clearRow(targets: readonly NeedTarget[]): MenuRow {
  const block = clearBlock(targets);
  return { kind: "item", id: CLEAR_ROW, label: block ? CLEAR_NEED : clearWords(targets, clearable(targets) ?? []), icon: X, ...(block ? { disabled: true, reason: block } : {}) };
}

/**
 * The control on a row, a tile or the line above the composer, drawn wherever a need is: the board's Dismiss
 * glyph, a 24 px ghost button whose label names the thread. The caller places it as a sibling of the row's own
 * button and gives it every target the mark stands for: the control asks what this window may clear
 * (`clearable`). The cross's tooltip and name say what a press clears (`clearWords`), so it reads as neither
 * Close nor Archive. Where a press would clear nothing it is off with the reason (`clearBlock`) as its tooltip
 * and description; it still takes keyboard focus, so the reason can be read without a pointer, and a press on it
 * says the reason in a toast, since a press closes the tooltip. A press never
 * reaches the row beneath. With `words` it says what it does in place of the glyph, where a bare cross would
 * read as Close (the peek's head); with `line` it says Clear, after a line that has said Needs you.
 */
export function ClearNeed({ targets, title, words, line }: { targets: readonly NeedTarget[]; title: string; words?: boolean; line?: boolean }) {
  const may = useLinksMay();
  const block = useSyncExternalStore(subscribeHosts, () => clearBlock(targets, may));
  const what = useSyncExternalStore(subscribeHosts, () => clearWords(targets, block ? targets : (clearable(targets, may) ?? [])));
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
        clearNeeds(targets);
      }}
    >
      {line ? "Clear" : words ? CLEAR_NEED : <X />}
    </Button>
  );
  // In words it says Clear Needs you itself: the tip adds what the words leave out, how many needs a press takes.
  const tip = block ?? (line || (words && what === CLEAR_NEED) ? null : what);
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
    raised: {
      subscribe: raised.subscribe,
      gone: raised.gone,
      has: (gone, masterId, item) => gone.has(raisedKey(masterId, item)),
      clear: (masterId, item) => clearNeeds([{ ref: { host: sessionStore.hostIdOf(environmentOf(masterId) ?? ""), sessionId: masterId }, items: [item] }], true),
    },
  };
  return () => void (needLinePort.adds = null);
}
