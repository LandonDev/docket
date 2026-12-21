import { describe, expect, it } from 'vitest'
import { LOCAL_PRINCIPAL, requiredCapability, type Capability, type Principal } from '@shared/capabilities'
import { OWN_ALLOWED } from '@shared/ownCaps'
import { SEED_BOOK, withDefault, withRecipe, withSeat } from '@shared/reviewBook'
import { roundVerdict, type Recipe } from '@shared/reviewRecipe'
import type { ReviewRule } from '@shared/standingRules'
import { RECIPE_NOT_HIM, bookForEngine, bookRefusal, bookState, recipePressRefusal } from './recipes'

const key = (caps: Capability[], more: Partial<Principal & { kind: 'remote' }> = {}): Principal => ({ kind: 'remote', keyId: 'k1', name: 'a key', audience: 'client', caps, ...more })
const mac = { desktop: true, peer: false }
const box = { desktop: false, peer: false }

describe('who saves a kind of review', () => {
  it('his window, on a computer with his desktop', () => {
    expect(recipePressRefusal({ kind: 'local', ownWindow: true }, mac)).toBeNull()
  })

  it("never a thread's shell, a script, or anything on the box's own socket", () => {
    expect(recipePressRefusal({ kind: 'local', thread: 's1' }, mac)).toBe(RECIPE_NOT_HIM)
    expect(recipePressRefusal({ kind: 'local' }, mac)).toBe(RECIPE_NOT_HIM)
    expect(recipePressRefusal(LOCAL_PRINCIPAL, mac)).toBe(RECIPE_NOT_HIM)
    expect(recipePressRefusal({ kind: 'local' }, box)).toBe(RECIPE_NOT_HIM)
    expect(recipePressRefusal({ kind: 'local', thread: 's1' }, box)).toBe(RECIPE_NOT_HIM)
    expect(recipePressRefusal({ kind: 'local', ownWindow: true }, box)).toBe(RECIPE_NOT_HIM)
    // A local socket is never a computer's link, whatever it registered as.
    expect(recipePressRefusal({ kind: 'local', thread: 's1' }, { desktop: false, peer: true })).toBe(RECIPE_NOT_HIM)
  })

  it('his phone or browser: a client key that may approve; never a key of the MCP facade or one waiting for Allow', () => {
    expect(recipePressRefusal(key(['read', 'operate', 'approve', 'admin']), box)).toBeNull()
    expect(recipePressRefusal(key(['read', 'operate', 'admin']), box)).toBeNull()
    expect(recipePressRefusal(key(['read', 'operate']), box)).toBe(RECIPE_NOT_HIM)
    expect(recipePressRefusal(key(['read', 'operate', 'approve', 'admin'], { audience: 'mcp' }), box)).toBe(RECIPE_NOT_HIM)
    expect(recipePressRefusal(key(['read', 'operate', 'approve', 'admin', 'pending']), box)).toBe(RECIPE_NOT_HIM)
  })

  it("his own computer's link, carrying the press its window made, and no link of the MCP facade", () => {
    expect(recipePressRefusal(key(['read', 'operate']), { desktop: false, peer: true })).toBeNull()
    expect(recipePressRefusal(key(['admin'], { audience: 'mcp' }), { desktop: false, peer: true })).toBe(RECIPE_NOT_HIM)
    expect(recipePressRefusal(key(['admin', 'pending']), { desktop: false, peer: true })).toBe(RECIPE_NOT_HIM)
  })

  it('asks admin of a key first, which a computer of his own holds for this verb', () => {
    expect(requiredCapability({ method: 'reviewRecipes.set', params: { book: null } } as never)).toBe('admin')
    expect(requiredCapability({ method: 'reviewRecipes.get', params: {} } as never)).toBe('read')
    expect(OWN_ALLOWED.has('reviewRecipes.set')).toBe(true)
  })
})

describe('the book a host takes and answers', () => {
  it('refuses a book that breaks a rule and takes a clear', () => {
    expect(bookRefusal(withRecipe(SEED_BOOK, withSeat(SEED_BOOK.recipes[0]!, 0, { effort: 'medium' })))).toBe('refused: A reviewer runs at High or above')
    expect(bookRefusal(SEED_BOOK)).toBeNull()
    expect(bookRefusal(null)).toBeNull()
  })

  it("answers today's ways until he saves a book, and where it lives", () => {
    expect(bookState(null, null)).toEqual({ book: SEED_BOOK, overridden: false, mayChange: true })
    expect(bookState(SEED_BOOK, { name: 'box', online: false }, false)).toEqual({ book: SEED_BOOK, overridden: true, mayChange: false, home: { name: 'box', online: false } })
  })
})

describe("the engine's doors onto his book", () => {
  const place = { project: 'pl_set', workspace: 'wl_temp', batch: null as string | null, rule: null as ReviewRule | null }
  it("runs today's two until he saves a book, and the kind each kind of work gets", async () => {
    const doors = bookForEngine(() => null, () => place)
    expect(doors.recipes().map((r) => r.id)).toEqual(['council', 'screens'])
    expect(doors.runRecipe({}, 'screens', null)).toMatchObject({ id: 'screens' })
    expect(doors.runRecipe({}, 'plumbing', null)).toMatchObject({ id: 'council' })
  })

  it("reads his book: a seat that is off never runs, a project's own kind and the batch's named kind win", async () => {
    let book = withRecipe(SEED_BOOK, withSeat(SEED_BOOK.recipes[0]!, 3, { off: true }))
    book = withDefault(book, { scope: 'project', linkId: 'pl_set' }, 'plumbing', 'screens')
    const doors = bookForEngine(() => book, (t: { batch: string | null }) => ({ ...place, batch: t.batch }))
    expect(doors.recipes()[0]!.seats.map((s) => s.model)).toEqual(['claude-opus-5-6', 'gpt-6.3-astra', 'muse-wonder-full-1.0'])
    expect(doors.runRecipe({ batch: null }, 'plumbing', null)).toMatchObject({ id: 'screens' })
    expect(doors.runRecipe({ batch: 'Council' }, 'plumbing', null)).toMatchObject({ id: 'council' })
    expect(doors.runRecipe({ batch: null }, 'plumbing', 'Nope')).toBe('refused: no kind of review named Nope. Kinds here: Council, Screens.')
  })

  it("lays a batch's own review bar over the kind: only Opus's mark decides at {opus 9, sol 0}, and round 3 is the last", async () => {
    const doors = bookForEngine(() => null, () => ({ ...place, rule: { opus: 9, sol: 0, rounds: 3 } }))
    const run = doors.runRecipe({}, 'plumbing', null) as Recipe
    expect(run.seats.map((s) => [s.model, s.passAt])).toEqual([
      ['claude-opus-5-6', 9],
      ['gpt-6.3-astra', 0],
      ['muse-wonder-full-1.0', 0],
      ['gemini-4-neon', 0]
    ])
    expect(run.rounds).toBe(3)
    // Astra at 7 no longer fails the round; Opus at 8 still does.
    const seats = (opus: number) => [
      { state: 'scored', score: opus, passAt: 9 },
      { state: 'scored', score: 7, passAt: 0 }
    ]
    expect(roundVerdict(run, seats(9), 0)).toBe('pass')
    expect(roundVerdict(run, seats(8), 0)).toBe('not-yet')
  })

  it("refuses a review in a batch whose own rules say 0 rounds, and lays nothing when no master set a bar", async () => {
    const off = bookForEngine(() => null, () => ({ ...place, rule: { opus: 9, sol: 8, rounds: 0 } }))
    expect(off.runRecipe({}, 'plumbing', null)).toBe("refused: this batch's rules skip reviews (0 rounds); its master sets them with batch_rules.")
    const book = withRecipe(SEED_BOOK, withSeat(SEED_BOOK.recipes[0]!, 1, { passAt: 6 }))
    const left = bookForEngine(() => book, () => place).runRecipe({}, 'plumbing', null) as Recipe
    expect(left.seats[1]!.passAt).toBe(6)
    expect(left.rounds).toBeNull()
  })
})

describe('a save never writes over another computer change', () => {
  it('lands on the revision it was read at, and moves the revision on', async () => {
    const { staleRefusal, nextRevision, STALE_BOOK } = await import('./recipes')
    const kept = { ...SEED_BOOK, rev: 4 }
    expect(staleRefusal(kept, { ...kept })).toBeNull()
    expect(nextRevision(kept, { ...kept })!.rev).toBe(5)
    // Read at 3, the book is at 4 now: refused in his words, nothing written.
    expect(staleRefusal(kept, { ...kept, rev: 3 })).toBe(STALE_BOOK)
    expect(STALE_BOOK).toBe('refused: Kinds of review changed on another computer since you opened them. They show as they stand now.')
    // A first book and a clear always land.
    expect(staleRefusal(null, { ...SEED_BOOK, rev: 9 })).toBeNull()
    expect(nextRevision(null, { ...SEED_BOOK, rev: 9 })!.rev).toBe(10)
    expect(staleRefusal(kept, null)).toBeNull()
  })
})

describe('a removed kind of review is a save like any other', () => {
  it('keeps the revision it was read at, so the host checks it and moves it on', async () => {
    const { removeRecipe } = await import('@shared/reviewBook')
    const { staleRefusal, nextRevision } = await import('./recipes')
    const kept = { ...SEED_BOOK, rev: 6 }
    const removed = removeRecipe(kept, 'screens')
    expect(removed.rev).toBe(6)
    expect(removed.recipes.map((r) => r.id)).toEqual(['council'])
    expect(staleRefusal(kept, removed)).toBeNull()
    expect(nextRevision(kept, removed)!.rev).toBe(7)
    // Read at an older revision, the removal is refused like any other save.
    expect(staleRefusal({ ...kept, rev: 7 }, removed)).not.toBeNull()
  })
})
