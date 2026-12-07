import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NEVER_AUTO_KINDS } from '@shared/work'
import { fileActStays } from '@shared/work/leaves'

/**
 * Which kinds may ever go with no card (docs/agents/work-outbox.md "Only what leaves him"). A kind says so with
 * `ActKindDef.stays`; this holds the list to the one that was decided, so a send, a post, a share, a publish, a form,
 * an agent's words in a shared file and every other kind keep his press until someone changes this list on purpose.
 */
const WORK = join(__dirname, '..')
const MAY_STAY = ['files/tools.ts']

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'proof' ? [] : sources(path)
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []
  })
}

describe('the kinds only his own press releases', () => {
  it('are the ones the question counts out (NEVER_AUTO_KINDS): each kind that says neverAuto is listed, and no other', () => {
    const saying = sources(WORK)
      .map((path) => readFileSync(path, 'utf8'))
      .filter((text) => /^\s*neverAuto: true/m.test(text))
      .flatMap((text) => [...text.matchAll(/^\s*kind: '([a-z.A-Z]+)',/gm)].map((m) => m[1]!))
    expect([...new Set(saying)].sort()).toEqual([...NEVER_AUTO_KINDS].sort())
  })
})

describe('the kinds that may go with no card', () => {
  it('are the file act alone', () => {
    // A kind's definition gives the property a function, on a line of its own or among others: `stays: (p) =>`, `stays(p) {`.
    const defining = sources(WORK)
      .filter((path) => /(^|[{,])\s*stays\s*(:\s*(\(|[A-Za-z_$][\w$]*\s*(=>|[,}\n]))|\([^)]*\)\s*\{)/m.test(readFileSync(path, 'utf8')))
      .map((path) => relative(WORK, path))
    expect(defining.sort()).toEqual(MAY_STAY)
  })

  it('and a file act that deletes, makes a file or takes one from the others never does', () => {
    const base = { request: { refs: [{ at: 'file', host: 'box', path: '/lib/a' }], to: { at: 'file', host: 'box', path: '/lib/b' } }, things: [{ shared: true }], into: { shared: true }, oneAudience: true }
    expect(fileActStays({ ...base, verb: 'trash' })).toBe(false)
    expect(fileActStays({ ...base, verb: 'move', noBin: 'R:' })).toBe(false)
    expect(fileActStays({ ...base, verb: 'make', request: { ...base.request, kind: 'text' } })).toBe(false)
    expect(fileActStays({ ...base, verb: 'move', into: { shared: false } })).toBe(false)
    expect(fileActStays({ ...base, verb: 'move', oneAudience: false })).toBe(false)
    expect(fileActStays({ ...base, verb: 'move' })).toBe(true)
  })
})
