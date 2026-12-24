import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CATALOG } from '@shared/catalog'
import { taskFrom, type MadeKind, type Seat } from '@shared/modelTests'
import { openDb } from '../db'
import { readMediaRange } from '../media'
import { Judge, sealLetters } from './judge'
import { TestStore } from './store'

let root: string
let db: ReturnType<typeof openDb>
let store: TestStore
let judge: Judge
const out = (runId: string, attemptId: string) => join(root, runId, attemptId)
const seats: Seat[] = [
  { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high' },
  { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high' }
]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'judge-'))
  db = openDb(':memory:')
  store = new TestStore(db)
  judge = new Judge(store, out, () => 1_000)
  store.putTask(taskFrom({ title: 'Answer', kind: 'written answer', brief: 'Why?' }, 1, 't1'))
  store.putRun({ id: 'r1', title: 'r', taskIds: ['t1'], lineup: seats, settings: { atOnce: 2, yields: true, share: 0.5, minutes: null, ownModelHelpers: true, helpers: 2, fenced: false }, state: 'running', skipped: [], roomAtStart: {}, createdAt: 1, endedAt: null })
  store.addAttempts('r1', seats.map((seat, i) => ({ id: `a${i}`, taskId: 't1', seat, fenced: i === 0 })))
})
afterEach(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const finish = (i: number, reply: string) => {
  mkdirSync(out('r1', `a${i}`), { recursive: true })
  writeFileSync(join(out('r1', `a${i}`), 'reply.md'), reply)
  store.patchAttempt(`a${i}`, { state: 'done', sessionId: `s${i}`, result: { files: { reply: 'reply.md' }, diff: { files: 2, additions: 3, deletions: 1 }, check: null, workedMs: 60_000 * (i + 1), wallMs: 1, tokens: { input: 100 * (i + 1), output: 7 }, helpers: 0, compactions: 0, stoppedItself: true } })
  // The runner seals a task's letters at each end; once every attempt of it ended, they exist.
  sealLetters(store, 'r1', 't1', () => 0.3)
}

describe('what an attempt made, blind', () => {
  const drawn = async (url: string): Promise<string> => Buffer.from((await readMediaRange(/file\/([a-f0-9]{32})\//.exec(url)![1]!, 0, 1 << 20))!.dataBase64, 'base64').toString()
  const make = (): void => {
    finish(0, 'one')
    finish(1, 'two')
    const dir = out('r1', 'a0')
    for (const [path, body] of Object.entries({ 'pages/1.html': '<title>x</title><p>Drawn by Claude</p>', 'files/claude/menu.html': '<link rel="stylesheet" href="menu.css"><p>Opus</p>', 'files/claude/menu.css': '.a{cursor:pointer}/* Codex */', 'files/notes.md': 'Claude wrote this', 'files/a.docx': 'PK bytes by Claude' })) {
      mkdirSync(join(dir, path, '..'), { recursive: true })
      writeFileSync(join(dir, path), body)
    }
    const file = (path: string, kind: MadeKind, kept = true) => ({ path, size: 9, kind, kept })
    store.patchAttempt('a0', { folder: '/trial/a0', computer: { id: 'env-box', name: 'box' }, result: { ...store.attempt('a0')!.result!, made: { pages: [{ file: '1.html', title: 'By Claude Opus 5.5', size: 9, kit: 1 }], files: [file('claude/menu.css', 'text'), file('claude/menu.html', 'page'), file('notes.md', 'markdown'), file('a.docx', 'other'), file('big.mov', 'other', false), file('huge.html', 'page', false)], more: 2 } } })
    store.patchAttempt('a1', { result: { ...store.attempt('a1')!.result!, made: { pages: [], files: [], lost: true } } })
  }
  const letterOf = (attemptId: string): string => Object.entries(store.run('r1')!.letters!.t1!).find(([, id]) => id === attemptId)![0]

  it('lists its pages first, then its files, each name scrubbed, at addresses that say nothing', async () => {
    make()
    const got = judge.get('r1', 't1')
    // An address's token is random hex, which may spell an id by chance.
    expect(JSON.stringify(got).replace(/[a-f0-9]{32}/g, '')).not.toMatch(/claude|a0|a1/i)
    const a = got.results.find((r) => r.letter === letterOf('a0'))!
    expect(a.pages.map((p) => [p.title, p.from, p.kit])).toEqual([['By [model] [model]', 'shown', true], ['[model]/menu.html', 'file', false]])
    expect(a.files.map((f) => [f.file, f.name, f.kind, f.kept])).toEqual([[0, '[model]/menu.css', 'text', true], [2, 'notes.md', 'markdown', true], [3, 'a.docx', 'other', true], [4, 'big.mov', 'other', false], [5, 'huge.html', 'page', false]])
    expect([a.moreFiles, a.filesLost, got.results.find((r) => r.letter === letterOf('a1'))!.filesLost]).toEqual([2, false, true])
    expect(await drawn(a.pages[0]!.url)).toContain('<p>Drawn by [model]</p>')
    const page = await drawn(a.pages[1]!.url)
    expect(page).toContain('<p>[model]</p>')
    expect(Buffer.from(/data:text\/css;base64,([^"]+)/.exec(page)![1]!, 'base64').toString()).toBe('.a{cursor:pointer}/* SomeModel */')
  })

  it('reads a file as words, scrubbed, or as bytes when it has none, by its place alone', () => {
    make()
    const at = letterOf('a0')
    expect(judge.file('r1', 't1', at, 2)).toEqual({ text: '[model] wrote this', cut: false })
    // Code: a property is no name.
    expect(judge.file('r1', 't1', at, 0)).toEqual({ text: '.a{cursor:pointer}/* [model] */', cut: false })
    expect(judge.file('r1', 't1', at, 3, 3)).toEqual({ dataBase64: Buffer.from('bytes by Claude').toString('base64'), size: 18 })
    // Its raw bytes would name its maker: words are answered as words alone.
    expect(() => judge.file('r1', 't1', at, 2, 0)).toThrow(/read as words/)
    expect(() => judge.file('r1', 't1', at, 1)).toThrow(/no words/)
    for (const none of [4, 5, 9]) expect(() => judge.file('r1', 't1', at, none)).toThrow(/not kept/)
    expect(() => judge.file('r1', 't1', 'Z', 0)).toThrow(/no result Z/)
  })
})

describe('the blind read', () => {
  it('is not ready while an attempt runs', () => {
    finish(0, 'one')
    expect(() => judge.get('r1', 't1')).toThrow(/not ready/)
    expect(judge.list('r1').tasks[0]!.letters).toBeNull()
  })

  it('holds letters and scrubbed words, and nothing that names a model, a thread, an attempt, a time or tokens', () => {
    finish(0, 'As Claude Opus 5.5 I think yes.')
    finish(1, 'GPT-6.3 Astra here (codex): no.')
    const wire = JSON.stringify(judge.get('r1', 't1'))
    const names = Object.values(CATALOG).flatMap((p) => [p.id, p.label, ...p.models.flatMap((m) => [m.id, m.label])])
    for (const name of names) expect(wire.toLowerCase(), name).not.toContain(name.toLowerCase())
    for (const leak of ['a0', 'a1', 's0', 's1', 'workedMs', 'wallMs', 'tokens', '60000', '"provider"', '"model"']) expect(wire, leak).not.toContain(leak)
    expect(JSON.parse(wire).results.map((r: { letter: string }) => r.letter)).toEqual(['A', 'B'])
  })

  it('puts out an attempt\'s own ids where its words carry them', () => {
    finish(0, 'cwd=/home/x/.temp-code/trials/abc/a0 TEMP_CODE_SESSION=s0')
    finish(1, 'two')
    const wire = JSON.stringify(judge.get('r1', 't1'))
    expect(wire).not.toContain('/a0')
    expect(wire).not.toContain('=s0')
    expect(wire).toContain('[attempt]')
  })

  it('keeps one shuffle: B stays B, and a read never makes or moves it', () => {
    finish(0, 'one')
    finish(1, 'two')
    const first = judge.get('r1', 't1').results.map((r) => r.reply)
    sealLetters(store, 'r1', 't1', () => 0.99)
    const fresh = new Judge(store, out, () => 1)
    expect(fresh.get('r1', 't1').results.map((r) => r.reply)).toEqual(first)
  })

  it('makes no letters on a read: a task whose letters were never sealed is not ready', () => {
    store.patchAttempt('a0', { state: 'done' })
    store.patchAttempt('a1', { state: 'done' })
    expect(() => judge.get('r1', 't1')).toThrow(/not ready/)
    expect(store.run('r1')!.letters).toBeUndefined()
  })
})

describe('judgements and Reveal', () => {
  beforeEach(() => {
    finish(0, 'one')
    finish(1, 'two')
  })

  it('saves part done and whole, each a revision, blind before Reveal', () => {
    const part = judge.set('r1', 't1', { ranks: { A: 1 }, picks: [], unusable: [], reason: '', notes: {} })
    expect(part).toMatchObject({ rev: 1, complete: false, blind: true })
    expect(judge.list('r1').tasks[0]!.judged).toBe('part')
    const whole = judge.set('r1', 't1', { ranks: { A: 1, B: 1 }, picks: [], unusable: [], reason: 'a tie', notes: { B: 'terse' } })
    expect(whole).toMatchObject({ rev: 2, complete: true, reason: 'a tie' })
    expect(judge.list('r1')).toMatchObject({ judged: 1, total: 1 })
    expect(judge.history('r1', 't1').map((j) => j.rev)).toEqual([1, 2])
    expect(judge.get('r1', 't1')).toMatchObject({ revisions: 2, judgment: { rev: 2 }, revealed: null })
  })

  it('names each letter\'s model with its time and tokens only after Reveal, and marks a later judgement not blind', () => {
    expect(judge.mayShow(store.attempt('a0')!)).toBe(false)
    judge.reveal('r1', 't1')
    const seen = judge.get('r1', 't1').revealed!
    expect(Object.values(seen).map((s) => s.model).sort()).toEqual(['claude-opus-5-5', 'gpt-6.3-astra'])
    expect(Object.values(seen).map((s) => s.workedMs).sort((a, b) => a - b)).toEqual([60_000, 120_000])
    expect(judge.mayShow(store.attempt('a0')!)).toBe(true)
    expect(judge.set('r1', 't1', { ranks: { A: 2, B: 1 }, picks: [], unusable: [], reason: '', notes: {} }).blind).toBe(false)
  })

  it('says which computer ran each attempt, whether it was fenced and where its record is only after Reveal', () => {
    store.patchAttempt('a0', { computer: { id: 'env-box', name: 'Rackbox' } })
    store.patchAttempt('a1', { computer: { id: 'env-mini', name: 'Desk Mini' } })
    finish(0, 'Ran on Rackbox, in /home/rackbox.')
    finish(1, 'I am on Desk Mini.')
    const blind = JSON.stringify(judge.get('r1', 't1'))
    // Not the field, and not the name where an attempt's own words carry it.
    for (const leak of ['Rackbox', 'Desk Mini', 'env-box', 'env-mini', '"computer"', '"fenced"', '"attemptId"']) expect(blind, leak).not.toContain(leak)
    expect(blind).toContain('Ran on [computer]')
    // In any case (a shell prompt lowercases a host's name), and its id where an env dump carries it.
    expect(blind).toContain('/home/[computer]')
    expect(blind).not.toMatch(/rackbox/i)
    judge.reveal('r1', 't1')
    const seen = Object.values(judge.get('r1', 't1').revealed!).sort((a, b) => a.attemptId.localeCompare(b.attemptId))
    expect(seen.map((s) => [s.attemptId, s.computer, s.fenced, s.model])).toEqual([
      ['a0', 'Rackbox', true, 'claude-opus-5-5'],
      ['a1', 'Desk Mini', false, 'gpt-6.3-astra']
    ])
  })

  it('puts out a seat\'s own model id even when no catalog here knows it (another computer serves it)', () => {
    store.putRun({ ...store.run('r1')!, lineup: [{ provider: 'antigravity', model: 'farmodel-x', reasoning: 'high' }] })
    db.prepare("UPDATE test_attempts SET json = json_set(json, '$.seat.model', 'farmodel-x') WHERE id = 'a1'").run()
    finish(0, 'one')
    finish(1, 'I am farmodel-x, on env-box.')
    store.patchAttempt('a1', { computer: { id: 'env-box', name: 'Rackbox' } })
    const blind = JSON.stringify(judge.get('r1', 't1'))
    expect(blind).not.toContain('farmodel-x')
    expect(blind).not.toContain('env-box')
  })

  it('puts out a computer\'s name only where it stands by itself: a short name leaves the words around it whole', () => {
    store.patchAttempt('a0', { computer: { id: 'env_box_0001', name: 'Box' } })
    finish(0, 'Tick the checkbox, check_box and check-box, and the sandbox flag; ran on box, at ~/BOX/work, id env_box_0001.')
    finish(1, 'two')
    const reply = judge.get('r1', 't1').results.find((r) => r.reply !== 'two')!.reply!
    expect(reply).toBe('Tick the checkbox, check_box and check-box, and the sandbox flag; ran on [computer], at ~/[computer]/work, id [computer].')
  })

  it('puts out each attempt\'s folder and each computer\'s home: a path does not say which computer ran it', () => {
    store.patchAttempt('a0', { folder: '/srv/agents/home/.temp-code/trials/9f8e/a0', home: '/srv/agents/home' })
    store.patchAttempt('a1', { folder: '/Users/him/.temp-code/trials/77aa/a1', home: '/Users/him' })
    finish(0, 'Wrote /srv/agents/home/.temp-code/trials/9f8e/a0/src/x.ts; read /srv/agents/home/.gitconfig.')
    finish(1, 'Wrote /Users/him/.temp-code/trials/77aa/a1/src/x.ts; read /Users/him/.gitconfig.')
    const replies = judge.get('r1', 't1').results.map((r) => r.reply)
    expect(new Set(replies)).toEqual(new Set(['Wrote [folder]/src/x.ts; read ~/.gitconfig.']))
  })
})
