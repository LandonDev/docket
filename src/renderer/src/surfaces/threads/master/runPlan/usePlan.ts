import { useCallback, useEffect, useRef, useState } from "react";
import { registry } from "../../../../lib/connection";
import { useEnvironmentStatus } from "../../../../lib/connection/status";
import { capsMay } from "../../../../lib/linkMayCore";
import { failureReason } from "../../../../lib/threadActionFailure";
import type { Press } from "./planModel";
import { PLAN_MOVED, RUN_PLAN_GET, RUN_PLAN_RELEASE, RUN_PLAN_START, type PlanAnswer, type PlanPush } from "./planWire";

/**
 * One master's run plan from its host (plans/r7-run-plan.md "Your side"): `runPlan.get` on mount and on each new
 * session of the link, again on each `run-plan` push that names a rev other than the one held, and a press that
 * names the rev he saw. A press the host refuses because the plan moved reads the plan again and says so; any
 * other refusal is said in the card, in the host's words. Nothing here decides what starts: the host does.
 */

export type PlanRead = "loading" | "ready" | "failed";

export type PlanStore = {
  answer: PlanAnswer | null;
  read: PlanRead;
  /** Read again after a failed read. */
  retry: () => void;
  /** The press in flight, by its label; null at rest. */
  pressing: string | null;
  /** Why the last press did not go, in words; cleared by the next press or a new plan. */
  refused: string | null;
  press: (press: Press) => void;
  /** This window's link may press Start (a paired key with Approve; a desktop's own window always). */
  may: boolean;
};

/** The words a moved plan leaves in the card: the plan he sees now is not the one he pressed on. */
export const MOVED_WORDS = "The plan changed while you looked. Check it and press again.";

/** The `run-plan` push for this master, read off a push the window's contract does not name yet. */
const planPush = (push: { push: string }, masterId: string): PlanPush | null => {
  const plan = push as unknown as PlanPush;
  return plan.push === "run-plan" && plan.masterId === masterId ? plan : null;
};

/**
 * Whether this window may press, by the link's key. The host checks his press itself (server/hisPress.ts); this only
 * keeps a press off a key that would be refused. The host asks of Start what it asks of Clear a Needs you
 * (`approve`, as his press), so until its capability row lands the same row answers here.
 */
export function useMayPress(environmentId: string): boolean {
  return capsMay(useEnvironmentStatus(environmentId).lastHello, "session.clearNeed");
}

export function usePlan(masterId: string, environmentId: string): PlanStore {
  const [answer, setAnswer] = useState<PlanAnswer | null>(null);
  const [read, setRead] = useState<PlanRead>("loading");
  const [pressing, setPressing] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const rev = useRef<number | null>(null);
  const ask = useRef<() => Promise<void>>(() => Promise.resolve());
  const may = useMayPress(environmentId);

  const take = useCallback((next: PlanAnswer) => {
    rev.current = next.plan?.rev ?? null;
    setAnswer({ plan: next.plan ?? null, view: next.view ?? null, warnings: next.warnings, finish: next.finish });
    setRead("ready");
  }, []);

  useEffect(() => {
    let alive = true;
    rev.current = null;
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
    const offOpen = link.onOpen(() => void get());
    const offPush = link.onPush((push) => {
      const moved = alive ? planPush(push, masterId) : null;
      if (moved && moved.rev !== rev.current) void get();
    });
    return () => {
      alive = false;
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
      const sent = call.do === "start" ? link.request<PlanAnswer>(RUN_PLAN_START, { masterId, rev: at, scope: call.scope }) : link.request<PlanAnswer>(RUN_PLAN_RELEASE, { masterId, rev: at, round: call.round });
      sent.then(
        (next) => {
          setPressing(null);
          if (next) take(next);
        },
        (error: unknown) => {
          setPressing(null);
          const words = error instanceof Error ? error.message : String(error ?? "");
          if (words.trim().startsWith(PLAN_MOVED)) {
            setRefused(MOVED_WORDS);
            void ask.current();
            return;
          }
          setRefused(failureReason(error) || "Start did not go through");
        },
      );
    },
    [environmentId, masterId, pressing, take],
  );

  return { answer, read, retry, pressing, refused, press, may };
}
