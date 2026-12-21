import { useCallback, useEffect, useRef, useState } from "react";
import { registry } from "../../../../lib/connection";
import { useLinkMay } from "../../../../lib/linkMay";
import { failureReason } from "../../../../lib/threadActionFailure";
import type { Press } from "./planModel";
import { PLAN_MOVED, RUN_PLAN_GET, RUN_PLAN_HOLD, RUN_PLAN_RELEASE, RUN_PLAN_START, type PlanAnswer, type PlanPush } from "./planWire";

/**
 * One master's run plan from its host (plans/r7-run-plan.md "Your side"): `runPlan.get` on mount and on each new
 * session of the link, again on each `run-plan` push that names a seq or rev other than the one held, and a press that
 * names the rev he saw. A press the host refuses because the plan moved reads the plan again and says so; any
 * other refusal is said in the card, in the host's words. Nothing here decides what starts: the host does.
 */

export type PlanRead = "loading" | "ready" | "failed";

export type Refusal = { words: string; moved: boolean };

export type PlanStore = {
  answer: PlanAnswer | null;
  read: PlanRead;
  /** Read again after a failed read. */
  retry: () => void;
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

/** Maximum time an unanswered `runPlan.get` may hold a loading skeleton before settling to failed. */
export const RUN_PLAN_GET_TIMEOUT_MS = 10_000;

const PLAN_CACHE_MAX = 64;

type PlanCacheEntry = {
  answer: PlanAnswer;
  rev: number | null;
  seq: number | null;
  generation: number;
  dirty: boolean;
};

type LinkPlanState = {
  generation: number;
  cache: Map<string, PlanCacheEntry>;
  pushed: Map<string, { rev: number; seq: number }>;
};

/** Per-link run plan cache, keyed by link identity so child-thread round-trips paint immediately without re-asking or flashing bones. */
let linkStates = new WeakMap<object, LinkPlanState>();

function ensureLinkState(link: { onOpen: (l: () => void) => () => void; onPush: (l: (push: { push: string }) => void) => () => void }): LinkPlanState {
  const existing = linkStates.get(link);
  if (existing) return existing;
  const state: LinkPlanState = { generation: 0, cache: new Map(), pushed: new Map() };
  linkStates.set(link, state);
  // Passive tracking outlives individual MasterPlan mounts so pushes or reconnects while inside a child thread still mark cache entries dirty.
  link.onOpen(() => {
    state.generation += 1;
  });
  link.onPush((push) => {
    if (push.push !== "run-plan") return;
    const p = push as PlanPush;
    state.pushed.set(p.masterId, { rev: p.rev, seq: p.seq });
    const entry = state.cache.get(p.masterId);
    if (entry && (entry.seq !== p.seq || entry.rev !== p.rev)) entry.dirty = true;
  });
  return state;
}

function writeCache(state: LinkPlanState, masterId: string, answer: PlanAnswer): void {
  state.cache.delete(masterId);
  state.cache.set(masterId, {
    answer,
    rev: answer.plan?.rev ?? null,
    seq: answer.plan?.seq ?? null,
    generation: state.generation,
    dirty: false,
  });
  if (state.cache.size > PLAN_CACHE_MAX) {
    const oldest = state.cache.keys().next().value;
    if (oldest !== undefined) state.cache.delete(oldest);
  }
}

function pushedDiffers(pushed: { rev: number; seq: number } | undefined, entry: PlanCacheEntry): boolean {
  return !!pushed && (pushed.seq !== entry.seq || pushed.rev !== entry.rev);
}

/** Whether this window already knows this master holds a real run plan (cached non-null plan or a `run-plan` push on its link). */
export function hasKnownPlan(masterId: string, environmentId: string): boolean {
  if (!masterId || !environmentId) return false;
  const link = registry.link(environmentId);
  if (!link) return false;
  const state = linkStates.get(link);
  if (!state) return false;
  if (state.pushed.has(masterId)) return true;
  return !!state.cache.get(masterId)?.answer.plan;
}

/** Test seam: drop cached run plan answers across all links. */
export function resetPlanCache(): void {
  linkStates = new WeakMap<object, LinkPlanState>();
}

function readCached(masterId: string, environmentId: string): PlanCacheEntry | null {
  if (!masterId || !environmentId) return null;
  const link = registry.link(environmentId);
  if (!link) return null;
  return linkStates.get(link)?.cache.get(masterId) ?? null;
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
  const initial = readCached(masterId, environmentId);
  const [slot, setSlot] = useState<{ key: string; answer: PlanAnswer | null; read: PlanRead }>(() => ({
    key,
    answer: initial ? initial.answer : null,
    read: !masterId || initial ? "ready" : "loading",
  }));
  const [pressing, setPressing] = useState<string | null>(null);
  const [refused, setRefused] = useState<Refusal | null>(null);
  // The rev a press names (what he saw) and the seq a push is read against (every write, the host's own too).
  const rev = useRef<number | null>(null);
  const seq = useRef<number | null>(null);
  const reqSeq = useRef(0);
  const ask = useRef<() => Promise<void>>(() => Promise.resolve());
  const may = useMayPress(environmentId);

  const take = useCallback((next: PlanAnswer, state?: LinkPlanState | null) => {
    const normalized: PlanAnswer = { plan: next.plan ?? null, view: next.view ?? null, warnings: next.warnings, finish: next.finish };
    if (normalized.plan) shown.set(masterId, { rev: normalized.plan.rev, waits: (normalized.view?.toApprove ?? 0) > 0 });
    else shown.delete(masterId);
    rev.current = normalized.plan?.rev ?? null;
    seq.current = normalized.plan?.seq ?? null;
    if (state) writeCache(state, masterId, normalized);
    setSlot({ key, answer: normalized, read: "ready" });
  }, [key, masterId]);

  useEffect(() => {
    let alive = true;
    setRefused(null);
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
    const state = ensureLinkState(link);
    const cached = state.cache.get(masterId) ?? null;
    if (cached) {
      rev.current = cached.rev;
      seq.current = cached.seq;
      setSlot({ key, answer: cached.answer, read: "ready" });
    } else {
      rev.current = null;
      seq.current = null;
      setSlot({ key, answer: null, read: "loading" });
    }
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
    const get = (): Promise<void> => {
      cancelInflight();
      const myReq = ++reqSeq.current;
      const controller = new AbortController();
      inflight = controller;
      timer = setTimeout(() => {
        timer = null;
        if (inflight === controller) inflight = null;
        controller.abort();
        if (alive && reqSeq.current === myReq) markFailed();
      }, RUN_PLAN_GET_TIMEOUT_MS);
      return link.request<PlanAnswer>(RUN_PLAN_GET, { masterId }, { retry: false, signal: controller.signal, timeoutMs: RUN_PLAN_GET_TIMEOUT_MS }).then(
        (next) => {
          if (inflight === controller) cancelInflight();
          if (alive && reqSeq.current === myReq) take(next ?? { plan: null }, state);
        },
        () => {
          if (inflight === controller) cancelInflight();
          if (alive && reqSeq.current === myReq) markFailed();
        },
      );
    };
    ask.current = get;
    const fresh = !!cached && !cached.dirty && cached.generation === state.generation && !pushedDiffers(state.pushed.get(masterId), cached);
    if (!fresh) void get();
    const readers = rereads.get(masterId) ?? new Set<() => void>();
    const reread = () => void get();
    readers.add(reread);
    rereads.set(masterId, readers);
    const offOpen = link.onOpen(() => void get());
    const offPush = link.onPush((push) => {
      const moved = alive ? planPush(push, masterId) : null;
      // A start or a round let go moves the seq alone: the card reads again to show it.
      if (moved && (moved.seq !== seq.current || moved.rev !== rev.current)) void get();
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
    setSlot((was) => ({ key, answer: was.key === key ? was.answer : null, read: "loading" }));
    void ask.current();
  }, [key]);

  const press = useCallback(
    ({ label, call }: Press) => {
      const link = registry.link(environmentId);
      const at = rev.current;
      if (!link || at === null || pressing) return;
      const state = linkStates.get(link) ?? null;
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
          if (next) take(next, state);
        },
        (error: unknown) => {
          setPressing(null);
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
    [environmentId, masterId, pressing, take],
  );

  const answer = slot.key === key ? slot.answer : (initial ? initial.answer : null);
  const read: PlanRead = slot.key === key ? slot.read : (!masterId || initial ? "ready" : "loading");
  return { answer, read, retry, pressing, refused, press, may };
}
