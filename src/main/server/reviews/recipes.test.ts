import { describe, expect, it } from 'vitest'
import { LOCAL_PRINCIPAL, requiredCapability, type Capability, type Principal } from '@shared/capabilities'
import { OWN_ALLOWED } from '@shared/ownCaps'
import { SEED_BOOK, withRecipe, withSeat } from '@shared/reviewBook'
import { RECIPE_NOT_HIM, bookRefusal, bookState, recipePressRefusal } from './recipes'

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
    expect(bookState(null, null)).toEqual({ book: SEED_BOOK, overridden: false })
    expect(bookState(SEED_BOOK, { name: 'box', online: false })).toEqual({ book: SEED_BOOK, overridden: true, home: { name: 'box', online: false } })
  })
})

describe("the engine's doors onto his book", () => {
  const place = { project: 'pl_set', workspace: 'wl_temp', batch: null as string | null }
  it("runs today's two until he saves a book, and the kind each kind of work gets", async () => {
    const { bookForEngine } = await import('./recipes')
    const doors = bookForEngine(() => null, () => place)
    expect(doors.recipes().map((r) => r.id)).toEqual(['council', 'screens'])
    expect(doors.recipeFor({}, 'screens')).toBe('screens')
    expect(doors.recipeFor({}, 'plumbing')).toBe('council')
  })

  it("reads his book: a seat that is off never runs, a project's own kind and the batch's named kind win", async () => {
    const { bookForEngine } = await import('./recipes')
    const { withDefault } = await import('@shared/reviewBook')
    let book = withRecipe(SEED_BOOK, withSeat(SEED_BOOK.recipes[0]!, 3, { off: true }))
    book = withDefault(book, { scope: 'project', linkId: 'pl_set' }, 'plumbing', 'screens')
    const doors = bookForEngine(() => book, (t: { batch: string | null }) => ({ ...place, batch: t.batch }))
    expect(doors.recipes()[0]!.seats.map((s) => s.model)).toEqual(['claude-opus-5-5', 'gpt-6.3-astra', 'muse-wonder-full-1.0'])
    expect(doors.recipeFor({ batch: null }, 'plumbing')).toBe('screens')
    expect(doors.recipeFor({ batch: 'Council' }, 'plumbing')).toBe('council')
  })
})
