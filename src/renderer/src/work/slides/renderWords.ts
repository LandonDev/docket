import { workErrorWords } from "../../lib/workErrorWords";

/**
 * The host's reason a deck has no picture, without the words the state line's own word already says ("There is no
 * picture of the slides: …"), before `workErrorWords` puts it in his words.
 */
export function renderReason(error: string): string {
  const rest = error.replace(/^There is no picture of the slides:\s*/, "");
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/**
 * The host's reason a deck has no picture in his words, naming the computer that draws it where it is known
 * (`host`, mid-line: "the box"); the canvas asks `useFailedWords`, which knows the pane's computer. Its own small
 * file, so the show reads it without the canvas's chunk.
 */
export function renderDetail(error: string, host?: string | null): string {
  return workErrorWords(renderReason(error), host ? { host } : {});
}

/** A show's line where the host's reason is not for him: the deck has no picture, or did not load. */
export const NO_PICTURE = "There is no picture of the slides.";
export const DECK_NOT_LOADED = "The deck did not load.";
