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

/**
 * Whether this window may press, by the link's key (`runPlan.start`'s row: approve). The host checks his press itself
 * (`hisPress`); this only keeps a press off a key that would be refused.
 */
export function useMayPress(environmentId: string): boolean {
  return useLinkMay(environmentId, "runPlan.start");
}

export function usePlan(masterId: string, environmentId: string): PlanStore {
  const [answer, setAnswer] = useState<PlanAnswer | null>(null);
  const [read, setRead] = useState<PlanRead>("loading");
  const [pressing, setPressing] = useState<string | null>(null);
  const [refused, setRefused] = useState<Refusal | null>(null);
  // The rev a press names (what he saw) and the seq a push is read against (every write, the host's own too).
  const rev = useRef<number | null>(null);
  const seq = useRef<number | null>(null);
  const ask = useRef<() => Promise<void>>(() => Promise.resolve());
  const may = useMayPress(environmentId);

  const take = useCallback((next: PlanAnswer) => {
    if (next.plan) shown.set(masterId, { rev: next.plan.rev, waits: (next.view?.toApprove ?? 0) > 0 });
    else shown.delete(masterId);
    rev.current = next.plan?.rev ?? null;
    seq.current = next.plan?.seq ?? null;
    setAnswer({ plan: next.plan ?? null, view: next.view ?? null, warnings: next.warnings, finish: next.finish });
    setRead("ready");
  }, [masterId]);

  useEffect(() => {
    let alive = true;
    rev.current = null;
    seq.current = null;
    setAnswer(null);
    setRead("loading");
    setRefused(null);
    const link = registry.link(environmentId);
    if (!link) {
      setRead("failed");
      return;
    }
    const get = (): Promise<void> =>
      link.request<PlanAnswer>(RUN_PLAN_GET, { masterId }).then(
        (next) => {
          if (alive) take(next ?? { plan: null });
        },
        () => {
          if (alive) setRead((was) => (was === "ready" ? was : "failed"));
        },
      );
    ask.current = get;
    void get();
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
      readers.delete(reread);
      offOpen();
      offPush();
    };
  }, [masterId, environmentId, take]);

  const retry = useCallback(() => {
    setRead("loading");
    void ask.current();
  }, []);

  const press = useCallback(
    ({ label, call }: Press) => {
      const link = registry.link(environmentId);
      const at = rev.current;
      if (!link || at === null || pressing) return;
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
          if (next) take(next);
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

  return { answer, read, retry, pressing, refused, press, may };
}
