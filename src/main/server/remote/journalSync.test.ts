import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import { JOURNAL_ENTRY_MAX, JOURNAL_OFFER_ENTRIES, journalEntries, journalPath, takeJournalEntries } from '../mirror'
import { JournalSync } from './journalSync'
import { handleMemory, MemorySync } from './memorySync'

let root: string
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), 'tc-journals-'))))
afterEach(() => rmSync(root, { recursive: true, force: true }))

const head = (name: string): string => `# ${name}\n\n_Project journal._\n\n## Log\n\n`
const seed = '- 2026-12-01 — project created (local on main)'
const journal = (host: string, entries: string[], name = 'app'): string => {
  const cwd = join(root, host, name)
  mkdirSync(dirname(journalPath(cwd)), { recursive: true })
  writeFileSync(journalPath(cwd), head(name) + [seed, ...entries].join('\n') + '\n')
  return cwd
}
const read = (cwd: string): string => readFileSync(journalPath(cwd), 'utf8')
const archive = (cwd: string): string => readFileSync(join(cwd, '.temp-code', 'PROJECT-archive.md'), 'utf8')
/** A thread's own way to write a line: a plain append, with a later time than the last write. */
const write = (cwd: string, line: string, at = Date.now() + 5_000): void => {
  appendFileSync(journalPath(cwd), `${line}\n`)
  utimesSync(journalPath(cwd), new Date(at), new Date(at))
}
const side = (places: { linkId: string; cwd: string }[]): JournalSync => new JournalSync(() => places, () => {})
const round = async (driver: JournalSync, receiver: JournalSync) => {
  const offered = await driver.offer('box')
  const answer = await receiver.answer('mac', offered)
  return { offered, answer, took: await driver.settle('box', offered, answer.rows) }
}

it('a line written on either computer reaches the other once, and a round with nothing new carries no line', async () => {
  const mac = journal('mac', ['- 2026-12-02 — from the Mac'])
  const box = journal('box', ['- 2026-12-02 — from the box'])
  const a = side([{ linkId: 'pl_1', cwd: mac }])
  const b = side([{ linkId: 'pl_1', cwd: box }])
  const first = await round(a, b)
  expect([first.answer.took, first.took]).toEqual([1, 1])
  for (const cwd of [mac, box]) for (const line of ['from the Mac', 'from the box']) expect(read(cwd).split(line)).toHaveLength(2)
  // Each computer opened its own journal: that line stays its own.
  expect(read(box).match(/project created/g)).toHaveLength(1)
  await round(a, b)
  const quiet = await round(a, b)
  expect([...quiet.offered, ...quiet.answer.rows].filter((row) => row.entries)).toEqual([])
  write(box, '- 2026-12-03 — a second one from the box')
  const next = await round(a, b)
  expect(next.offered[0]?.entries).toBeUndefined()
  expect(next.took).toBe(1)
  expect(read(mac)).toContain('- 2026-12-03 — a second one from the box')
})

it('older lines go in by their day, the newest stay in the log, and the archive keeps its order', async () => {
  const long = 'x'.repeat(300)
  const box = journal('box', Array.from({ length: 20 }, (_, i) => `- 2026-12-${String(10 + i)} — box ${i} ${long}`))
  await takeJournalEntries(box, ['- 2026-11-20 — an old one of the Mac', '- 2026-11-21 — another'])
  const live = read(box)
  expect(live).toContain('box 19')
  expect(live).not.toContain('an old one of the Mac')
  expect(archive(box).indexOf('an old one')).toBeLessThan(archive(box).indexOf('box 0'))
  // A second computer's older lines, once the archive ends later than they do.
  await takeJournalEntries(box, Array.from({ length: 30 }, (_, i) => `- 2026-11-${String(1 + (i % 19)).padStart(2, '0')} — late ${i} ${long}`))
  const days = [...archive(box).matchAll(/^- (\d{4}-\d\d-\d\d)/gm)].map((m) => m[1]!)
  expect(days).toEqual([...days].sort())
  expect(archive(box).match(/^# Journal archive/gm)).toHaveLength(1)
  // Known ones are known from the archive too.
  expect(await takeJournalEntries(box, ['- 2026-11-20 — an old one of the Mac'])).toBe(0)
})

it('keeps what is not the log as it was, and takes no line that could be anything but one entry', async () => {
  const cwd = journal('box', ['- 2026-12-02 — mine\n  with a second line'])
  appendFileSync(journalPath(cwd), '\n## Notes\n\nHis own words.\n')
  const took = await takeJournalEntries(cwd, ['- 2026-12-03 — good\n  wrapped', 'no entry', '- a\n## Log', '- a\n- b', '- a\n\nloose', `- ${'x'.repeat(JOURNAL_ENTRY_MAX)}`, '- 2026-12-01 — project created (local on master)'])
  expect(took).toBe(1)
  expect(read(cwd)).toMatch(/mine\n {2}with a second line\n- 2026-12-03 — good\n {2}wrapped\n\n## Notes\n\nHis own words\.\n$/)
})

it('reads the dated lines a thread left under a heading of its own, and no list of another section', async () => {
  const mac = journal('mac', ['- 2026-12-02 — in the log'])
  appendFileSync(journalPath(mac), '\n## 2026-12-03 — a heading a thread wrote\n\n- how it works, undated\n- 2026-12-04 — under it\n')
  expect(await journalEntries(mac)).toEqual(['- 2026-12-02 — in the log', '- 2026-12-04 — under it'])
  expect(await takeJournalEntries(mac, ['- 2026-12-04 — under it', '- 2026-12-05 — from the box'])).toBe(1)
  expect(read(mac).split('under it')).toHaveLength(2)
  expect(read(mac).indexOf('from the box')).toBeLessThan(read(mac).indexOf('## 2026-12-03'))
})

it('offers the newest lines only, and neither reads nor makes a journal where there is none or a link stands in its place', async () => {
  const cwd = journal('mac', Array.from({ length: JOURNAL_OFFER_ENTRIES + 50 }, (_, i) => `- 2026-12-02 — ${i}`))
  const sent = await journalEntries(cwd)
  expect(sent).toHaveLength(JOURNAL_OFFER_ENTRIES)
  expect(sent.at(-1)).toBe(`- 2026-12-02 — ${JOURNAL_OFFER_ENTRIES + 49}`)
  const bare = join(root, 'box', 'bare')
  mkdirSync(join(bare, '.temp-code'), { recursive: true })
  expect(await takeJournalEntries(bare, ['- 2026-12-02 — x'])).toBe(0)
  symlinkSync(journalPath(cwd), journalPath(bare))
  expect(await takeJournalEntries(bare, ['- 2026-12-02 — x'])).toBe(0)
  expect(await side([{ linkId: 'pl_1', cwd: bare }]).offer('box')).toEqual([])
})

it('a computer without the project is told nothing, and one of an older build is asked again only once its link is back', async () => {
  const mac = journal('mac', ['- 2026-12-02 — from the Mac'])
  const a = side([{ linkId: 'pl_1', cwd: mac }])
  const answer = await side([]).answer('mac', await a.offer('box'))
  expect(answer).toEqual({ rows: [], took: 0 })
  await a.settle('box', await a.offer('box'), undefined)
  expect(await a.offer('box')).toEqual([])
  a.linkUp('box')
  expect(await a.offer('box')).toHaveLength(1)
})

it('crosses inside the memory exchange, under its switch, and what the box took reaches his other computers', async () => {
  const mac = journal('mac', ['- 2026-12-02 — from the Mac'])
  const box = journal('box', ['- 2026-12-02 — from the box'])
  for (const h of ['mac-home', 'box-home']) mkdirSync(join(root, h))
  const rows: Record<string, string> = {}
  const store = { getSetting: (k: string) => rows[k] ?? null, setSetting: (k: string, v: string | null) => void (v === null ? delete rows[k] : (rows[k] = v)) }
  const shared = { pathMap: () => ({ roots: [], prefixes: [] }) as never, log: () => {} }
  const receiver = new MemorySync({ ...shared, environmentId: 'env_box', store: { getSetting: () => null, setSetting: () => {} }, peers: { get: () => undefined, all: () => [] }, dataDir: join(root, 'bd'), home: () => join(root, 'box-home'), hostName: () => 'box', pressure: async () => null, lag: () => 0, journals: () => [{ linkId: 'pl_1', cwd: box }] })
  const request = async (method: string, params: unknown): Promise<unknown> => {
    const out = await handleMemory(ClientRequestSchema.parse(JSON.parse(JSON.stringify({ id: 'r', method, params }))), receiver)
    return JSON.parse(JSON.stringify((out as { result: unknown }).result))
  }
  const link = { id: 'env_box', env: { name: 'box' }, connected: true, request }
  const sender = new MemorySync({ ...shared, environmentId: 'env_mac', store, peers: { get: () => link as never, all: () => [link as never] }, dataDir: join(root, 'md'), home: () => join(root, 'mac-home'), hostName: () => 'mac', journals: () => [{ linkId: 'pl_1', cwd: mac }] })
  rows['memory.sync.enabled'] = 'false'
  await sender.syncWith('env_box', 'manual')
  expect(read(box)).not.toContain('from the Mac')
  rows['memory.sync.enabled'] = 'true'
  await sender.syncWith('env_box', 'manual')
  expect(read(box)).toContain('- 2026-12-02 — from the Mac')
  expect(read(mac)).toContain('- 2026-12-02 — from the box')
  sender.close()
  receiver.close()
})
