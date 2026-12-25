import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { AgentEvent } from '../src/shared/events'
import { notesEmpty } from '../src/shared/notes'
import { notesFive } from './lib/ios-seeds'
import {
  CONFIG_LOADER,
  DARK_MODE,
  GATEWAY_CHAT,
  ORCHESTRATION,
  SLOW_QUERY,
  gatewayEditRows,
  inboxWarnings,
  isPadInbox,
  padInbox,
  padWorkResults
} from './lib/ios-pad-seeds'
import { ITEMS_THREAD_TITLE, M2_JOBS, READER_THREAD_TITLE, REVIEW_MEMO_TITLE, SINGLE_THREAD_TITLE, seedOutbox2, seedReview, seedWorkItems } from './lib/ios-work-seeds'

// The iPad's proof set names its threads by a part of their title (the app opens the first root thread whose title
// holds it, RootView's `thread` route). Each row here is held to the seeds the pad set's server runs with: the part
// names exactly one seeded thread, and that thread carries what the row's `expect` shoots.

const here = import.meta.dirname
const server = readFileSync(resolve(here, 'ios-client-test-server.ts'), 'utf8')
const local = readFileSync(resolve(here, 'ios-sim-proof-local.ts'), 'utf8')
const workSeeds = readFileSync(resolve(here, 'lib/ios-work-seeds.ts'), 'utf8')
const padSet = readFileSync(resolve(here, 'lib/ios-pad-set.sh'), 'utf8')

type Row = { name: string; route: string; thread: string; segment: string; open: string; hooks: Record<string, string>; expect: Record<string, string> }

/** `PAD_SET` out of ios-pad-set.sh: one quoted row a line, `name|route|thread|segment|open|hooks|looks|expect|what`. */
function padRows(text: string): Row[] {
  const block = /\nPAD_SET=\(\n([\s\S]*?)\n\)/.exec(text)?.[1] ?? ''
  return block.split('\n').map((line) => {
    const [name, route, thread, segment, open, hooks, , expect] = line.trim().replace(/^"|"$/g, '').split('|')
    const pairs = (s: string, sep: string | RegExp) => Object.fromEntries(s.split(sep).filter(Boolean).map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]))
    return { name, route, thread, segment, open, hooks: pairs(hooks, ';'), expect: pairs(expect, /\s+/) }
  })
}
const shellVar = (name: string) => new RegExp(`\\n${name}="([^"]+)"`).exec(padSet)?.[1] ?? ''

/** Every title a thread of the pad set's server can carry, and more: each `title: '…'` and `makeTyped(id, type, '…')`
 *  literal and each `['ios-…', '…']` pair of the server, the seed modules' titles, and the Work seeds' titles.
 *  Taking in more than threads only makes "exactly one" stricter. */
function seededTitles(): string[] {
  const out: string[] = []
  for (const m of server.matchAll(/\btitle: '((?:[^'\\]|\\.)+)'/g)) out.push(m[1]!)
  for (const m of server.matchAll(/\bmakeTyped\([^,]+, '[^']+', '((?:[^'\\]|\\.)+)'/g)) out.push(m[1]!)
  for (const m of server.matchAll(/\['ios-[^']+', '([^']+)'\]/g)) out.push(m[1]!)
  for (const m of workSeeds.matchAll(/\btitle: '((?:[^'\\]|\\.)+)'/g)) out.push(m[1]!)
  for (const spec of [SLOW_QUERY, CONFIG_LOADER, ORCHESTRATION, DARK_MODE]) out.push(spec.title, ...('children' in spec ? spec.children : spec.agents ?? []).map((c) => c.title))
  out.push(ITEMS_THREAD_TITLE, READER_THREAD_TITLE, SINGLE_THREAD_TITLE)
  return out
}

/** What a seeded thread shows in the panel: its agents, the files its edits touched, its notes, a board. */
type Facts = { type: string; agents: number; waiting: number; edits: string[]; notes: boolean; board: boolean; results: number; items: string[] }
const editPaths = (rows: readonly AgentEvent[]) =>
  rows.flatMap((r) => (r.type === 'tool-call' && r.preview?.kind === 'write' && 'path' in r.preview && r.preview.path ? [r.preview.path] : []))
const hasTodos = (rows: readonly AgentEvent[]) => rows.some((r) => r.type === 'tool-call' && r.name === 'TodoWrite')
const waits = (rows: readonly AgentEvent[]) => rows.some((r) => r.type === 'approval-request' || r.type === 'question-request')
const none = { agents: 0, waiting: 0, edits: [], notes: false, board: false, results: 0, items: [] }

/** The facts of each thread a row names, keyed by its full title, read from the seeds themselves. */
function factsByTitle(): Map<string, Facts> {
  const facts = new Map<string, Facts>()
  facts.set(SLOW_QUERY.title, { ...none, type: SLOW_QUERY.threadType, agents: SLOW_QUERY.children.length, edits: editPaths(SLOW_QUERY.rows) })
  facts.set(CONFIG_LOADER.title, { ...none, type: CONFIG_LOADER.threadType, edits: editPaths(CONFIG_LOADER.rows), agents: CONFIG_LOADER.rows.filter((r) => r.type === 'agent-spawned').length })
  facts.set(ORCHESTRATION.title, {
    ...none,
    type: ORCHESTRATION.threadType,
    agents: ORCHESTRATION.agents.length,
    waiting: ORCHESTRATION.agents.filter((a) => waits(a.rows)).length,
    edits: editPaths([...ORCHESTRATION.opening, ...ORCHESTRATION.spawned])
  })
  const dark = DARK_MODE.rows()
  facts.set(DARK_MODE.title, { ...none, type: DARK_MODE.threadType, edits: editPaths(dark), board: DARK_MODE.threadType === 'implementation' && hasTodos(dark) })
  // The gateway chat is seeded inline with one edit; the pad's turn is what the Changes rows are held to.
  facts.set(GATEWAY_CHAT.title, { ...none, type: 'chat', agents: 1, edits: editPaths(gatewayEditRows()) })
  facts.set('Thread notes on the phone', { ...none, type: 'chat', notes: !notesEmpty(notesFive()) })
  facts.set(ITEMS_THREAD_TITLE, { ...none, type: 'chat', results: padWorkResults('s', 'w').length, items: [...seedWorkItems.toString().matchAll(/\bopen\(['"](\w+)['"]/g)].map((m) => m[1]!) })
  return facts
}

const rows = padRows(padSet)
const titles = seededTitles()
const facts = factsByTitle()
const resolveTitle = (part: string) => titles.filter((t) => t.toLowerCase().includes(part.toLowerCase()))

describe('the pad set rows', () => {
  it.each(rows.filter((r) => r.thread))('$name: its thread part names exactly one seeded thread', (row) => {
    expect(resolveTitle(row.thread)).toHaveLength(1)
    expect(facts.has(resolveTitle(row.thread)[0]!), `no facts for ${resolveTitle(row.thread)[0]}`).toBe(true)
  })

  it.each(rows.filter((r) => r.thread))('$name: its thread carries what the row shoots', (row) => {
    const f = facts.get(resolveTitle(row.thread)[0]!)!
    const section = row.expect.section ?? row.hooks.TC_TEST_PANEL
    if (section === 'agents') expect(f.agents).toBeGreaterThan(0)
    if (section === 'notes') expect(f.notes).toBe(true)
    if (section === 'results') expect(f.results).toBeGreaterThan(0)
    if (section === 'changes' || row.expect.beside === 'diff') expect(f.edits.length).toBeGreaterThan(0)
    if (row.expect.panel === 'absent') expect([f.agents, f.edits.length, f.notes, f.results]).toEqual([0, 0, false, 0])
    if (row.segment === 'board') expect(f.board).toBe(true)
    if (row.segment === 'fleet') expect(f.agents).toBeGreaterThan(0)
    if (row.expect.beside === 'file' || row.segment === 'item') expect(f.items).toContain(row.hooks.TC_ITEM ?? 'pdf')
    if (row.name === 'orchestration') expect([f.type, f.agents > 0, f.waiting > 0]).toEqual(['orchestration', true, true])
  })

  it('the Changes chat edited at least three files in two folders, one of them twice', () => {
    const paths = editPaths(gatewayEditRows())
    const files = new Set(paths)
    expect(files.size).toBeGreaterThanOrEqual(3)
    expect(new Set([...files].map((p) => p.slice(0, p.lastIndexOf('/')))).size).toBeGreaterThanOrEqual(2)
    expect(paths.length).toBeGreaterThan(files.size)
    for (const r of gatewayEditRows()) if (r.type === 'tool-call' && r.preview?.kind === 'write') expect([r.preview.additions! + r.preview.deletions! > 0, r.preview.lines!.length > 0]).toEqual([true, true])
  })

  it('the live cycles stream into the agents chat they launch on', () => {
    expect(resolveTitle(shellVar('PAD_CYCLE_THREAD'))).toEqual([SLOW_QUERY.title])
    expect(shellVar('PAD_CYCLE_SESSION')).toBe(SLOW_QUERY.id)
  })

  it('the rows with no thread find their places seeded', () => {
    const byName = new Map(rows.map((r) => [r.name, r]))
    // A held item by id, from Outbox 2's seed, which the pad set runs.
    expect(byName.get('held-item')?.open).toBe('ob2-alex')
    expect(seedOutbox2.toString()).toMatch(/mail\(['"]ob2-alex['"]/)
    // Files opens the review's memo in its folder.
    const files = byName.get('files-document')?.hooks.TC_FILES ?? ''
    expect(files).toBe(`@folder/Regional trip/${REVIEW_MEMO_TITLE}.tcdoc`)
    expect(seedReview.toString()).toContain('/Regional trip`')
    // The Messages conversation lives in a cosmic job, which m2 makes.
    expect(byName.get('conversation')?.open).toMatch(/^chat:cosmic:/)
    expect(M2_JOBS.map((j) => j.sector)).toContain('cosmic')
    // The Inbox's pull request and its two states.
    expect(server).toMatch(/inboxItem\(\{ kind: 'pr', repo: 'landon\/temp-code', number: INBOX_PR/)
    for (const r of rows) if (r.hooks.TC_PAD_INBOX) expect(isPadInbox(r.hooks.TC_PAD_INBOX), r.name).toBe(true)
    expect(rows.filter((r) => r.route === 'inbox').map((r) => r.hooks.TC_PAD_INBOX)).toEqual(['healthy', 'healthy', 'faults'])
  })
})

describe('the pad set server', () => {
  it('moved ids collide with no other seed', () => {
    const ids = [...server.matchAll(/\b(?:make|makeTyped|agent)\(\s*'([^']+)'|\bcreate\(\{\s*id:\s*'([^']+)'|export const THREAD_[A-Z0-9_]+ = '([^']+)'/g)].map((m) => m[1] ?? m[2] ?? m[3]!)
    const moved = [SLOW_QUERY, ...SLOW_QUERY.children, CONFIG_LOADER, ...ORCHESTRATION.agents].map((s) => s.id)
    for (const id of moved) expect(ids, id).not.toContain(id)
    expect(new Set(moved).size).toBe(moved.length)
  })
})

describe('the Inbox switch (POST /pad)', () => {
  const seeded = [
    { repo: 'landon/temp-code', fetchedAt: 1, error: null, items: [] },
    { repo: 'landon/cosmic-web', fetchedAt: 1, error: null, items: [] }
  ]

  it('faults gives this host a warning line for GitHub and one per repository, its items kept', () => {
    const faults = padInbox('faults', seeded)
    expect(inboxWarnings(faults)).toEqual(['Could not reach GitHub.', 'landon/temp-code: GitHub could not read this repository', 'landon/cosmic-web: GitHub could not read this repository'])
    expect(faults.repos.map((r) => r.items)).toEqual(seeded.map((r) => r.items))
  })

  it('healthy after faults is the seeded snapshot again', () => {
    const back = padInbox('healthy', padInbox('faults', seeded).repos)
    expect(back.repos).toEqual(seeded)
    expect(inboxWarnings(back)).toEqual([])
  })

})
