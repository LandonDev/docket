import { useEffect, useRef, useState } from "react";
import type { EtaPast, ThreadEta } from "@server/shared/contract-eta";
import { registry } from "./connection";

/** How often a thread's own strip asks again: the host holds a shown time steady within two minutes. */
const ASK_EVERY_MS = 60_000;

/**
 * A thread's expected time for its own strip (docs/agents/etas.md "What he
 * sees"): asked of its host while the strip shows it (`eta.get`), again each
 * minute and when its task tally moves. Nothing rides the thread's meta: a
 * push per moved minute would cost every client. Null before the answer,
 * with no time, and from a host that keeps none or does not answer.
 *
 * An answer is its own stretch's alone: one thread, on one host, over one
 * session of that host's link, for as long as the asking goes on. When the
 * asking stops (the turn paused or ended, its host out of reach: `on`
 * false), when the thread or its host is another, and when the link opens a
 * new session, what was held is dropped and asked for again, so a time from
 * before never stands in for the one on its way; and an answer to an ask
 * that a later stretch has replaced is not taken.
 */
export function useThreadEta(sessionId: string, environmentId: string | undefined, on: boolean, tally: string): ThreadEta | null {
  const [held, setHeld] = useState<{ of: string; eta: ThreadEta | null }>({ of: "", eta: null });
  const again = useRef<(() => void) | null>(null);
  const of = `${environmentId ?? ""}\u0000${sessionId}`;
  useEffect(() => {
    if (!on) return;
    const link = registry.link(environmentId ?? "");
    if (!link) return;
    let alive = true;
    // Each ask replaces the one before: only the newest one's answer is taken.
    let newest = 0;
    const ask = () => {
      const mine = ++newest;
      const take = (eta: ThreadEta | null) => {
        if (alive && mine === newest) setHeld((was) => (was.of === of && JSON.stringify(was.eta) === JSON.stringify(eta) ? was : { of, eta }));
      };
      void link.request<{ eta: ThreadEta | null }>("eta.get", { sessionId }).then(
        (answer) => take(answer?.eta ?? null),
        () => take(null),
      );
    };
    const drop = () => setHeld((was) => (was.eta === null && was.of === of ? was : { of, eta: null }));
    again.current = ask;
    ask();
    const timer = setInterval(ask, ASK_EVERY_MS);
    // A new session of the link: the time held is the old one's.
    const offOpen = link.onOpen(() => {
      drop();
      ask();
    });
    return () => {
      alive = false;
      again.current = null;
      clearInterval(timer);
      offOpen();
      drop();
    };
  }, [sessionId, environmentId, on, of]);
  // The tally moved within a stretch: asked once more, the time held staying until the answer. The stretch's own
  // start has already asked.
  const asked = useRef(tally);
  useEffect(() => {
    if (asked.current === tally) return;
    asked.current = tally;
    again.current?.();
  }, [tally]);
  // Ask once when a newly closed list can first have a fresh forecast.
  // A repeated finishing answer must not rearm the timeout.
  const finishing = on && held.of === of && !!held.eta?.finishing;
  useEffect(() => {
    if (!finishing) return;
    const timer = setTimeout(() => again.current?.(), 30_000);
    return () => clearTimeout(timer);
  }, [finishing, of]);
  // Read by the thread and host it was asked for: a strip handed another thread never draws the last one's time.
  return on && held.of === of ? held.eta : null;
}

/**
 * How a batch thread's times went, for its strip once it is at rest (docs/agents/etas.md "The history of a
 * thread's times"): asked of its host once while `on` (the same `eta.get`, whose answer carries `past` for a
 * thread at rest), and again when the link opens a new session. Null before the answer, from a host that does
 * not say, and for a thread of no batch. Read by the thread and host it was asked for.
 */
export function useThreadPast(sessionId: string, environmentId: string | undefined, on: boolean): EtaPast | null {
  const [held, setHeld] = useState<{ of: string; past: EtaPast | null }>({ of: "", past: null });
  const of = `${environmentId ?? ""}\u0000${sessionId}`;
  useEffect(() => {
    if (!on) return;
    const link = registry.link(environmentId ?? "");
    if (!link) return;
    // Each ask replaces the one before: only the newest one's answer is taken.
    const asks = { alive: true, newest: 0 };
    const ask = () => {
      const mine = (asks.newest += 1);
      const take = (past: EtaPast | null) => {
        if (asks.alive && mine === asks.newest) setHeld({ of, past });
      };
      void link.request<{ past?: EtaPast }>("eta.get", { sessionId }).then(
        (answer) => take(answer?.past ?? null),
        () => take(null),
      );
    };
    ask();
    const offOpen = link.onOpen(ask);
    return () => {
      asks.alive = false;
      offOpen();
    };
  }, [sessionId, environmentId, on, of]);
  return on && held.of === of ? held.past : null;
}
