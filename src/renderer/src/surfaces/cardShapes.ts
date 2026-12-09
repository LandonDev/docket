/*
 * The transcript cards' frames, a leaf with no imports: a first-paint file that draws a card's frame (the chat cards'
 * waits, surfaces/transcript/cardWaits.tsx) takes these without pulling the question card's own code into first paint
 * (scripts/check-bundle-size.ts).
 */

/** The transcript's card frame, the held review's: full width, the lg radius
 *  and a 12px inset. The type is the card's own. */
export const CARD_SHAPE = "max-w-none rounded-lg p-3";

/** The question's frame: full width, a card that stands alone (12px corners,
 *  16px inset; the card's own). */
export const QUESTION_SHAPE = "max-w-none rounded-xl p-4";
