/**
 * Typing in several terminals at once: which of a terminal's bytes are his keys, and the pause that ends it. A mouse
 * report, a focus report and the colours a program asked for are one screen's own, and mean nothing on another.
 */
// eslint-disable-next-line no-control-regex
const OWN = /^\u001b(?:\[<[\d;]+[Mm]|\[M[\s\S]{3}|\[[IO]|\][\s\S]*(?:\u0007|\u001b\\)|\[\??[\d;]*[Rcn])/;
export const isTyping = (data: string | Uint8Array): boolean => typeof data === "string" && !OWN.test(data);

/** With no key for this long he has gone on to something else. */
export const CAST_PAUSE_MS = 60_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let ends: (() => void) | null = null;
const wind = (): void => {
  if (timer) clearTimeout(timer);
  timer = ends ? setTimeout(() => ends?.(), CAST_PAUSE_MS) : null;
};
export const castTo = {
  /** While it is on: `end` once he has paused. */
  watch(end: () => void): () => void {
    ends = end;
    wind();
    return () => {
      ends = null;
      wind();
    };
  },
  typed: wind,
};
