import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CAPTURE_FACTS_MARKER, DRAFT_KEEP_MS, type AimDone, type AimMarkLine, type Capture } from '@shared/aim'
import { DraftStore } from './drafts'

let dir: string
let store: DraftStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aim-drafts-'))
  store = new DraftStore(join(dir, 'captures'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const mark = (over: Partial<AimMarkLine> = {}): AimMarkLine => ({ n: 1, kind: 'thing', frame: { x: 0, y: 0, w: 10, h: 10 }, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 }, what: 'button "Book a mooring"', source: 'ax', app: 'TextEdit', bundle: 'com.apple.TextEdit', window: 'Untitled', ...over })

function engineFiles(names: string[]): string[] {
  return names.map((name) => {
    const path = join(store.incoming, name)
    writeFileSync(path, `jpeg ${name}`)
    return path
  })
}

function done(over: Partial<AimDone> = {}): AimDone {
  const [picture, crop] = engineFiles(['aim-1-1.jpg', 'aim-1-1-1.jpg'])
  return { type: 'done', picture: { path: picture!, width: 920, height: 536, of: 'window' }, crops: [{ n: 1, path: crop!, width: 200, height: 80 }], marks: [mark()], timings: {}, ...over }
}

const keep = (d: AimDone, id = 'cap-one', at = 1_000): Capture => store.keep(d, { id, at, takenOn: 'This Mac', notes: { 1: 'Make it filled' } }) as Capture

describe('DraftStore', () => {
  it('moves the picture, its crops and the facts into one private folder', () => {
    const capture = keep(done())
    const folder = join(store.root, 'cap-one')
    expect(readdirSync(folder).sort()).toEqual(['capture.md', 'crop-1.jpg', 'draft.json', 'picture.jpg'])
    expect(readdirSync(store.incoming)).toEqual([])
    expect(capture.picture!.path).toBe(join(folder, 'picture.jpg'))
    expect(readFileSync(capture.textPath!, 'utf8').startsWith(CAPTURE_FACTS_MARKER)).toBe(true)
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    for (const name of readdirSync(folder)) expect(statSync(join(folder, name)).mode & 0o777).toBe(0o600)
    expect(store.get('cap-one')).toEqual(capture)
  })

  it('refuses a picture that is not a plain file of its own incoming folder', () => {
    const secret = join(dir, 'id_ed25519')
    writeFileSync(secret, 'PRIVATE KEY')
    expect(store.keep(done({ picture: { path: secret, width: 1, height: 1, of: 'window' } }), { id: 'cap-two', at: 0, takenOn: 'm' })).toBe('picture')
    const link = join(store.incoming, 'aim-9-9.jpg')
    symlinkSync(secret, link)
    expect(store.keep(done({ picture: { path: link, width: 1, height: 1, of: 'window' } }), { id: 'cap-three', at: 0, takenOn: 'm' })).toBe('picture')
    expect(store.keep(done({ picture: { path: join(store.incoming, '..', '..', 'id_ed25519'), width: 1, height: 1, of: 'window' } }), { id: 'cap-four', at: 0, takenOn: 'm' })).toBe('picture')
    expect(store.list()).toEqual([])
    expect(readFileSync(secret, 'utf8')).toBe('PRIVATE KEY')
  })

  it('makes no draft of a password app and deletes what the engine wrote', () => {
    const d = done({ marks: [], window: { app: '1Password', bundle: 'com.1password.1password', title: 'Vault', text: 'secret', thin: false } })
    expect(store.keep(d, { id: 'cap-pw', at: 0, takenOn: 'm' })).toBe('refused-app')
    expect(readdirSync(store.incoming)).toEqual([])
    expect(existsSync(join(store.root, 'cap-pw'))).toBe(false)
  })

  it("keeps a whole window's text as a file beside the picture, with no marker", () => {
    const capture = store.keep(done({ marks: [], crops: [], window: { app: 'TextEdit', bundle: 'com.apple.TextEdit', title: 'Untitled', text: 'the body', thin: false } }), { id: 'cap-win', at: 0, takenOn: 'm' }) as Capture
    const text = readFileSync(capture.textPath!, 'utf8')
    expect(text.startsWith('# TextEdit — Untitled')).toBe(true)
    expect(text).toContain('the body')
  })

  it("writes no window text beside marks, though the engine sent one", () => {
    keep(done({ window: { app: 'TextEdit', bundle: 'com.apple.TextEdit', title: 'Untitled', text: 'every word of the window', thin: false } }))
    const folder = join(store.root, 'cap-one')
    for (const name of readdirSync(folder)) expect(readFileSync(join(folder, name), 'utf8')).not.toContain('every word of the window')
  })

  it('writes his later words and his pick into the record and the facts', () => {
    keep(done())
    const patched = store.patch('cap-one', { notes: { 1: 'Outline it instead' }, target: { kind: 'thread', environmentId: 'box', sessionId: 's1', title: 'Tide chart' } })!
    expect(patched.marks[0]!.note).toBe('Outline it instead')
    expect(readFileSync(patched.textPath!, 'utf8')).toContain('Outline it instead')
    expect(store.get('cap-one')!.target).toEqual({ kind: 'thread', environmentId: 'box', sessionId: 's1', title: 'Tide chart' })
  })

  it("deletes this computer's pictures once the thread's host holds them, and keeps where it went", () => {
    keep(done())
    const sent = store.sent('cap-one', { environmentId: 'box', sessionId: 's1', seq: 42, at: 2_000 })!
    expect(readdirSync(join(store.root, 'cap-one'))).toEqual(['draft.json'])
    expect(sent.picture).toBeUndefined()
    expect(sent.textPath).toBeUndefined()
    expect(sent.sent).toEqual({ environmentId: 'box', sessionId: 's1', seq: 42, at: 2_000 })
    expect(store.list().map((c) => c.id)).toEqual(['cap-one'])
  })

  it('sweeps a draft after seven days, sent or not, and whatever a dead aim left', () => {
    keep(done(), 'cap-old', 1_000)
    keep(done(), 'cap-new', 1_000 + DRAFT_KEEP_MS - 1)
    engineFiles(['aim-7-7.jpg'])
    mkdirSync(join(store.root, 'broken'))
    expect(store.sweep(1_000 + DRAFT_KEEP_MS + 1)).toBe(1)
    expect(readdirSync(store.root).sort()).toEqual(['broken', 'cap-new', 'incoming'])
    expect(readdirSync(store.incoming)).toEqual([])
  })

  it('sweeps old drafts at each keep, and keeps the picture it is keeping', () => {
    keep(done(), 'cap-old', 1_000)
    const fresh = keep(done(), 'cap-new', 1_000 + DRAFT_KEEP_MS + 1)
    expect(readdirSync(store.root).sort()).toEqual(['cap-new', 'incoming'])
    expect(existsSync(fresh.picture!.path)).toBe(true)
  })

  it("names a draft's own file and nothing outside the drafts", () => {
    const capture = keep(done())
    expect(store.own(capture.picture!.path)).toBe(realpathSync(capture.picture!.path))
    writeFileSync(join(dir, 'outside.jpg'), 'x')
    symlinkSync(join(dir, 'outside.jpg'), join(store.root, 'cap-one', 'link.jpg'))
    expect(store.own(join(store.root, 'cap-one', 'link.jpg'))).toBeNull()
    expect(store.own('/etc/hosts')).toBeNull()
    expect(store.own(join(store.root, 'cap-one'))).toBeNull()
  })

  it('moves an instant shot out to where an appshot lives, only if it is its own', () => {
    const out = join(dir, 'shot.jpg')
    expect(store.moveOut(done(), out)).toBe(true)
    expect(readFileSync(out, 'utf8')).toBe('jpeg aim-1-1.jpg')
    expect(readdirSync(store.incoming)).toEqual([])
    expect(store.moveOut(done({ picture: { path: join(dir, 'nope.jpg'), width: 1, height: 1, of: 'window' } }), join(dir, 'other.jpg'))).toBe(false)
  })

  it('takes no id that could leave its folder', () => {
    expect(() => store.get('../x')).not.toThrow()
    expect(store.get('../x')).toBeNull()
    expect(() => store.drop('incoming')).toThrow()
  })
})
