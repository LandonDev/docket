import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerStream } from '@shared/servers/service'
import type { StreamFrame } from '@shared/servers/wire'
import { writeTar, type Entry, type Item } from '../../servers/files/tar'
import { rightsOf, takeFolder } from './folders'

/** A disk that takes `A` and `a` for one name, as a Mac's is: every path the host makes of an entry is in small letters. */
const disk = vi.hoisted(() => ({ blind: false }))
vi.mock('node:path', async (load) => {
  const real = await load<typeof import('node:path')>()
  return { ...real, join: (first: string, ...rest: string[]) => real.join(first, ...(disk.blind ? rest.map((r) => r.toLowerCase()) : rest)) }
})

/** What a hostile server sends for a folder, taken by the host as it takes any. */
async function take(real: string, list: (Partial<Entry> & { path: string; text?: string })[]): Promise<void> {
  const items = async function* (): AsyncGenerator<Item> {
    for (const { text = '', ...e } of list) yield { entry: { kind: 'file', size: text.length, mode: 0o644, modifiedAt: 1000, ...e }, body: (async function* () { if (text) yield Buffer.from(text) })() }
  }
  let hear: ((f: StreamFrame) => void) | null = null
  const stream: ServerStream = { kind: 'file', send: () => true, onFrame: (fn) => void (hear = fn), onDrain: () => {}, onClose: () => {}, close: () => {} }
  const taking = takeFolder(real, `${real}.part`, stream, { replace: false, judge: { root: () => real, entry: () => {} } })
  taking.catch(() => {})
  const send = await vi.waitUntil(() => hear)
  let offset = 0
  for await (const bytes of writeTar(items())) {
    send({ type: 'data', offset, bytes })
    offset += bytes.length
  }
  send({ type: 'end', end: { code: 0, error: null, words: null } })
  await taking
}

it('gives what comes from a Windows disk rights a server can use, and no others', () => {
  // what Node says of any folder and any file there
  expect([rightsOf(true, 0o40666, true), rightsOf(false, 0o100666, true)]).toEqual([0o755, 0o644])
  expect([rightsOf(true, 0o40750, false), rightsOf(false, 0o100600, false)]).toEqual([0o750, 0o600])
})

describe('a folder a server sends', () => {
  let dir: string
  let his: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'docket-take-'))
    his = join(dir, 'his')
    mkdirSync(his, { mode: 0o700 })
    writeFileSync(join(his, 'keep'), 'his')
  })
  afterEach(() => {
    disk.blind = false
    rmSync(dir, { recursive: true, force: true })
  })
  const untouched = (): void => {
    expect(readdirSync(his)).toEqual(['keep'])
    expect(readFileSync(join(his, 'keep'), 'utf8')).toBe('his')
    expect(lstatSync(his).mode & 0o777).toBe(0o700)
  }

  it('lands whole, its links with it', async () => {
    await take(join(dir, 'got'), [{ path: 'a', kind: 'folder', mode: 0o755 }, { path: 'a/x', text: 'x' }, { path: 'to', kind: 'link', target: his }])
    expect(readdirSync(join(dir, 'got')).sort()).toEqual(['a', 'to'])
    untouched()
  })

  it('writes nothing outside through two names that are one on this disk, and changes the rights of nothing there', async () => {
    disk.blind = true
    const kinds: Parameters<typeof take>[1][] = [
      // `A` would take the place of `a`; then `a/keep` is taken away and made again in his folder
      [{ path: 'a/x', text: 'x' }, { path: 'A', kind: 'link', target: his }, { path: 'a/keep', kind: 'link', target: '/dev/null' }],
      // the rights of `a` are set last
      [{ path: 'a', kind: 'folder', mode: 0o777 }, { path: 'A', kind: 'link', target: his }]
    ]
    for (const [i, list] of kinds.entries()) {
      await expect(take(join(dir, `got${i}`), list)).rejects.toThrow(/two names in the folder are one/)
      untouched()
    }
  })

  it('loses no file to another whose name is the same on this disk, and says so', async () => {
    disk.blind = true
    const twice: Parameters<typeof take>[1][] = [
      [{ path: 'README', text: 'big' }, { path: 'readme', text: 'small' }],
      [{ path: 'x', text: 'x' }, { path: 'X', kind: 'link', target: 'elsewhere' }],
      [{ path: 'x', text: 'x' }, { path: 'y', kind: 'hard', target: 'x' }, { path: 'Y', text: 'other' }]
    ]
    for (const [i, list] of twice.entries()) {
      await expect(take(join(dir, `got${i}`), list)).rejects.toThrow(/two names in the folder are one/)
      expect(existsSync(join(dir, `got${i}`))).toBe(false)
    }
  })

  it('nor on a second try, when the first of the two lies there already', async () => {
    disk.blind = true
    mkdirSync(join(dir, 'got.part'))
    writeFileSync(join(dir, 'got.part', 'readme'), 'one')
    await expect(take(join(dir, 'got'), [{ path: 'README', text: 'two' }])).rejects.toThrow(/two names in the folder are one/)
    expect(readFileSync(join(dir, 'got.part', 'readme'), 'utf8')).toBe('one')
  })

  it('writes a file of an earlier pass again', async () => {
    mkdirSync(join(dir, 'got.part'))
    writeFileSync(join(dir, 'got.part', 'x'), 'ha')
    await take(join(dir, 'got'), [{ path: 'x', text: 'half' }])
    expect(readFileSync(join(dir, 'got', 'x'), 'utf8')).toBe('half')
  })
})
