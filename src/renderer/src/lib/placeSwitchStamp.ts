import { registry } from "./connection";

const PLACE = "main, nav";
const QUIET_MS = 500;
const CAP_MS = 12_000;
let cancelPrevious: (() => void) | undefined;

/** Stamp an accepted switch, accepted at `start`. The frame is a renderer estimate of paint. */
export function stampPlaceSwitch(from: string, to: string, start = performance.now()): void {
  cancelPrevious?.();

  let commit: number | undefined;
  let first: number | undefined;
  let last: number | undefined;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  const elapsed = (): number => Math.round(performance.now() - start);
  const observer = new MutationObserver((changes) => {
    const changed = changes.some(({ target, addedNodes, removedNodes }) => {
      const element = target instanceof Element ? target : target.parentElement;
      return element?.closest(PLACE) || [...addedNodes, ...removedNodes].some(
        (node) => node instanceof Element && (node.matches(PLACE) || node.querySelector(PLACE)),
      );
    });
    if (!changed) return;

    last = elapsed();
    if (!frame && commit === undefined) {
      frame = requestAnimationFrame(() => {
        commit = elapsed();
        frame = requestAnimationFrame(() => {
          first = elapsed();
          if (quiet === undefined) finish();
        });
      });
    }
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      quiet = undefined;
      if (first !== undefined) finish();
    }, QUIET_MS);
  });

  const cap = setTimeout(() => {
    cancel();
  }, CAP_MS);

  function cancel(): void {
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(quiet);
    clearTimeout(cap);
    cancelPrevious = undefined;
  }

  function finish(): void {
    cancel();
    const line = `place-switch from=${encodeURIComponent(from)} to=${encodeURIComponent(to)} commit=${commit} first=${first} settled=${last} recalcs=unknown awaited=unknown`;
    void registry.primary().request("stall.report", { line }).catch(() => undefined);
  }

  cancelPrevious = cancel;
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
}
