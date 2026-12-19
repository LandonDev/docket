import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * CLAUDE.md is an index: Claude Code loads it whole into every thread's
 * first request, and at 305 KB it was about 121k tokens of a 200k window,
 * so every Claude thread in this project compacted on every request
 * (docs/agents/prompt-overhead.md). A subject's long account lives in
 * docs/agents/<slug>.md; CLAUDE.md gets one entry for it.
 */
const ROOT = resolve(import.meta.dirname, '..')
const CLAUDE_MD = join(ROOT, 'CLAUDE.md')
const AGENTS = join(ROOT, 'docs', 'agents')
// 40,000 until 2026-12-19, when the file had sat at 39,999 for two weeks: 15.4k tokens of every Claude thread's
// first request, its largest part after the tool schemas. The entries' names (files, functions, flags) moved whole
// to docs/agents/index-names.md, which a thread reads when its task touches the subject.
export const CLAUDE_MD_BUDGET = 18_000
/** The most words one subject's entry holds, in bytes, its link targets not counted. */
export const ENTRY_BUDGET = 400
/** An entry that is a list of links (Work's pillars): its labels alone. */
export const LIST_ENTRY_BUDGET = 640
const NAMES = join(AGENTS, 'index-names.md')

const WHERE = 'Put the long account in docs/agents/<slug>.md (the section the subject belongs to, or a new file), the files, functions and flags by name in docs/agents/index-names.md, and give CLAUDE.md one short entry that links the account.'

const text = readFileSync(CLAUDE_MD, 'utf8')
const links = [...text.matchAll(/\]\((docs\/agents\/[^)#\s]+\.md)(?:#[^)]*)?\)/g)].map((m) => m[1])

describe('CLAUDE.md, the index', () => {
  it(`stays within ${CLAUDE_MD_BUDGET.toLocaleString('en-US')} bytes`, () => {
    const size = Buffer.byteLength(text)
    expect(size, `CLAUDE.md is ${size.toLocaleString('en-US')} bytes. ${WHERE}`).toBeLessThanOrEqual(CLAUDE_MD_BUDGET)
  })

  it(`keeps each subject's entry to ${ENTRY_BUDGET} bytes of words`, () => {
    const subjects = text.slice(text.indexOf('\n## Subjects'))
    const entries = subjects.split(/\n(?=- )/).slice(1)
    expect(entries.length).toBeGreaterThan(40)
    const over = entries
      .map((entry) => ({ name: entry.slice(0, 48), words: Buffer.byteLength(entry.replace(/\]\([^)]*\)/g, ']')), links: (entry.match(/\]\(/g) ?? []).length }))
      .filter((e) => e.words > (e.links > 12 ? LIST_ENTRY_BUDGET : ENTRY_BUDGET))
    expect(over, `An entry says what the subject is and the rule to know before touching it. ${WHERE}`).toEqual([])
  })

  it('keeps the names the entries used to carry in docs/agents/index-names.md, which links nothing itself', () => {
    const names = readFileSync(NAMES, 'utf8')
    // The index links each docs/agents file once; the names file writes paths as code, so that stays true.
    expect(names.match(/\]\(docs\/agents\//g) ?? []).toEqual([])
    // Names a thread greps for, by subject: each was in the index until it was cut.
    for (const name of ['appRoot()', 'newThreadPermission', 'decidePreamble', 'spawnLowered', 'BOUND_PEER_METHODS', 'bridgeCallRefusal', 'ctx.held.create', 'lib/darkHeld.test.ts', 'TEMP_CODE_UPDATE_FEED', 'pickHost'])
      expect(names, name).toContain(name)
    expect(text).toContain('docs/agents/index-names.md')
  })

  it('keeps in the loaded index the rules a thread must know before it acts, which no subject entry sends it to', () => {
    for (const rule of [
      'Master only adds to the database (new tables, defaulted columns)',
      'a second SQLite writer on his data',
      "Only his window's press clears a Needs you",
      'Never store `own` on a key row',
      'No browser page is refused',
      'never kill, restart, build into or swap the installed app',
      'No AI attribution trailers in commits',
      'Away releases nothing'
    ])
      expect(text, rule).toContain(rule)
  })

  it('links only files that exist', () => {
    const missing = links.filter((l) => !existsSync(join(ROOT, l)))
    expect(missing, `CLAUDE.md links files that are not there. ${WHERE}`).toEqual([])
  })

  it('links every file in docs/agents exactly once', () => {
    const files = readdirSync(AGENTS)
      .filter((f) => f.endsWith('.md'))
      .map((f) => `docs/agents/${f}`)
    const counts = new Map<string, number>()
    for (const l of links) counts.set(l, (counts.get(l) ?? 0) + 1)
    const unlinked = files.filter((f) => !counts.has(f))
    const twice = [...counts.entries()].filter(([, n]) => n > 1).map(([f]) => f)
    expect({ unlinked, twice }, `Every docs/agents file has one entry in CLAUDE.md. ${WHERE}`).toEqual({ unlinked: [], twice: [] })
  })
})
