import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseAimLine, SECURE_WHAT, type AimDone, type AimIn, type AimOut, type AimTarget } from '@shared/aim'
import { DraftStore } from './drafts'
import { AimSession, DONE_WAIT_MS, type SheetState } from './session'

let dir: string
let store: DraftStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aim-session-'))
  store = new DraftStore(join(dir, 'captures'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** The engine's lines as recorded (fixtures/two-marks.jsonl), its pictures written where the lines name them. */
function recorded(): AimOut[] {
  const text = readFileSync(join(__dirname, 'fixtures/two-marks.jsonl'), 'utf8').replaceAll('$OUT', store.incoming)
  const lines = text.split('\n').filter(Boolean).map((l) => parseAimLine(l)!)
  for (const line of lines) if (line.type === 'done') for (const path of [line.picture.path, ...line.crops.map((c) => c.path)]) writeFileSync(path, 'jpeg')
  return lines
}

const TARGET: AimTarget = { kind: 'thread', environmentId: 'box', sessionId: 's1', title: 'Tide chart' }

function rig(onDouble: 'aim' | 'shot' = 'aim', preview?: (path: string) => string | null) {
  const written: AimIn[] = []
  const sheet: string[] = []
  const pushed: SheetState[] = []
  const shots: AimDone[] = []
  const remembered: string[] = []
  const logs: string[] = []
  const timers: { fn: () => void; ms: number }[] = []
  let ids = 0
  const session = new AimSession({
    write: (input) => {
      written.push(input)
      return true
    },
    drafts: store,
    now: () => 5_000,
    newId: () => `cap-${(ids += 1)}`,
    takenOn: () => 'This Mac',
    onDouble: () => onDouble,
    sheet: { show: (marks) => void sheet.push(`show:${marks.length}`), showInactive: () => void sheet.push('showInactive'), hide: () => void sheet.push('hide'), push: (state) => void pushed.push(state) },
    shot: (done) => void shots.push(done),
    remember: (capture, target) => void remembered.push(`${capture.id}>${target.kind}`),
    log: (line) => void logs.push(line),
    setTimeout: (fn, ms) => void timers.push({ fn, ms }),
    ...(preview ? { preview } : {})
  })
  return { session, written, sheet, pushed, shots, remembered, logs, timers }
}

const until = (lines: AimOut[], type: AimOut['type']): AimOut[] => lines.slice(0, lines.findIndex((l) => l.type === type))
const doneOf = (lines: AimOut[]): AimDone => lines.find((l): l is AimDone => l.type === 'done')!

describe('AimSession on recorded engine lines', () => {
  it('lists each mark as it lands, shows the sheet at the first, and follows a removal', () => {
    const r = rig()
    const lines = recorded()
    for (const line of until(lines, 'unmark')) r.session.line(line)
    expect(r.sheet).toEqual(['hide', 'show:1', 'show:1', 'show:2', 'show:3'])
    expect(r.session.state().marks).toEqual([
      { n: 1, kind: 'thing', what: 'button "Book a mooring"' },
      { n: 2, kind: 'area', what: 'area 240 × 96 at 620, 402 · picture only' },
      { n: 3, kind: 'thing', what: SECURE_WHAT }
    ])
    r.session.line(lines.find((l) => l.type === 'unmark')!)
    expect(r.pushed.at(-1)).toMatchObject({ phase: 'aiming', moved: [[3, 2]] })
    expect(r.session.state().marks.map((m) => `${m.n} ${m.what}`)).toEqual(['1 button "Book a mooring"', `2 ${SECURE_WHAT}`])
    // the renumbering is told once
    expect(r.session.state().moved).toBeUndefined()
  })

  it('sends nothing by itself: a finished aim is a draft on the sheet, waiting for his Send', () => {
    const r = rig()
    for (const line of recorded()) r.session.line(line)
    expect(r.written).toEqual([])
    expect(r.session.state()).toMatchObject({ phase: 'ready', captureId: 'cap-1' })
    expect(r.sheet.at(-1)).toBe('show:2')
    const [draft] = store.list()
    expect(draft!.sent).toBeUndefined()
    expect(draft!.target).toBeUndefined()
    expect(r.remembered).toEqual([])
  })

  it('on his Send closes the aim, hides at once, and hands over the draft with his words and his pick', async () => {
    const r = rig()
    const lines = recorded()
    for (const line of until(lines, 'done')) r.session.line(line)
    const answer = r.session.send({ notes: { 1: 'Make it filled', 2: 'Never show this' }, target: TARGET })
    expect(r.written).toEqual([{ type: 'end', send: true }])
    expect(r.sheet.at(-1)).toBe('hide')
    expect(r.session.state().phase).toBe('sending')
    r.session.line(doneOf(lines))
    const got = await answer
    expect(got.ok).toBe(true)
    if (!got.ok) return
    expect(got.capture.marks.map((m) => m.note)).toEqual(['Make it filled', 'Never show this'])
    expect(got.capture.target).toEqual(TARGET)
    expect(got.capture.picture!.path.startsWith(join(store.root, 'cap-1'))).toBe(true)
    // the sheet stays hidden while the page uploads
    expect(r.sheet.at(-1)).toBe('hide')
  })

  it('keeps of a secure field only that it is one, in the draft and the facts', async () => {
    const r = rig()
    for (const line of recorded()) r.session.line(line)
    const folder = join(store.root, 'cap-1')
    const facts = readFileSync(join(folder, 'capture.md'), 'utf8')
    expect(facts).toContain(`| 2 | ${SECURE_WHAT} |`)
    expect(store.get('cap-1')!.marks[1]!.source).toEqual({ via: 'ax', app: 'TextEdit', bundle: 'com.apple.TextEdit' })
  })

  it('deletes the pictures and remembers his pick once the host took it', async () => {
    const r = rig()
    for (const line of recorded()) r.session.line(line)
    await r.session.send({ notes: { 1: 'Make it filled' }, target: TARGET })
    r.session.sent('cap-1', { environmentId: 'box', sessionId: 's1', seq: 7 }, TARGET)
    expect(readdirSync(join(store.root, 'cap-1'))).toEqual(['draft.json'])
    expect(store.get('cap-1')!.sent).toEqual({ environmentId: 'box', sessionId: 's1', seq: 7, at: 5_000 })
    expect(r.remembered).toEqual(['cap-1>thread'])
    expect(r.session.state().phase).toBe('idle')
    expect(r.logs.at(-1)).toBe('[aim] sent cap-1 marks=2')
  })

  it('brings a failed send back without the keyboard, his words kept, and sends again with no new aim', async () => {
    const r = rig()
    for (const line of recorded()) r.session.line(line)
    await r.session.send({ notes: { 1: 'Make it filled' }, target: TARGET })
    r.session.failed('cap-1', 'the box did not answer')
    expect(r.sheet.at(-1)).toBe('showInactive')
    expect(r.session.state()).toMatchObject({ phase: 'failed', why: 'the box did not answer', marks: [{ n: 1, note: 'Make it filled' }, { n: 2, note: '' }] })
    const again = await r.session.send({ notes: { 1: 'Make it filled' }, target: TARGET })
    expect(again.ok).toBe(true)
    expect(r.written).toEqual([])
    expect(readdirSync(join(store.root, 'cap-1'))).toContain('picture.jpg')
  })

  it('logs no word of a failure beyond a short code', async () => {
    const r = rig()
    for (const line of recorded()) r.session.line(line)
    await r.session.send({ notes: { 1: 'my private words' }, target: TARGET })
    r.session.failed('cap-1', 'Could not attach TextEdit — Untitled: not connected')
    for (const log of r.logs) {
      expect(log).not.toContain('private')
      expect(log).not.toContain(store.root)
      expect(log).not.toContain('Book a mooring')
    }
  })

  it('drops a draft he closes before sending, and keeps one whose send failed', async () => {
    const r = rig()
    for (const line of recorded()) r.session.line(line)
    r.session.cancel()
    expect(store.list()).toEqual([])
    expect(r.session.state().phase).toBe('idle')

    const r2 = rig()
    for (const line of recorded()) r2.session.line(line)
    await r2.session.send({ notes: {}, target: TARGET })
    r2.session.failed('cap-1', 'not connected')
    r2.session.cancel()
    expect(store.list().map((c) => c.id)).toEqual(['cap-1'])
  })

  it('cancels an aim in the engine and ends when the engine says so', async () => {
    const r = rig()
    const lines = recorded()
    for (const line of until(lines, 'unmark')) r.session.line(line)
    r.session.cancel()
    expect(r.written).toEqual([{ type: 'end', send: false }])
    r.session.line({ type: 'cancelled', why: 'end' })
    expect(r.session.state()).toMatchObject({ phase: 'idle', marks: [] })
    expect(r.sheet.at(-1)).toBe('hide')
  })

  it('keeps his words on the sheet when the picture never comes after his Send', async () => {
    const r = rig()
    for (const line of until(recorded(), 'unmark')) r.session.line(line)
    const answer = r.session.send({ notes: { 1: 'Make it filled' }, target: TARGET })
    expect(r.timers[0]!.ms).toBe(DONE_WAIT_MS)
    r.timers[0]!.fn()
    expect(await answer).toEqual({ ok: false, why: 'picture' })
    expect(r.session.state()).toMatchObject({ phase: 'failed', why: 'picture', sendable: false })
    expect(r.session.state().marks[0]).toMatchObject({ n: 1, note: 'Make it filled' })
    expect(r.sheet.at(-1)).toBe('showInactive')
    r.session.cancel()
    expect(r.session.state().phase).toBe('idle')
  })

  it('keeps his words when the engine cancels the aim his Send was finishing', async () => {
    const r = rig()
    for (const line of until(recorded(), 'unmark')) r.session.line(line)
    const stalled = r.session.send({ notes: { 2: 'Too wide' }, target: TARGET })
    r.session.line({ type: 'cancelled', why: 'stalled' })
    expect(await stalled).toEqual({ ok: false, why: 'stalled' })
    expect(r.session.state()).toMatchObject({ phase: 'failed', why: 'stalled' })
    expect(r.session.state().marks.find((m) => m.n === 2)?.note).toBe('Too wide')
    expect(r.sheet.at(-1)).toBe('showInactive')
  })

  it('keeps his words when the draft is refused at the finish', async () => {
    const r = rig()
    const lines = recorded()
    for (const line of until(lines, 'done')) r.session.line(line)
    const answer = r.session.send({ notes: { 1: 'Make it filled' }, target: TARGET })
    // a picture that is not the engine's own file: the store refuses it
    const done = doneOf(lines)
    r.session.line({ ...done, picture: { ...done.picture, path: '/etc/hosts' } })
    expect(await answer).toEqual({ ok: false, why: 'picture' })
    expect(r.session.state()).toMatchObject({ phase: 'failed', why: 'picture', sendable: false })
    expect(r.session.state().marks[0]).toMatchObject({ note: 'Make it filled' })
    expect(r.sheet.at(-1)).toBe('showInactive')
    expect(store.list()).toEqual([])
  })

  it('keeps his words when the engine dies while finishing, and ends an aim with nothing marked', async () => {
    const r = rig()
    for (const line of until(recorded(), 'unmark')) r.session.line(line)
    const answer = r.session.send({ notes: { 1: 'Make it filled' }, target: TARGET })
    r.session.down()
    expect(await answer).toEqual({ ok: false, why: 'engine' })
    expect(r.session.state()).toMatchObject({ phase: 'failed', why: 'engine' })
    expect(r.session.state().marks[0]).toMatchObject({ note: 'Make it filled' })
    expect(r.sheet.at(-1)).toBe('showInactive')

    const empty = rig()
    empty.session.line({ type: 'started', t0: 1, via: 'begin' })
    empty.session.down()
    expect(empty.session.state().phase).toBe('idle')

    const r2 = rig()
    for (const line of recorded()) r2.session.line(line)
    r2.session.down()
    expect(r2.session.state().phase).toBe('ready')
  })

  it('shows a refused finish with nothing marked as the one-line sheet', () => {
    const r = rig()
    r.session.line({ type: 'started', t0: 1, via: 'begin' })
    void r.session.send({ notes: {}, target: TARGET })
    r.session.line({ type: 'refused', why: 'refused-app' })
    expect(r.session.state()).toMatchObject({ phase: 'refused', why: 'refused-app' })
    expect(r.sheet.at(-1)).toBe('showInactive')
  })

  it('says once that a password app is never captured, and forgets it at the next mark', () => {
    const r = rig()
    const lines = recorded()
    r.session.line({ type: 'started', t0: 1, via: 'begin' })
    r.session.line({ type: 'skipped', app: '1Password' })
    expect(r.session.state()).toMatchObject({ phase: 'aiming', skipped: '1Password', marks: [] })
    expect(r.sheet.at(-1)).toBe('show:0')
    const mark = lines.find((l) => l.type === 'mark')!
    r.session.line(mark)
    expect(r.session.state().skipped).toBeUndefined()
  })

  it('reads a picture made small once, however often the sheet is pushed', async () => {
    let reads = 0
    const r = rig('aim', () => `data:image/jpeg;base64,${(reads += 1)}`)
    const lines = recorded()
    for (const line of until(lines, 'done')) r.session.line(line)
    void r.session.send({ notes: {}, target: TARGET })
    const done = doneOf(lines)
    r.session.line({ ...done, picture: { ...done.picture, of: 'display' } })
    expect(r.session.state().picture).toBe('data:image/jpeg;base64,1')
    r.session.state()
    expect(reads).toBe(1)
  })

  it('shows a picture of more than one window on the sheet before anything goes', async () => {
    const r = rig()
    const lines = recorded()
    for (const line of until(lines, 'done')) r.session.line(line)
    const answer = r.session.send({ notes: { 1: 'Make it filled' }, target: TARGET })
    const done = doneOf(lines)
    r.session.line({ ...done, picture: { ...done.picture, of: 'display' } })
    // nothing is handed to the page to send: the sheet is back with the draft
    expect(await answer).toEqual({ ok: false, why: 'look' })
    expect(r.session.state()).toMatchObject({ phase: 'ready', captureId: 'cap-1', sendable: true })
    expect(r.session.state().marks[0]).toMatchObject({ note: 'Make it filled' })
    expect(r.sheet.at(-1)).toMatch(/^show:/)
    // his next Send hands it over
    const again = await r.session.send({ notes: { 1: 'Make it filled' }, target: TARGET })
    expect(again.ok).toBe(true)
  })

  it('takes the instant shot as an appshot when his setting says so, and makes no draft of it', () => {
    const r = rig('shot')
    r.session.line({ type: 'started', t0: 1, via: 'double-command' })
    const done = doneOf(recorded())
    r.session.line({ ...done, marks: [], crops: [], window: { app: 'TextEdit', bundle: 'com.apple.TextEdit', title: 'Untitled', text: 'body', thin: false } })
    expect(r.shots).toHaveLength(1)
    expect(store.list()).toEqual([])
    expect(r.sheet).toEqual(['hide'])
  })

  it('never hands a password app to a composer on the instant shot', () => {
    const r = rig('shot')
    r.session.line({ type: 'started', t0: 1, via: 'double-command' })
    r.session.line({ ...doneOf(recorded()), marks: [], crops: [], window: { app: 'Passwords', bundle: 'com.apple.Passwords', title: 'Passwords', text: 'hunter2', thin: false } })
    expect(r.shots).toEqual([])
    expect(readdirSync(store.incoming).filter((n) => n === 'aim-4242-1.jpg')).toEqual([])
  })

  it('aims from the key or the menu even when a double ⌘ shoots at once', () => {
    const r = rig('shot')
    for (const line of recorded()) r.session.line(line)
    expect(r.shots).toEqual([])
    expect(r.session.state().phase).toBe('ready')
  })

  it('lists no mark of a password app', () => {
    const r = rig()
    r.session.line({ type: 'started', t0: 1, via: 'begin' })
    r.session.line({ type: 'mark', mark: { n: 1, kind: 'thing', frame: { x: 0, y: 0, w: 1, h: 1 }, what: 'text field "Master password"', source: 'ax', app: '1Password', bundle: 'com.1password.1password' } })
    expect(r.session.state().marks).toEqual([])
    expect(r.sheet).toEqual(['hide'])
  })

  it('shows why an aim he asked for was refused, and stays quiet for a double ⌘', () => {
    const r = rig()
    expect(r.session.begin()).toBe(true)
    expect(r.written).toEqual([{ type: 'begin' }])
    r.session.line({ type: 'refused', why: 'screen-recording' })
    expect(r.session.state()).toMatchObject({ phase: 'refused', why: 'screen-recording' })
    expect(r.sheet.at(-1)).toBe('show:0')
    r.session.cancel()
    expect(r.session.state().phase).toBe('idle')

    const quiet = rig()
    quiet.session.line({ type: 'refused', why: 'accessibility' })
    expect(quiet.session.state().phase).toBe('idle')
    expect(quiet.sheet).toEqual(['hide'])
  })

  it('deletes the files of a done that answers no aim', () => {
    const r = rig()
    const done = doneOf(recorded())
    r.session.line(done)
    expect(readdirSync(store.incoming)).toEqual([])
    expect(store.list()).toEqual([])
  })

  it('names what is marked for the target rule before and after the picture', () => {
    const r = rig()
    const lines = recorded()
    expect(r.session.subject()).toBeNull()
    for (const line of until(lines, 'unmark')) r.session.line(line)
    expect(r.session.subject()!.marks.map((m) => m.source.bundle)).toEqual(['com.apple.TextEdit', 'com.apple.TextEdit', 'com.apple.TextEdit'])
    for (const line of lines.slice(lines.findIndex((l) => l.type === 'unmark'))) r.session.line(line)
    expect(r.session.subject()!.marks).toHaveLength(2)
  })
})
