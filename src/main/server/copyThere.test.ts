import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { COPY_LIMIT, PIECE_BYTES } from '@shared/copyThere'
import { ReceivedCopies, STALE_MS, OPEN_MAX, copyHeldHere, readPiece } from './copyThere'

let root: string
let home: string
let dataDir: string
let clock: number
const make = (): ReceivedCopies => new ReceivedCopies({ home, dataDir, now: () => clock })
const b64 = (s: string | Buffer): string => Buffer.from(s).toString('base64')
const plain = { hold: false, from: 'env_mini' }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'copy-there-'))
  home = join(root, 'home')
  dataDir = join(root, 'data')
  clock = 1_000
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('a copy from another of his computers (N6)', () => {
  it('lands in ~/Docket/Received once its last piece is in, under a free name', () => {
    const copies = make()
    expect(copies.piece({ copy: 'copy-0001', name: 'report.txt', size: 10, offset: 0, data: b64('hello ') }, plain)).toEqual({ done: false })
    const done = copies.piece({ copy: 'copy-0001', name: 'report.txt', size: 10, offset: 6, data: b64('team') }, plain)
    expect(done).toEqual({ done: true, path: join(home, 'Docket', 'Received', 'report.txt') })
    expect(readFileSync(join(home, 'Docket', 'Received', 'report.txt'), 'utf8')).toBe('hello team')
    const again = copies.piece({ copy: 'copy-0002', name: 'report.txt', size: 2, offset: 0, data: b64('hi') }, plain)
    expect(again).toEqual({ done: true, path: join(home, 'Docket', 'Received', 'report 2.txt') })
  })

  it('takes only the name, never a path the sender spells', () => {
    const done = make().piece({ copy: 'copy-0003', name: '../../.ssh/authorized_keys', size: 1, offset: 0, data: b64('x') }, plain)
    expect(done).toEqual({ done: true, path: join(home, 'Docket', 'Received', 'authorized_keys') })
  })

  it('refuses a piece out of order, past its size, too large, or of a copy it lost', () => {
    const copies = make()
    expect(() => copies.piece({ copy: 'copy-0004', name: 'a', size: 4, offset: 2, data: b64('ab') }, plain)).toThrow('That copy stopped here; send it again.')
    copies.piece({ copy: 'copy-0004', name: 'a', size: 4, offset: 0, data: b64('ab') }, plain)
    expect(() => copies.piece({ copy: 'copy-0004', name: 'a', size: 4, offset: 3, data: b64('c') }, plain)).toThrow('out of order')
    copies.piece({ copy: 'copy-0005', name: 'a', size: 2, offset: 0, data: b64('a') }, plain)
    expect(() => copies.piece({ copy: 'copy-0005', name: 'a', size: 2, offset: 1, data: b64('bc') }, plain)).toThrow('larger than it said')
    expect(() => copies.piece({ copy: 'copy-0006', name: 'a', size: COPY_LIMIT + 1, offset: 0, data: '' }, plain)).toThrow('up to 64 MB')
    expect(() => copies.piece({ copy: 'copy-0007', name: 'a', size: PIECE_BYTES + 1, offset: 0, data: b64(Buffer.alloc(PIECE_BYTES + 1)) }, plain)).toThrow('too large')
    expect(existsSync(join(home, 'Docket', 'Received', 'a'))).toBe(false)
  })

  it('drops a copy that stopped sending, and caps the copies under way', () => {
    const copies = make()
    copies.piece({ copy: 'copy-0008', name: 'a', size: 4, offset: 0, data: b64('ab') }, plain)
    clock += STALE_MS + 1
    expect(() => copies.piece({ copy: 'copy-0008', name: 'a', size: 4, offset: 2, data: b64('cd') }, plain)).toThrow('That copy stopped here')
    for (let i = 0; i < OPEN_MAX; i++) copies.piece({ copy: `copy-busy-${i}`, name: 'a', size: 4, offset: 0, data: b64('a') }, plain)
    expect(() => copies.piece({ copy: 'copy-0009', name: 'a', size: 4, offset: 0, data: b64('a') }, plain)).toThrow('Too many copies')
  })

  it('waits on the giver for his press: Keep lands it, Discard removes it, and the windows hear each change', () => {
    const copies = make()
    const heard: number[] = []
    copies.onChange((held) => heard.push(held.length))
    const held = copies.piece({ copy: 'copy-0010', name: 'deck.pdf', size: 3, offset: 0, data: b64('pdf') }, { hold: true, from: 'env_mini' })
    expect(held).toEqual({ done: true, held: true })
    expect(existsSync(join(home, 'Docket', 'Received', 'deck.pdf'))).toBe(false)
    copies.piece({ copy: 'copy-0011', name: 'notes.md', size: 1, offset: 0, data: b64('n') }, { hold: true, from: 'env_mini' })
    // held across a restart
    const again = make()
    expect(again.held()).toEqual([
      { id: 'copy-0010', name: 'deck.pdf', size: 3, from: 'env_mini', at: 1_000 },
      { id: 'copy-0011', name: 'notes.md', size: 1, from: 'env_mini', at: 1_000 }
    ])
    expect(copies.decide('copy-0010', true)).toEqual({ path: join(home, 'Docket', 'Received', 'deck.pdf') })
    expect(readFileSync(join(home, 'Docket', 'Received', 'deck.pdf'), 'utf8')).toBe('pdf')
    expect(copies.decide('copy-0011', false)).toEqual({ path: null })
    expect(existsSync(join(home, 'Docket', 'Received', 'notes.md'))).toBe(false)
    expect(copies.held()).toEqual([])
    expect(heard).toEqual([1, 2, 1, 0])
    expect(() => copies.decide('copy-0011', true)).toThrow('no longer waiting')
  })

  it('lets ui.open show a file inside Received alone', () => {
    const copies = make()
    const { path } = copies.piece({ copy: 'copy-0012', name: 'a.txt', size: 1, offset: 0, data: b64('a') }, plain) as { path: string }
    expect(copies.openable(path)).toBe(path)
    const outside = join(home, 'secret.txt')
    writeFileSync(outside, 's')
    expect(copies.openable(outside)).toBeNull()
    expect(copies.openable(join(home, 'Docket', 'Received', '..', '..', 'secret.txt'))).toBeNull()
    symlinkSync(outside, join(home, 'Docket', 'Received', 'link.txt'))
    expect(copies.openable(join(home, 'Docket', 'Received', 'link.txt'))).toBeNull()
    mkdirSync(join(home, 'Docket', 'Received', 'folder'))
    expect(copies.openable(join(home, 'Docket', 'Received', 'folder'))).toBeNull()
    expect(copies.openable(join(home, 'Docket', 'Received'))).toBeNull()
  })
})

describe("a copy's read on the sending computer", () => {
  it('reads a file in pieces with its whole size', async () => {
    const file = join(root, 'f.bin')
    writeFileSync(file, 'abcdef')
    expect(await readPiece(file, 0, 4)).toEqual({ data: b64('abcd'), size: 6 })
    expect(await readPiece(file, 4, 4)).toEqual({ data: b64('ef'), size: 6 })
    await expect(readPiece(root, 0, 4)).rejects.toThrow()
  })
})

describe('which copies wait for his press', () => {
  it('holds one on the giver from a relayed lane alone', () => {
    expect(copyHeldHere({ remote: true, relayed: true, here: 'giver' })).toBe(true)
    expect(copyHeldHere({ remote: true, relayed: true, here: 'own' })).toBe(false)
    // his window straight onto the box, and this computer's own window
    expect(copyHeldHere({ remote: true, relayed: false, here: 'giver' })).toBe(false)
    expect(copyHeldHere({ remote: false, relayed: false, here: 'giver' })).toBe(false)
  })
})
