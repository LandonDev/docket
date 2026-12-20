import type { Principal } from '@shared/capabilities'
import type { SettingsHome } from '@shared/contract'
import { SEED_BOOK, bookProblem, findRecipe, forEngine, recipeFor, type ReviewBook, type ReviewBookState, type WorkKind } from '@shared/reviewBook'
import type { ReviewRule } from '@shared/standingRules'
import type { Recipe } from '@shared/reviewRecipe'
import { needClearRefusal } from '../needClear'

/**
 * The book of reviews on a host (docs/agents/reviews.md "Recipes he edits"): one setting, homed on the box and
 * followed by every computer through rulesSync's `recipes` kind. A thread, a master and an engine read it
 * (`reviewRecipes.get`, `recipeFor` in shared/reviewBook.ts); only he writes it.
 */
export const REVIEW_BOOK_KEY = 'reviewRecipes'

/** He reads it in the dialog: plain words, his own. A thread or a master reads the kinds and names one. */
export const RECIPE_NOT_HIM = 'refused: Kinds of review change only from your own window.'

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

/** A save made on a book another computer changed since: he reads it in the dialog, and the page reads the book again. */
export const STALE_BOOK = 'refused: Kinds of review changed on another computer since you opened them. They show as they stand now.'

/** Why a save made on revision `incoming.rev` is refused against the book kept here; null when it may land. A first book
 *  (none kept) and a clear always may. */
export function staleRefusal(stored: ReviewBook | null, incoming: ReviewBook | null): string | null {
  if (!stored || !incoming) return null
  return incoming.rev === stored.rev ? null : STALE_BOOK
}

/** The book as the host that keeps it stores a save: the next revision. */
export const nextRevision = (stored: ReviewBook | null, incoming: ReviewBook | null): ReviewBook | null =>
  incoming ? { ...incoming, rev: (stored ? stored.rev : incoming.rev) + 1 } : null

/** `reviewRecipes.get`'s answer: his book, or today's ways until he saves one. */
export function bookState(stored: ReviewBook | null, home: SettingsHome | null, mayChange = true): ReviewBookState {
  return { book: stored ?? SEED_BOOK, overridden: stored !== null, mayChange, ...(home ? { home } : {}) }
}

/** Where a thread's review stands in his book: its project's and workspace's linkId, and its batch's rules. */
export interface BookPlaceOf {
  project: string | null
  workspace: string | null
  /** The kind its batch's rules name (the master's standing `review.recipe`), when they name one. */
  batch: string | null
  /** The review bar a master of its batch set itself (`MasterRules.ownReviewOf`); null when none did. */
  rule: ReviewRule | null
}

/**
 * The engine's doors onto his book (reviews/engine.ts `recipes`, `runRecipe`): every kind he keeps as it runs, and the
 * recipe one thread's review runs. That is the kind the thread named, else its batch's, its project's, its workspace's
 * or everywhere's for its kind of work (`recipeFor`), with the batch's own review bar laid over (`forEngine`): Opus's
 * mark on Claude's seats, Sol's on the rest, its rounds as the cap. A bar of 0 rounds means no reviews, and the request
 * is refused in words. `read` is the registry's book; null is today's ways.
 */
export function bookForEngine<T>(read: () => ReviewBook | null, placeOf: (thread: T) => BookPlaceOf) {
  const book = (): ReviewBook => read() ?? SEED_BOOK
  return {
    recipes: (): Recipe[] => book().recipes.map((r) => forEngine(r)),
    runRecipe: (thread: T, kind: WorkKind, named: string | null): Recipe | string => {
      const at = placeOf(thread)
      if (at.rule?.rounds === 0) return "refused: this batch's rules skip reviews (0 rounds); its master sets them with batch_rules."
      const kinds = book()
      if (named && !findRecipe(kinds, named)) return `refused: no kind of review named ${named}. Kinds here: ${kinds.recipes.map((r) => r.name).join(', ')}.`
      const saved = recipeFor(kinds, { named, batch: at.batch, project: at.project, workspace: at.workspace, kind }).recipe
      return forEngine(saved, at.rule)
    }
  }
}
