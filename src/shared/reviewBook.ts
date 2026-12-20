import { z } from 'zod'
import { COUNCIL, RecipeSchema, RecipeSeatSchema, SCREENS, effortAllowed, type Recipe, type RecipeSeat as Seat } from './reviewRecipe'
import type { ReviewRule } from './standingRules'
import { WORK_KINDS, type WorkKind } from './contract-reviews'

/**
 * The book of reviews (docs/agents/reviews.md "Recipes he edits"): his kinds of review and which kind each kind of
 * work gets, everywhere, in one workspace and in one project. One value, kept on the box and followed by every
 * computer (remote/rulesSync.ts, the `recipes` kind); a workspace and a project are named by `linkId`, so a place
 * is one thing on every computer. Only his own press saves it (reviews/recipes.ts); a thread or a master reads it
 * and names a kind.
 */

export { WORK_KINDS, type WorkKind } from './contract-reviews'

/** The kinds of work he gives a kind of review in Settings, in their order: `other` (a change of no files) follows everywhere's. */
export const TABLED_KINDS = ['screens', 'plumbing', 'security', 'plan', 'docs'] as const satisfies readonly WorkKind[]

/** A seat as he keeps it: `off` takes a reviewer out without losing its row. An engine never sees an off seat. */
export const SavedSeatSchema = RecipeSeatSchema.extend({ off: z.boolean().optional() })
export type SavedSeat = Seat & { off?: boolean }

/** A recipe as he keeps it: `all` is "All pass" (every seat on must score); absent, any that ran. */
export const SavedRecipeSchema = RecipeSchema.extend({ seats: z.array(SavedSeatSchema).max(12), all: z.boolean().optional() })
export type SavedRecipe = Omit<Recipe, 'seats'> & { seats: SavedSeat[]; all?: boolean }

/** Which kind of review a kind of work gets; a kind of work left out follows the table above. */
export const KindTableSchema = z.partialRecord(z.enum(WORK_KINDS), z.string())
export type KindTable = Partial<Record<WorkKind, string>>

export const ReviewBookSchema = z.object({
  /** Moved on by the host that keeps it at every save; a save names the one it was made on, so an older one is refused
   *  (reviews/recipes.ts `staleRefusal`) and never writes over another computer's change. */
  rev: z.number().int().min(0).default(0),
  recipes: z.array(SavedRecipeSchema).min(1).max(24),
  defaults: KindTableSchema.default({}),
  /** a workspace's own table, by its linkId */
  workspaces: z.record(z.string(), KindTableSchema).default({}),
  /** a project's own table, by its linkId */
  projects: z.record(z.string(), KindTableSchema).default({})
})
export type ReviewBook = z.infer<typeof ReviewBookSchema>

/** The book until he saves one: today's ways. Council is the four delegates; a screen gets Opus alone at 9. */
export const SEED_BOOK: ReviewBook = {
  rev: 0,
  recipes: [COUNCIL, SCREENS],
  defaults: { screens: 'screens', plumbing: 'council', security: 'council', plan: 'council', docs: 'council' },
  workspaces: {},
  projects: {}
}

/** `reviewRecipes.get`'s answer: the book (`overridden` once he has saved one) and where it lives when another host keeps it. */
export interface ReviewBookState {
  book: ReviewBook
  overridden: boolean
  /** Whether this caller's press saves it (reviews/recipes.ts `recipePressRefusal`), so a window that may not opens it
   *  read-only and says so before an edit. Absent from an older host: the save says. */
  mayChange?: boolean
  home?: { name: string; online: boolean }
}

/** Stored JSON as a book; anything that does not parse, or breaks a rule, reads as unset. */
export function parseBook(raw: string | null): ReviewBook | null {
  if (!raw) return null
  try {
    const book = ReviewBookSchema.parse(JSON.parse(raw))
    return bookProblem(book) ? null : book
  } catch {
    return null
  }
}

export const seatKey = (seat: Pick<Seat, 'provider' | 'model'>): string => `${seat.provider}:${seat.model}`
export const onSeats = (recipe: SavedRecipe): SavedSeat[] => recipe.seats.filter((s) => !s.off)

/** Why a book may not be saved, in words he reads; null when it may. */
export function bookProblem(book: ReviewBook): string | null {
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const recipe of book.recipes) {
    const name = recipe.name.trim().toLowerCase()
    if (ids.has(recipe.id) || names.has(name)) return `Two kinds of review are named ${recipe.name}`
    ids.add(recipe.id)
    names.add(name)
    if (!onSeats(recipe).length) return `${recipe.name} needs a reviewer that is on`
    const seats = new Set<string>()
    for (const seat of recipe.seats) {
      if (seats.has(seatKey(seat))) return `${recipe.name} has ${seat.model} twice`
      seats.add(seatKey(seat))
      if (!effortAllowed(seat.effort)) return 'A reviewer runs at High or above'
      if (recipe.scored && seat.passAt === null) return `${recipe.name} needs a pass score for ${seat.model}`
    }
  }
  const tables = [book.defaults, ...Object.values(book.workspaces), ...Object.values(book.projects)]
  for (const table of tables) for (const id of Object.values(table)) if (!ids.has(id)) return 'A kind of work names a kind of review that is gone'
  return null
}

// ── his edits, each a new book or recipe ─────────────────────────────

export function withSeat(recipe: SavedRecipe, index: number, patch: Partial<SavedSeat>): SavedRecipe {
  return { ...recipe, seats: recipe.seats.map((seat, i) => (i === index ? { ...seat, ...patch } : seat)) }
}

export function withoutSeat(recipe: SavedRecipe, index: number): SavedRecipe {
  return { ...recipe, seats: recipe.seats.filter((_, i) => i !== index) }
}

/** A new reviewer, last, at High; a model already seated is left as it is. */
export function addSeat(recipe: SavedRecipe, seat: Pick<Seat, 'provider' | 'model'> & Partial<Seat>): SavedRecipe {
  if (recipe.seats.some((s) => seatKey(s) === seatKey(seat))) return recipe
  return { ...recipe, seats: [...recipe.seats, { effort: 'high', context1m: false, passAt: recipe.scored ? 8 : null, ...seat }] }
}

export function moveSeat(recipe: SavedRecipe, from: number, to: number): SavedRecipe {
  if (from === to || from < 0 || to < 0 || from >= recipe.seats.length || to >= recipe.seats.length) return recipe
  const seats = [...recipe.seats]
  seats.splice(to, 0, ...seats.splice(from, 1))
  return { ...recipe, seats }
}

export function withRecipe(book: ReviewBook, recipe: SavedRecipe): ReviewBook {
  return { ...book, recipes: book.recipes.map((r) => (r.id === recipe.id ? recipe : r)) }
}

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'review'

/** A new kind of review, last: the first kind's reviewers and rules under his name, so it can run at once. */
export function addRecipe(book: ReviewBook, name: string): { book: ReviewBook; id: string } {
  const base = slug(name)
  let id = base
  for (let n = 2; book.recipes.some((r) => r.id === id); n++) id = `${base}-${n}`
  return { book: { ...book, recipes: [...book.recipes, { ...book.recipes[0]!, id, name: name.trim() }] }, id }
}

const without = (table: KindTable, id: string): KindTable => Object.fromEntries(Object.entries(table).filter(([, v]) => v !== id))
const kept = (tables: Record<string, KindTable>): Record<string, KindTable> => Object.fromEntries(Object.entries(tables).filter(([, t]) => Object.keys(t).length))

/** A kind of review taken out, with every kind of work that named it: those follow the table above again. */
export function removeRecipe(book: ReviewBook, id: string): ReviewBook {
  const over = (tables: Record<string, KindTable>) => kept(Object.fromEntries(Object.entries(tables).map(([k, t]) => [k, without(t, id)])))
  // The revision it was read at rides along, so the host checks and moves it on as for every other save.
  return { ...book, recipes: book.recipes.filter((r) => r.id !== id), defaults: without(book.defaults, id), workspaces: over(book.workspaces), projects: over(book.projects) }
}

/** Whose table: everywhere, one workspace's or one project's (by linkId). */
export type BookPlace = { scope: 'all' } | { scope: 'workspace' | 'project'; linkId: string }

export function tableOf(book: ReviewBook, place: BookPlace): KindTable {
  return place.scope === 'all' ? book.defaults : ((place.scope === 'workspace' ? book.workspaces : book.projects)[place.linkId] ?? {})
}

/** A kind of work given a kind of review in one place; null puts it back to the table above. A place left with no row keeps no table. */
export function withDefault(book: ReviewBook, place: BookPlace, kind: WorkKind, recipeId: string | null): ReviewBook {
  const table: KindTable = { ...tableOf(book, place) }
  if (recipeId === null) delete table[kind]
  else table[kind] = recipeId
  if (place.scope === 'all') return { ...book, defaults: table }
  const field = place.scope === 'workspace' ? 'workspaces' : 'projects'
  return { ...book, [field]: kept({ ...book[field], [place.linkId]: table }) }
}

// ── reading it ───────────────────────────────────────────────────────

/** A kind of review by its id or by its name as he wrote it ("Screens"). */
export function findRecipe(book: ReviewBook, named: string | null | undefined): SavedRecipe | null {
  const word = named?.trim().toLowerCase()
  if (!word) return null
  return book.recipes.find((r) => r.id === word) ?? book.recipes.find((r) => r.name.trim().toLowerCase() === word) ?? null
}

export interface RecipeAsk {
  /** the kind a caller named (`review_request {recipe}`, the run plan card) */
  named?: string | null
  /** the kind the batch's rules name (the master's standing `review.recipe`) */
  batch?: string | null
  /** the project's and the workspace's linkId */
  project?: string | null
  workspace?: string | null
  kind: WorkKind
}

export type RecipeSource = 'named' | 'batch' | 'project' | 'workspace' | 'defaults' | 'first'

/**
 * The kind of review a review gets, nearest first: the one the caller named, the batch's rules, the project's
 * table, the workspace's, the one for everywhere, else the first kind. A name that matches nothing is passed over,
 * and `from` says which level answered.
 */
export function recipeFor(book: ReviewBook, ask: RecipeAsk): { recipe: SavedRecipe; from: RecipeSource } {
  const levels: [RecipeSource, string | null | undefined][] = [
    ['named', ask.named],
    ['batch', ask.batch],
    ['project', ask.project ? book.projects[ask.project]?.[ask.kind] : null],
    ['workspace', ask.workspace ? book.workspaces[ask.workspace]?.[ask.kind] : null],
    ['defaults', book.defaults[ask.kind]]
  ]
  for (const [from, named] of levels) {
    const recipe = findRecipe(book, named)
    if (recipe) return { recipe, from }
  }
  return { recipe: book.recipes[0]!, from: 'first' }
}

/**
 * What an engine runs: the seats that are on, "All pass" as a count, and a master's three old numbers laid over
 * (`review: {opus, sol, rounds}`, standingRules.ts): `opus` is the mark of Claude's seats, `sol` of the others,
 * `rounds` the cap. `rounds: 0` means no reviews and is the caller's to read.
 */
export function forEngine(saved: SavedRecipe, rule?: Partial<ReviewRule> | null): Recipe {
  const { all, seats: every, ...recipe } = saved
  const seats = every
    .filter((s) => !s.off)
    .map(({ off: _off, ...seat }): Seat => {
      const mark = seat.provider === 'claude' ? rule?.opus : rule?.sol
      return recipe.scored && mark !== undefined ? { ...seat, passAt: mark } : seat
    })
  return {
    ...recipe,
    seats,
    pass: { ...recipe.pass, ranAtLeast: all ? Math.max(1, seats.length) : 1 },
    rounds: rule?.rounds ? rule.rounds : recipe.rounds
  }
}

/** Why these seats may not be skipped for one review; null when they may. Each is a seat of the recipe, and one stays. */
export function skipsProblem(recipe: SavedRecipe, skips: readonly string[]): string | null {
  const on = onSeats(recipe).map(seatKey)
  for (const skip of skips) if (!on.includes(skip)) return `${skip} is not a reviewer of ${recipe.name}`
  return on.some((key) => !skips.includes(key)) ? null : 'A review needs one reviewer left in'
}

/** The places that keep a table of their own, for "Different in N places". */
export function ownTables(book: ReviewBook): { place: Exclude<BookPlace, { scope: 'all' }>; table: KindTable }[] {
  const of = (scope: 'workspace' | 'project', tables: Record<string, KindTable>) => Object.entries(tables).map(([linkId, table]) => ({ place: { scope, linkId }, table }))
  return [...of('workspace', book.workspaces), ...of('project', book.projects)]
}
