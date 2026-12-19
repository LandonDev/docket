// A press that names a card of the open thread brings that card into view: a row of a Work thread's
// head, the need line above the composer, which sits beside the transcript and not inside it, and the top of the
// pane, which passes the pane itself.
import { reducedMotion } from "../../lib/motion";

/** A question's card or an approval's row; a failure's card (FailureCard.tsx). */
const QUESTION = '[data-slot="question-card"], [data-approval-mark]';
const FAILURE = "[data-failure-kind]";
const TRANSCRIPT = ".agent-transcript";

/** The transcript the press belongs to: the one around it, else the one of the nearest pane that holds both (or is
 *  the pane, passed whole). */
function transcriptOf(from: HTMLElement): HTMLElement | null {
  const around = from.closest<HTMLElement>(TRANSCRIPT);
  if (around) return around;
  for (let at: HTMLElement | null = from; at; at = at.parentElement) {
    const found = at.querySelectorAll<HTMLElement>(TRANSCRIPT);
    if (found.length === 1) return found[0];
    // Two transcripts under one parent are two panes: the press names neither.
    if (found.length > 1) return null;
  }
  return null;
}

/**
 * The card a row names, where the transcript draws it: the last one, brought into view; else the transcript's end,
 * where a waiting card always sits. From the keyboard focus moves into it, on its first press, so he can answer
 * (a question's keys work only while focus is in its card).
 */
function goTo(selector: string): (from: HTMLElement, keyboard: boolean) => void {
  return (from, keyboard) => {
    const scroller = transcriptOf(from);
    if (!scroller) return;
    const found = scroller.querySelectorAll<HTMLElement>(selector);
    const last = found[found.length - 1];
    // An approval's mark stands in its row: the row is the card.
    const card = last?.closest<HTMLElement>('[data-slot="approval"]') ?? last;
    // A press from the keyboard, or reduced motion, lands at once.
    const behavior: ScrollBehavior = keyboard || reducedMotion() ? "auto" : "smooth";
    if (card) card.scrollIntoView({ block: "center", behavior });
    else scroller.scrollTo({ top: scroller.scrollHeight, behavior });
    if (keyboard && card) card.querySelector<HTMLElement>("button:not(:disabled), [tabindex]:not([tabindex='-1'])")?.focus({ preventScroll: true });
  };
}
export const goToQuestion = goTo(QUESTION);
export const goToFailure = goTo(FAILURE);
