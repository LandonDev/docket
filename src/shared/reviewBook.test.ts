import { describe, expect, it } from 'vitest'
import {
  ReviewBookSchema,
  SEED_BOOK,
  addRecipe,
  addSeat,
  bookProblem,
  forEngine,
  kindOfWork,
  moveSeat,
  onSeats,
  ownTables,
  parseBook,
  recipeFor,
  removeRecipe,
  skipsProblem,
  withDefault,
  withRecipe,
  withSeat,
  withoutSeat,
  type ReviewBook
} from './reviewBook'
import { COUNCIL } from './reviewRecipe'

const council = SEED_BOOK.recipes[0]!

describe('the seeded book', () => {
  it('is today: Council first with its four delegates, a screen read by Opus alone at 9', () => {
    expect(SEED_BOOK.recipes.map((r) => r.name)).toEqual(['Council', 'Screens'])
    expect(council.seats.map((s) => [s.model, s.effort, s.passAt])).toEqual([
      ['claude-opus-5-5', 'high', 9],
      ['gpt-6.3-astra', 'high', 8],
      ['muse-wonder-full-1.0', 'high', 8],
      ['gemini-4-neon', 'high', 8]
    ])
    expect(SEED_BOOK.recipes[1]!.seats.map((s) => [s.model, s.passAt])).toEqual([['claude-opus-5-5', 9]])
    expect(SEED_BOOK.defaults.screens).toBe('screens')
    expect(forEngine(council).pass.ranAtLeast).toBe(1)
    expect(bookProblem(SEED_BOOK)).toBeNull()
    expect(ReviewBookSchema.parse(JSON.parse(JSON.stringify(SEED_BOOK)))).toEqual(SEED_BOOK)
  })
})

describe('what may be saved', () => {
  const save = (recipe: typeof council): string | null => bookProblem(withRecipe(SEED_BOOK, recipe))

  it('refuses an effort below High', () => {
    for (const effort of ['minimal', 'low', 'medium'] as const) expect(save(withSeat(council, 1, { effort }))).toBe('A reviewer runs at High or above')
    for (const effort of ['high', 'xhigh', 'max'] as const) expect(save(withSeat(council, 1, { effort }))).toBeNull()
  })

  it('refuses a kind with no reviewer left on', () => {
    const off = council.seats.reduce((r, _, i) => withSeat(r, i, { off: true }), council)
    expect(save(off)).toBe('Council needs a reviewer that is on')
    expect(save(withSeat(off, 2, { off: false }))).toBeNull()
  })

  it('refuses one model seated twice, two kinds of one name, and a table naming a kind that is gone', () => {
    expect(save({ ...council, seats: [...council.seats, council.seats[0]!] })).toBe('Council has claude-opus-5-5 twice')
    expect(bookProblem({ ...SEED_BOOK, recipes: [council, { ...council, id: 'other', name: ' council ' }] })).toBe('Two kinds of review are named  council ')
    expect(bookProblem({ ...SEED_BOOK, defaults: { docs: 'gone' } })).toBe('A kind of work names a kind of review that is gone')
  })

  it('reads a stored book that breaks a rule as unset', () => {
    expect(parseBook(JSON.stringify(SEED_BOOK))).toEqual(SEED_BOOK)
    expect(parseBook(JSON.stringify(withRecipe(SEED_BOOK, withSeat(council, 0, { effort: 'low' }))))).toBeNull()
    expect(parseBook('{')).toBeNull()
    expect(parseBook(null)).toBeNull()
  })
})

describe('his edits', () => {
  it('adds a model last at High, once', () => {
    const added = addSeat(council, { provider: 'claude', model: 'claude-fable-5-2' })
    expect(added.seats.at(-1)).toEqual({ provider: 'claude', model: 'claude-fable-5-2', effort: 'high', context1m: false, passAt: 8 })
    expect(addSeat(added, { provider: 'claude', model: 'claude-fable-5-2' })).toBe(added)
  })

  it('removes and reorders a model', () => {
    expect(withoutSeat(council, 1).seats.map((s) => s.model)).toEqual(['claude-opus-5-5', 'muse-wonder-full-1.0', 'gemini-4-neon'])
    expect(moveSeat(council, 3, 0).seats.map((s) => s.model)).toEqual(['gemini-4-neon', 'claude-opus-5-5', 'gpt-6.3-astra', 'muse-wonder-full-1.0'])
    expect(moveSeat(council, 0, 9)).toBe(council)
  })

  it('makes a new kind from the first, with an id of its own', () => {
    const one = addRecipe(SEED_BOOK, 'Security')
    expect(one.id).toBe('security')
    expect(one.book.recipes.at(-1)).toEqual({ ...council, id: 'security', name: 'Security' })
    expect(addRecipe(one.book, 'Security!').id).toBe('security-2')
    expect(bookProblem(one.book)).toBeNull()
  })

  it('takes a kind out with every kind of work that named it', () => {
    let book = withDefault(SEED_BOOK, { scope: 'project', linkId: 'p1' }, 'docs', 'screens')
    book = withDefault(book, { scope: 'workspace', linkId: 'w1' }, 'plan', 'screens')
    book = withDefault(book, { scope: 'workspace', linkId: 'w1' }, 'docs', 'council')
    const after = removeRecipe(book, 'screens')
    expect(after.recipes.map((r) => r.id)).toEqual(['council'])
    expect(after.defaults).toEqual({ plumbing: 'council', plan: 'council', docs: 'council' })
    expect(after.projects).toEqual({})
    expect(after.workspaces).toEqual({ w1: { docs: 'council' } })
    expect(bookProblem(after)).toBeNull()
  })

  it('keeps no table for a place put back to the one above', () => {
    const own = withDefault(SEED_BOOK, { scope: 'workspace', linkId: 'w1' }, 'docs', 'screens')
    expect(ownTables(own)).toEqual([{ place: { scope: 'workspace', linkId: 'w1' }, table: { docs: 'screens' } }])
    expect(withDefault(own, { scope: 'workspace', linkId: 'w1' }, 'docs', null).workspaces).toEqual({})
  })
})

describe('which kind a review gets, nearest first', () => {
  let book: ReviewBook = addRecipe(SEED_BOOK, 'Security').book
  book = withDefault(book, { scope: 'workspace', linkId: 'w1' }, 'plumbing', 'screens')
  book = withDefault(book, { scope: 'project', linkId: 'p1' }, 'plumbing', 'security')
  const ask = { project: 'p1', workspace: 'w1', kind: 'plumbing' as const }
  const got = (a: Parameters<typeof recipeFor>[1]) => {
    const { recipe, from } = recipeFor(book, a)
    return [recipe.id, from]
  }

  it('the caller, the batch, the project, the workspace, everywhere', () => {
    expect(got({ ...ask, named: 'Screens', batch: 'council' })).toEqual(['screens', 'named'])
    expect(got({ ...ask, batch: 'council' })).toEqual(['council', 'batch'])
    expect(got(ask)).toEqual(['security', 'project'])
    expect(got({ ...ask, project: 'p2' })).toEqual(['screens', 'workspace'])
    expect(got({ kind: 'plumbing' })).toEqual(['council', 'defaults'])
    expect(got({ kind: 'screens' })).toEqual(['screens', 'defaults'])
  })

  it('passes over a name that matches nothing, and ends on the first kind', () => {
    expect(got({ ...ask, named: 'nope' })).toEqual(['security', 'project'])
    expect(recipeFor({ ...book, defaults: {} }, { kind: 'docs' }).from).toBe('first')
  })
})

describe('what an engine runs', () => {
  it('leaves out a seat that is off and counts All pass over the rest', () => {
    const saved = { ...withSeat(council, 3, { off: true }), all: true }
    const run = forEngine(saved)
    expect(run.seats.map((s) => s.model)).toEqual(['claude-opus-5-5', 'gpt-6.3-astra', 'muse-wonder-full-1.0'])
    expect(run.seats.every((s) => !('off' in s))).toBe(true)
    expect(run.pass.ranAtLeast).toBe(3)
    expect('all' in run).toBe(false)
    expect(onSeats(saved)).toHaveLength(3)
  })

  it("lays a master's three old numbers over the kind that applies", () => {
    const run = forEngine(council, { opus: 10, sol: 7, rounds: 3 })
    expect(run.seats.map((s) => s.passAt)).toEqual([10, 7, 7, 7])
    expect(run.rounds).toBe(3)
    expect(forEngine(council, null)).toEqual(COUNCIL)
    expect(forEngine(council, { opus: 10 }).seats.map((s) => s.passAt)).toEqual([10, 8, 8, 8])
  })
})

describe('a skip for one review', () => {
  it('names seats of the kind and leaves one in', () => {
    expect(skipsProblem(council, ['codex:gpt-6.3-astra'])).toBeNull()
    expect(skipsProblem(council, ['codex:gpt-9'])).toBe('codex:gpt-9 is not a reviewer of Council')
    expect(skipsProblem(council, council.seats.map((s) => `${s.provider}:${s.model}`))).toBe('A review needs one reviewer left in')
  })
})

describe('kind of work', () => {
  it('reads it from the subject', () => {
    expect(kindOfWork({ plan: true, paths: ['src/renderer/a.tsx'] })).toBe('plan')
    expect(kindOfWork({ paths: ['src/main/a.ts', 'src/renderer/src/a.tsx'] })).toBe('screens')
    expect(kindOfWork({ paths: ['ios/TempCode/A.swift'] })).toBe('screens')
    expect(kindOfWork({ paths: ['docs/a.md', 'docs/agents/b.md'] })).toBe('docs')
    expect(kindOfWork({ paths: ['docs/a.md', 'src/main/a.ts'] })).toBe('plumbing')
    expect(kindOfWork({})).toBe('plumbing')
  })
})
