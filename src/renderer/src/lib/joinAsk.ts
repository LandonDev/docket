/**
 * Identical asks in flight, sent once (docs/agents/work-perf.md "Kept answers and joined asks"): a second ask of the
 * same host, method and arguments made while the first is out waits on the first's answer, never sends again.
 * Nothing is kept past the answer: the next ask after it settles, whatever it settled as, is sent. An ask made because
 * something moved since the first left (a push, a press that changed what it will find) passes `fresh`: it is sent,
 * and later asks join it rather than the older one.
 */

const out = new Map<string, Promise<unknown>>();

export function joinAsk<T>(environmentId: string, method: string, params: unknown, ask: () => Promise<T>, fresh = false): Promise<T> {
  const key = `${environmentId}\n${method}\n${JSON.stringify(params ?? {})}`;
  const was = out.get(key) as Promise<T> | undefined;
  if (was && !fresh) return was;
  let made: Promise<T>;
  try {
    made = ask();
  } catch (err) {
    made = Promise.reject(err);
  }
  out.set(key, made);
  const settled = (): void => {
    if (out.get(key) === made) out.delete(key);
  };
  made.then(settled, settled);
  return made;
}

/** How many asks are out (a test's look). */
export const asksOut = (): number => out.size;

/** Test seam: every ask out forgotten, so one a test left unanswered is never joined by the next test's. */
export function forgetAsks(): void {
  out.clear();
}
