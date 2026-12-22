import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { registry } from "../../../../lib/connection";
import { useLinkMay } from "../../../../lib/linkMayCore";
import { failureReason } from "../../../../lib/threadActionFailure";
import type { Press } from "./planModel";
import { PLAN_MOVED, RUN_PLAN_GET, RUN_PLAN_HOLD, RUN_PLAN_RELEASE, RUN_PLAN_START, type PlanAnswer, type PlanPush } from "./planWire";

/**
 * One master's run plan from its host (plans/r7-run-plan.md "Your side"): `runPlan.get` on mount and on each new
 * session of the link, again on each `run-plan` push that names a seq or rev other than the one held, and a press that
 * names the rev he saw. A master this window has read before paints from that answer at once (a return from a child
 * thread), and the read on mount then replaces it quietly: no bones, and a read that fails leaves the card as it was. A press the host refuses because the plan moved reads the plan again and says so; any
 * other refusal is said in the card, in the host's words. Nothing here decides what starts: the host does.
 */

export type PlanRead = "loading" | "ready" | "failed";

export type Refusal = { words: string; moved: boolean };

export type PlanStore = {
  answer: PlanAnswer | null;
  read: PlanRead;
  /** Read again after a failed read: the failed line stays, `retrying`, until the answer replaces it. */
  retry: () => void;
  retrying: boolean;
  /** The press in flight, by its label; null at rest. */
  pressing: string | null;
  /** Why the last press did not go, in words, and whether it was only that the plan moved (a look again, not a fault);
   *  cleared by the next press, and kept over the read a moved plan makes so he sees why the card changed. */
  refused: Refusal | null;
  press: (press: Press) => void;
  /** This window's link may press Start (a paired key with Approve; a desktop's own window always). */
  may: boolean;
};

/**
 * The plan this window shows for each master, as last read: the rev he saw and whether something waits for his Start.
 * One Docket's "just go" sends this rev with the go, so the go starts the plan on his screen and nothing the master
 * changed after it (oneDocket/features/justGo.tsx).
 */
const shown = new Map<string, { rev: number; waits: boolean }>();
export const shownPlan = (masterId: string): { rev: number; waits: boolean } | null => shown.get(masterId) ?? null;

/** Ask the card of a master to read its plan again (a go the host refused as moved). */
const rereads = new Map<string, Set<() => void>>();
export function rereadPlan(masterId: string): void {
  for (const read of rereads.get(masterId) ?? []) read();
}

/** The words a moved plan leaves in the card: the plan he sees now is not the one he pressed on. */
export const MOVED_WORDS = "The plan changed while you looked. Check it and press again.";

/** The `run-plan` push for this master. */
const planPush = (push: { push: string }, masterId: string): PlanPush | null => (push.push === "run-plan" && (push as PlanPush).masterId === masterId ? (push as PlanPush) : null);

/** The longest an unanswered `runPlan.get` may stand: then the read has failed, and bones it held give way to that. */
export const RUN_PLAN_GET_TIMEOUT_MS = 10_000;

const PLAN_CACHE_MAX = 64;

/**
 * What this window knows of the plans on one link, kept past the card's unmount: the answer last read for each master
 * (oldest first), and the masters a `run-plan` push named, until a read finds no plan there. Each holds
 * `PLAN_CACHE_MAX` masters at most: one dropped is read as new, with no bones unless the host says a plan is there.
 */
type LinkPlans = { cache: Map<string, PlanAnswer>; pushed: Set<string> };
type PlanLink = { onPush: (listener: (push: { push: string }) => void) => () => void };

let linkPlans = new WeakMap<object, LinkPlans>();
const watchers = new Set<() => void>();
const changed = (): void => {
  for (const watcher of watchers) watcher();
};
/** Told when what this window knows of any master's plan moves: a read kept, or a first push for a master. */
const subscribePlans = (watcher: () => void): (() => void) => {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
};

function plansOf(link: PlanLink): LinkPlans {
  const had = linkPlans.get(link);
  if (had) return had;
  const plans: LinkPlans = { cache: new Map(), pushed: new Set() };
  linkPlans.set(link, plans);
  // Heard for as long as the link lives, so a plan proposed while he reads a child thread is known on his return.
  link.onPush((push) => {
    if (push.push !== "run-plan") return;
    const { masterId } = push as PlanPush;
    if (plans.pushed.has(masterId)) return;
    plans.pushed.add(masterId);
    if (plans.pushed.size > PLAN_CACHE_MAX) plans.pushed.delete(plans.pushed.values().next().value!);
    changed();
  });
  return plans;
}

function keep(plans: LinkPlans, masterId: string, answer: PlanAnswer): void {
  plans.cache.delete(masterId);
  plans.cache.set(masterId, answer);
  if (!answer.plan) plans.pushed.delete(masterId);
  if (plans.cache.size > PLAN_CACHE_MAX) plans.cache.delete(plans.cache.keys().next().value!);
  changed();
}

const knownOf = (environmentId: string): LinkPlans | null => {
  const link = environmentId ? registry.link(environmentId) : null;
  return (link && linkPlans.get(link)) ?? null;
};

/** The answer this window last read for a master, or null. */
const keptPlan = (masterId: string, environmentId: string): PlanAnswer | null => knownOf(environmentId)?.cache.get(masterId) ?? null;

/** Whether this window knows the master holds a run plan: it read one, or the host pushed one and no read since found none. */
export function hasKnownPlan(masterId: string, environmentId: string): boolean {
  const plans = knownOf(environmentId);
  return !!plans && (plans.pushed.has(masterId) || !!plans.cache.get(masterId)?.plan);
}

/** `hasKnownPlan`, redrawn when it moves (read in the snapshot, so the build's compiler holds no old answer). */
export function useKnownPlan(masterId: string, environmentId: string): boolean {
  return useSyncExternalStore(subscribePlans, () => hasKnownPlan(masterId, environmentId));
}

/** Test seam: forget every kept answer and push. */
export function resetPlanCache(): void {
  linkPlans = new WeakMap<object, LinkPlans>();
  changed();
}

/**
 * Whether this window may press, by the link's key (`runPlan.start`'s row: approve). The host checks his press itself
 * (`hisPress`); this only keeps a press off a key that would be refused.
 */
export function useMayPress(environmentId: string): boolean {
  return useLinkMay(environmentId, "runPlan.start");
}

export function usePlan(masterId: string, environmentId: string): PlanStore {
  const key = `${environmentId}\0${masterId}`;
  // What a mount, or a move to another master, paints before its effect runs: the answer kept from the last look.
  const kept = useSyncExternalStore(subscribePlans, () => keptPlan(masterId, environmentId));
  const [slot, setSlot] = useState<{ key: string; answer: PlanAnswer | null; read: PlanRead }>(() => ({ key, answer: kept, read: !masterId || kept ? "ready" : "loading" }));
  const [pressing, setPressing] = useState<string | null>(null);
  const [refused, setRefused] = useState<Refusal | null>(null);
  // The rev a press names (what he saw) and the seq a push is read against (every write, the host's own too).
  const rev = useRef<number | null>(null);
  const seq = useRef<number | null>(null);
  const [retrying, setRetrying] = useState(false);
  // The master the card is on now: an answer that lands for one he has left is kept for his return and drawn nowhere.
  const on = useRef(key);
  const ask = useRef<() => Promise<void>>(() => Promise.resolve());
  const may = useMayPress(environmentId);

  const take = useCallback((next: PlanAnswer, plans: LinkPlans | null) => {
    const normalized: PlanAnswer = { plan: next.plan ?? null, view: next.view ?? null, begins: next.begins, warnings: next.warnings, finish: next.finish };
    if (normalized.plan) shown.set(masterId, { rev: normalized.plan.rev, waits: (normalized.view?.toApprove ?? 0) > 0 });
    else shown.delete(masterId);
    if (plans) keep(plans, masterId, normalized);
    if (on.current !== key) return;
    rev.current = normalized.plan?.rev ?? null;
    seq.current = normalized.plan?.seq ?? null;
    setSlot({ key, answer: normalized, read: "ready" });
  }, [key, masterId]);

  useEffect(() => {
    let alive = true;
    on.current = key;
    setRefused(null);
    setRetrying(false);
    if (!masterId || !environmentId) {
      rev.current = null;
      seq.current = null;
      setSlot({ key, answer: null, read: "ready" });
      ask.current = () => Promise.resolve();
      return;
    }
    const link = registry.link(environmentId);
    if (!link) {
      rev.current = null;
      seq.current = null;
      setSlot({ key, answer: null, read: "failed" });
      ask.current = () => Promise.resolve();
      return;
    }
    const plans = plansOf(link);
    const held = plans.cache.get(masterId) ?? null;
    rev.current = held?.plan?.rev ?? null;
    seq.current = held?.plan?.seq ?? null;
    const first: PlanRead = held ? "ready" : "loading";
    setSlot((was) => (was.key === key && was.answer === held && was.read === first ? was : { key, answer: held, read: first }));
    let inflight: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cancelInflight = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (inflight) {
        inflight.abort();
        inflight = null;
      }
    };
    const markFailed = () =>
      setSlot((was) => (was.key === key && was.read === "ready" ? was : { key, answer: null, read: "failed" }));
    // A push that lands while a read is out does not start the read again (its deadline would start again too, and
    // bones could stand for as long as pushes come): one more read goes once this one ends.
    let again = false;
    const get = (): Promise<void> => {
      cancelInflight();
      again = false;
      const controller = new AbortController();
      inflight = controller;
      // Ends this read once, unless a later one took its place: its answer or its failure, then the read a push asked for.
      const end = (settle: () => void) => {
        if (inflight !== controller) return;
        cancelInflight();
        if (!alive) return;
        settle();
        if (again) void get();
      };
      timer = setTimeout(() => end(markFailed), RUN_PLAN_GET_TIMEOUT_MS);
      return link.request<PlanAnswer>(RUN_PLAN_GET, { masterId }, { retry: false, signal: controller.signal, timeoutMs: RUN_PLAN_GET_TIMEOUT_MS }).then(
        (next) => end(() => take(next ?? { plan: null }, plans)),
        () => end(markFailed),
      );
    };
    ask.current = get;
    // Always asked, a kept answer or not: what he comes back to may have moved while the card was away.
    void get();
    const readers = rereads.get(masterId) ?? new Set<() => void>();
    const reread = () => void get();
    readers.add(reread);
    rereads.set(masterId, readers);
    const offOpen = link.onOpen(() => void get());
    const offPush = link.onPush((push) => {
      const moved = alive ? planPush(push, masterId) : null;
      // A start or a round let go moves the seq alone: the card reads again to show it.
      if (!moved || (moved.seq === seq.current && moved.rev === rev.current)) return;
      if (inflight) again = true;
      else void get();
    });
    return () => {
      alive = false;
      cancelInflight();
      readers.delete(reread);
      offOpen();
      offPush();
    };
  }, [key, masterId, environmentId, take]);

  const retry = useCallback(() => {
    setRetrying(true);
    void ask.current().then(() => {
      if (on.current === key) setRetrying(false);
    });
  }, [key]);

  const press = useCallback(
    ({ label, call }: Press) => {
      const link = registry.link(environmentId);
      const at = rev.current;
      if (!link || at === null || pressing) return;
      const plans = linkPlans.get(link) ?? null;
      setPressing(label);
      setRefused(null);
      const sent =
        call.do === "start"
          ? link.request<PlanAnswer>(RUN_PLAN_START, { masterId, rev: at, scope: call.scope })
          : call.do === "hold"
            ? link.request<PlanAnswer>(RUN_PLAN_HOLD, { masterId, rev: at, round: call.round, on: call.on })
            : link.request<PlanAnswer>(RUN_PLAN_RELEASE, { masterId, rev: at, round: call.round });
      sent.then(
        (next) => {
          setPressing(null);
          if (next) take(next, plans);
        },
        (error: unknown) => {
          setPressing(null);
          if (on.current !== key) return;
          const words = error instanceof Error ? error.message : String(error ?? "");
          if (words.trim().startsWith(PLAN_MOVED)) {
            setRefused({ words: MOVED_WORDS, moved: true });
            void ask.current();
            return;
          }
          setRefused({ words: failureReason(error) || "Start did not go through", moved: false });
        },
      );
    },
    [environmentId, key, masterId, pressing, take],
  );

  const answer = slot.key === key ? slot.answer : kept;
  const read: PlanRead = slot.key === key ? slot.read : !masterId || kept ? "ready" : "loading";
  return { answer, read, retry, retrying, pressing, refused, press, may };
}
