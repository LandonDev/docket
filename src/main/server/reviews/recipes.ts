import type { Principal } from '@shared/capabilities'
import type { SettingsHome } from '@shared/contract'
import { SEED_BOOK, bookProblem, forEngine, recipeFor, type ReviewBook, type ReviewBookState, type WorkKind } from '@shared/reviewBook'
import type { Recipe } from '@shared/reviewRecipe'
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
export function recipePressRefusal(principal: Principal, at: { desktop: boolean; peer: boolean }): string | null {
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

/** Where a thread's review stands in his book: its project's and workspace's linkId, and its batch's named kind. */
export interface BookPlaceOf {
  project: string | null
  workspace: string | null
  /** The master's standing `review.recipe`, when its batch names one. */
  batch: string | null
}

/**
 * The engine's two doors onto his book (reviews/engine.ts `recipes`, `recipeFor`): every kind he keeps, as an engine
 * runs it (`forEngine`: a seat that is off left out, All pass as a count), and the kind a thread's review takes when
 * it names none, nearest first (`recipeFor`). `read` is the registry's book; null is today's ways.
 */
export function bookForEngine<T>(read: () => ReviewBook | null, placeOf: (thread: T) => BookPlaceOf) {
  const book = (): ReviewBook => read() ?? SEED_BOOK
  return {
    recipes: (): Recipe[] => book().recipes.map((r) => forEngine(r)),
    recipeFor: (thread: T, kind: WorkKind): string => {
      const at = placeOf(thread)
      return recipeFor(book(), { batch: at.batch, project: at.project, workspace: at.workspace, kind }).recipe.id
    }
  }
}
