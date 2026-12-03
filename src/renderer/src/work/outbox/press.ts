/**
 * How long a press on many waits for its one answer (the Outbox's ticked rows, a thread's request card): the host runs
 * the items in turn, a few seconds each (25 took 99 s on the box), so the wait grows with them. A lost or late answer is
 * never read as a failure: the rows are read from the host (store.ts `decideMany`, requests.ts `answerRequest`).
 */
export const decideWaitMs = (n: number): number => Math.min(10 * 60_000, 60_000 + n * 15_000);
