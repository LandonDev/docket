import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { registry } from "../../../../lib/connection";
import { RUN_PLAN_GET, type PlanAnswer, type PlanLivePush, type PlanPush } from "./planWire";

/**
 * One master's run plan from its host: `runPlan.get` on mount and on each new session of the link, and again on each
 * push that says it moved: `run-plan` for a change of the plan itself, `run-plan-live` for a thread of the batch that
 * started, ended, failed, landed, joined or left. A master this window has read before paints from that answer at once
 * (a return from a child thread), and the read on mount then replaces it quietly: no bones, and a read that fails
 * leaves the card as it was. Nothing here presses: he steers the plan by telling its master.
 */

export type PlanRead = "loading" | "ready" | "failed";

export type PlanStore = {
  answer: PlanAnswer | null;
  read: PlanRead;
  /** Read again after a failed read: the failed line stays, `retrying`, until the answer replaces it. */
  retry: () => void;
  retrying: boolean;
};

/** Whether a push says this master's plan is no longer the one `held`: another write of it, or another digest of what it shows. */
export function movedBy(push: { push: string }, masterId: string, held: Pick<PlanAnswer, "plan" | "shown"> | null): boolean {
  if (push.push === "run-plan") {
    const plan = push as PlanPush;
    return plan.masterId === masterId && (plan.seq !== held?.plan?.seq || plan.rev !== held?.plan?.rev);
  }
  if (push.push !== "run-plan-live") return false;
  const live = push as PlanLivePush;
  return live.masterId === masterId && live.shown !== held?.shown;
}

/** The longest an unanswered `runPlan.get` may stand: then the read has failed, and bones it held give way to that. */
export const RUN_PLAN_GET_TIMEOUT_MS = 10_000;

const PLAN_CACHE_MAX = 64;

/** Whether an answer has anything to draw: a plan, or a thread in the batch. */
const drawsPlan = (answer: PlanAnswer | undefined): boolean => !!answer && (!!answer.plan || !!answer.joined?.length);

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
  if (!drawsPlan(answer)) plans.pushed.delete(masterId);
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
  return !!plans && (plans.pushed.has(masterId) || drawsPlan(plans.cache.get(masterId)));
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

export function usePlan(masterId: string, environmentId: string): PlanStore {
  const key = `${environmentId}\0${masterId}`;
  // What a mount, or a move to another master, paints before its effect runs: the answer kept from the last look.
  const kept = useSyncExternalStore(subscribePlans, () => keptPlan(masterId, environmentId));
  const [slot, setSlot] = useState<{ key: string; answer: PlanAnswer | null; read: PlanRead }>(() => ({ key, answer: kept, read: !masterId || kept ? "ready" : "loading" }));
  // What a push is read against: the answer drawn now.
  const drawn = useRef<PlanAnswer | null>(null);
  const [retrying, setRetrying] = useState(false);
  // The master the card is on now: an answer that lands for one he has left is kept for his return and drawn nowhere.
  const on = useRef(key);
  const ask = useRef<() => Promise<void>>(() => Promise.resolve());

  const take = useCallback((next: PlanAnswer, plans: LinkPlans | null) => {
    const normalized: PlanAnswer = { plan: next.plan ?? null, view: next.view ?? null, begins: next.begins, joined: next.joined, shown: next.shown };
    if (plans) keep(plans, masterId, normalized);
    if (on.current !== key) return;
    drawn.current = normalized;
    setSlot({ key, answer: normalized, read: "ready" });
  }, [key, masterId]);

  useEffect(() => {
    let alive = true;
    on.current = key;
    setRetrying(false);
    if (!masterId || !environmentId) {
      drawn.current = null;
      setSlot({ key, answer: null, read: "ready" });
      ask.current = () => Promise.resolve();
      return;
    }
    const link = registry.link(environmentId);
    if (!link) {
      drawn.current = null;
      setSlot({ key, answer: null, read: "failed" });
      ask.current = () => Promise.resolve();
      return;
    }
    const plans = plansOf(link);
    const held = plans.cache.get(masterId) ?? null;
    drawn.current = held;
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
    const offOpen = link.onOpen(() => void get());
    const offPush = link.onPush((push) => {
      if (!alive || !movedBy(push, masterId, drawn.current)) return;
      if (inflight) again = true;
      else void get();
    });
    return () => {
      alive = false;
      cancelInflight();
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

  const answer = slot.key === key ? slot.answer : kept;
  const read: PlanRead = slot.key === key ? slot.read : !masterId || kept ? "ready" : "loading";
  return { answer, read, retry, retrying };
}
