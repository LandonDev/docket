/**
 * The confirm queue: what asks before an irreversible step, apart from the dialog that draws it, so the first paint
 * carries the asking alone. The dialog (ConfirmDialog.tsx `ConfirmHost`) rides the dialogs chunk and mounts once a
 * request waits (chrome/ConfirmGate.tsx).
 */
export type ConfirmRequest = {
  title: string;
  body?: string;
  action: string;
  /** The dismiss's words, where "Cancel" would read as the step itself ("Keep booking"). */
  keep?: string;
  danger?: boolean;
  /** the second answer takes the first focus (Keep Both over Replace) */
  focusOther?: boolean;
  /** The step itself, run inside the confirm: the verb spins until it lands, and a refusal is the confirm's red line
   *  with the dialog kept (a refused Delete stays in its confirm). The answer resolves true once it has landed. */
  run?: () => Promise<void>;
};

export type Pending = ConfirmRequest & { id: number; other?: string; resolve: (answer: boolean | "other") => void };

let queue: Pending[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const publish = (next: Pending[]) => {
  queue = next;
  for (const listener of listeners) listener();
};

/** Ask before an irreversible step; resolves true on the verb, false on
 *  Cancel, Escape or the backdrop. Requests queue and show one at a time. */
export function confirmAction(request: ConfirmRequest): Promise<boolean> {
  return new Promise((resolve) => publish([...queue, { ...request, id: nextId++, resolve: (answer) => resolve(answer === true) }]));
}

/** The same confirm with a second answer (`other`): resolves "action" on the verb, "other" on the second, null on Cancel, Escape or the backdrop. */
export function confirmChoice(request: ConfirmRequest & { other: string }): Promise<"action" | "other" | null> {
  return new Promise((resolve) => publish([...queue, { ...request, id: nextId++, resolve: (answer) => resolve(answer === true ? "action" : answer === "other" ? "other" : null) }]));
}

export function useConfirm() {
  return confirmAction;
}

/** Hears each change of the queue; the hosts read it through `useSyncExternalStore`. */
export function subscribeConfirms(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The request at the head of the queue, or undefined. */
export const headConfirm = (): Pending | undefined => queue[0];

/** Answers every waiting request as its Cancel and empties the queue: the dialog could not load, so no step is taken. */
export function cancelConfirms(): void {
  const waiting = queue;
  publish([]);
  for (const entry of waiting) entry.resolve(false);
}

/** Takes a request out of the queue, after its dialog's exit. */
export function dropConfirm(entry: Pending): void {
  publish(queue.filter((e) => e !== entry));
}
