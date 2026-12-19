import type { Principal } from '@shared/capabilities'
import type { SettingsHome } from '@shared/contract'
import { SEED_BOOK, bookProblem, type ReviewBook, type ReviewBookState } from '@shared/reviewBook'
import { needClearRefusal } from '../needClear'

/**
 * The book of reviews on a host (docs/agents/reviews.md "Recipes he edits"): one setting, homed on the box and
 * followed by every computer through rulesSync's `recipes` kind. A thread, a master and an engine read it
 * (`reviewRecipes.get`, `recipeFor` in shared/reviewBook.ts); only he writes it.
 */
export const REVIEW_BOOK_KEY = 'reviewRecipes'

export const RECIPE_NOT_HIM = 'forbidden: only the owner changes a kind of review, from a window of his; a thread, a tool or a master reads them and names one'

/**
 * Whether this caller saves a recipe as him; null when it does. The capability table asked `admin` of a key first.
 * - His window on this computer, or a client key of his that may approve (`needClearRefusal`, needClear.ts): the
 *   local socket alone proves nothing, so a thread's shell is refused, and so is every caller on the box's own
 *   socket, where no window is.
 * - A computer's link (`peer`): host code of a computer of his that holds `admin` here. It carries a press its
 *   own window made and it checked by this same rule, as it carries every setting kept on the box (rulesSync
 *   `forward`), or the book he saved there before there was one copy (the seed). No thread reaches that link.
 */
export function pressRefusal(principal: Principal, at: { desktop: boolean; peer: boolean }): string | null {
  if (at.peer && principal.kind === 'remote') return principal.audience === 'client' && !principal.caps.includes('pending') ? null : RECIPE_NOT_HIM
  return needClearRefusal(principal, at) ? RECIPE_NOT_HIM : null
}

/** Why this book is refused, as `reviewRecipes.set` says it; null clears his book and is always taken. */
export function bookRefusal(book: ReviewBook | null): string | null {
  const problem = book ? bookProblem(book) : null
  return problem ? `refused: ${problem}` : null
}

/** `reviewRecipes.get`'s answer: his book, or today's ways until he saves one. */
export function bookState(stored: ReviewBook | null, home: SettingsHome | null): ReviewBookState {
  return { book: stored ?? SEED_BOOK, overridden: stored !== null, ...(home ? { home } : {}) }
}
