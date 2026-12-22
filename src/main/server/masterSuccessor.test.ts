import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { ProjectMeta } from '@shared/domain'
import type { BatchRules } from '@shared/contract-batch'
import { SUCCESSOR_HEADING } from '@shared/preamble'
import { journalPath, seedJournal } from './mirror'
import { ARCHIVE_PREFIX, SUCCESSOR_PREFIX, nextName, successorArchiveDue, successorAtFirst, successorBlock, successorCreate, successorPlan, successorStored, type SuccessorDeps } from './masterSuccessor'

const STEPS: BatchRules = { land: 'as-they-finish', steps: [{ id: 'land', kind: 'land' }] as BatchRules['steps'], then: 'notify' }

function world(over: { open?: boolean; status?: SessionMeta['status']; mode?: 'worktree' | 'local'; stated?: boolean; notes?: boolean } = {}) {
  const sessions = new Map<string, SessionMeta>()
  const projects = new Map<string, ProjectMeta>()
  const settings = new Map<string, string>()
  const archived: string[] = []
  const rulesSet: [string, Partial<BatchRules>][] = []
  projects.set('p39', { id: 'p39', workspaceId: 'w', name: 'Update 39', mode: over.mode ?? 'worktree', branch: 'tc/update-39', cwd: '/wt/update-39', archived: false, createdAt: 1 })
  sessions.set('m39', {
    id: 'm39',
    title: 'Update 39 Master',
    isMaster: true,
    parentId: null,
    masterId: null,
    projectId: 'p39',
    cwd: '/wt/update-39',
    status: over.status ?? 'idle',
    threadRules: { standing: { lines: ['Fable plans, Opus builds'] } }
  } as unknown as SessionMeta)
  const deps: SuccessorDeps = {
    getSession: (id) => sessions.get(id) ?? null,
    getProject: (id) => projects.get(id) ?? null,
    sameJob: (a, b) => !!a.linkFrom && a.linkFrom.workspaceId === b.linkFrom?.workspaceId,
    listProjects: () => [...projects.values()],
    createProject: async (workspaceId, name, mode) => {
      const p = { id: `p-${name}`, workspaceId, name, mode, branch: null, cwd: `/wt/${name}`, archived: false, createdAt: 2 } as ProjectMeta
      projects.set(p.id, p)
      return p
    },
    batchRules: () => ({ rules: STEPS, stated: over.stated ?? true }),
    setBatchRules: (id, r) => void rulesSet.push([id, r]),
    batchOpen: () => !!over.open,
    hasNotes: () => over.notes ?? true,
    setArchived: async (id) => void archived.push(id),
    getSetting: (k) => settings.get(k) ?? null,
    setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v))
  }
  return { deps, sessions, projects, settings, archived, rulesSet }
}

describe('nextName', () => {
  it('adds one to the last number and keeps its width', () => {
    expect(nextName('Update 39 Master')).toBe('Update 40 Master')
    expect(nextName('update-39')).toBe('update-40')
    expect(nextName('v1.0.9')).toBe('v1.0.10')
    expect(nextName('Sprint 09')).toBe('Sprint 10')
    expect(nextName('Stability and Bug Fixes')).toBeNull()
  })
})

describe('successorPlan', () => {
  it('offers the next title and folder and what there is to carry', () => {
    const w = world()
    expect(successorPlan(w.deps, 'm39')).toEqual({ title: 'Update 40 Master', folder: 'Update 40', carry: { rules: true, steps: true, notes: true }, open: false })
  })

  it('never suggests a folder longer than the host takes', () => {
    const w = world()
    w.projects.set('p39', { ...w.projects.get('p39')!, name: 'x'.repeat(80) })
    expect((successorPlan(w.deps, 'm39') as { folder: string }).folder.length).toBeLessThanOrEqual(80)
  })

  it('offers no folder for a checkout project, and a name with no number gets a 2', () => {
    const w = world({ mode: 'local', stated: false, notes: false })
    w.sessions.set('m39', { ...w.sessions.get('m39')!, title: 'Stability and Bug Fixes', threadRules: null })
    expect(successorPlan(w.deps, 'm39')).toEqual({ title: 'Stability and Bug Fixes 2', folder: null, carry: { rules: false, steps: false, notes: false }, open: false })
  })

  it('says the old one still runs while its batch is open or its turn runs', () => {
    expect((successorPlan(world({ open: true }).deps, 'm39') as { open: boolean }).open).toBe(true)
    expect((successorPlan(world({ status: 'running' }).deps, 'm39') as { open: boolean }).open).toBe(true)
  })

  it('refuses a thread that is not a master', () => {
    const w = world()
    w.sessions.set('c', { id: 'c', title: 'A chat', isMaster: false, parentId: null } as unknown as SessionMeta)
    expect(successorPlan(w.deps, 'c')).toMatch(/^refused: "A chat" is not a master/)
    expect(successorPlan(w.deps, 'nope')).toMatch(/^refused: unknown master/)
  })
})

describe('successorCreate and successorAtFirst', () => {
  it('two starts of one folder at once make one project, not a second copy', async () => {
    const w = world()
    let made = 0
    const create = w.deps.createProject
    w.deps.createProject = async (...args) => {
      made++
      await new Promise((r) => setTimeout(r, 10))
      return create(...args)
    }
    const [a, b] = await Promise.all([
      successorCreate(w.deps, { fromId: 'm39', folder: 'Update 40' }, {}),
      successorCreate(w.deps, { fromId: 'm39', folder: 'Update 40' }, {})
    ])
    expect(made).toBe(1)
    expect(a.raw.projectId).toBe('p-Update 40')
    expect(b.raw.projectId).toBe('p-Update 40')
  })

  it('carries the rules, the steps and the next folder; at the first message, the block, the seed and the closed old master archived', async () => {
    const w = world()
    const s = await successorCreate(w.deps, { fromId: 'm39', folder: 'Update 40' }, { masterId: 'someone', after: 'x', firstMessage: 'Go' })
    expect(s.raw).toMatchObject({ master: true, parentId: null, projectId: 'p-Update 40', title: 'Update 40 Master', threadRules: { standing: { lines: ['Fable plans, Opus builds'] } } })
    // A successor is in no batch of its starter's.
    expect(s.raw.masterId).toBeUndefined()
    expect(s.raw.after).toBeUndefined()
    // The new row holds the rules the create carried (sessions.ts stores raw.threadRules).
    w.sessions.set('m40', { id: 'm40', threadRules: s.raw.threadRules } as SessionMeta)
    s.started({ id: 'm40' } as SessionMeta)
    expect(w.rulesSet).toEqual([['m40', { land: STEPS.land, steps: STEPS.steps, then: STEPS.then }]])
    // Nothing is archived at the create: a draft that is never sent leaves the old master as it was.
    expect(w.archived).toEqual([])
    const first = successorAtFirst(w.deps, 'm40')!
    expect(first.archive).toBe('m39')
    expect(first.seed).toMatchObject({ kind: 'thread', sessionId: 'm39' })
    expect(first.block.startsWith(SUCCESSOR_HEADING)).toBe(true)
    expect(first.block).toContain('/wt/update-39/.temp-code/threads/m39-update-39-master.md')
    expect(first.block).toContain('app_read_thread m39 reads it too')
    // The rules it carried, in words, so its first turn knows them.
    expect(first.block).toContain('Its standing rules came with you')
    expect(first.block).toContain('"Fable plans, Opus builds"')
    expect(first.block).toContain('was archived as you started')
    // The pick stays until the first row is on record: a restart before it keeps the seed and the block.
    expect(w.settings.has(SUCCESSOR_PREFIX + 'm40')).toBe(true)
    expect(successorAtFirst(w.deps, 'm40')!.seed).toMatchObject({ sessionId: 'm39' })
    // Stored: the pick is spent, and the archive it owes is on record until it ran.
    successorStored(w.deps, 'm40', first)
    expect(w.settings.has(SUCCESSOR_PREFIX + 'm40')).toBe(false)
    expect(w.settings.get(ARCHIVE_PREFIX + 'm39')).toBe('m40')
    // A self-handover's mark is kept with the first row too, so a restart before the old turn settles keeps it.
    successorStored(w.deps, 'm41', { archive: null, handover: 'm39' })
    expect(w.settings.get('successor-handover:m39')).toBe('m41')
    expect(successorAtFirst(w.deps, 'm40')).toBeNull()
  })

  it('at boot, an archive a restart cut runs only while the old batch may still close', () => {
    expect(successorArchiveDue(world().deps, 'm39')).toBe(true)
    expect(successorArchiveDue(world({ open: true }).deps, 'm39')).toBe(false)
    expect(successorArchiveDue(world({ status: 'running' }).deps, 'm39')).toBe(false)
    expect(successorArchiveDue(world().deps, 'gone')).toBe(false)
  })

  it('keeps an old master whose batch is open, or that has a turn, paused included, and tells the new one it still runs', async () => {
    for (const over of [{ open: true }, { status: 'running' as const }, { status: 'paused' as const }, { status: 'watching' as const }]) {
      const w = world(over)
      const s = await successorCreate(w.deps, { fromId: 'm39' }, {})
      // No folder asked: the old project.
      expect(s.raw.projectId).toBe('p39')
      s.started({ id: 'm40' } as SessionMeta)
      const first = successorAtFirst(w.deps, 'm40')!
      expect(first.archive).toBeNull()
      expect(first.block).toContain('"Update 39 Master" is still running')
    }
  })

  it('carries only what is ticked, and never steps nobody wrote', async () => {
    const w = world({ stated: false })
    const s = await successorCreate(w.deps, { fromId: 'm39', rules: false, notes: false }, { title: 'Update 40, again' })
    expect(s.raw.threadRules).toBeUndefined()
    expect(s.raw.title).toBe('Update 40, again')
    s.started({ id: 'm40' } as SessionMeta)
    expect(w.rulesSet).toEqual([])
    expect(successorAtFirst(w.deps, 'm40')!.seed).toBeNull()
    const unticked = world()
    const t = await successorCreate(unticked.deps, { fromId: 'm39', steps: false }, {})
    t.started({ id: 'm40' } as SessionMeta)
    expect(unticked.rulesSet).toEqual([])
  })

  it('refuses a folder for a checkout project, a thread that is not a master, and a master a job started', async () => {
    await expect(successorCreate(world({ mode: 'local' }).deps, { fromId: 'm39', folder: 'x' }, {})).rejects.toThrow(/runs in a checkout/)
    await expect(successorCreate(world().deps, { fromId: 'nope' }, {})).rejects.toThrow(/unknown master/)
    const w = world()
    w.sessions.set('m39', { ...w.sessions.get('m39')!, linkFrom: { by: 'thread' } } as unknown as SessionMeta)
    await expect(successorCreate(w.deps, { fromId: 'm39' }, {})).rejects.toThrow(/started by a job's thread/)
    // One that carries its job is followed by one that carries it: his press names the job, a thread's start brings its own mark.
    const mark = { by: 'thread' as const, host: 'h', workspaceId: 'job', projectSector: 'cosmic' }
    w.sessions.set('m39', { ...w.sessions.get('m39')!, linkFrom: mark } as unknown as SessionMeta)
    expect((await successorCreate(w.deps, { fromId: 'm39' }, {})).raw).toMatchObject({ scope: 'work', fromJob: { host: 'h', workspaceId: 'job' }, master: true })
    w.sessions.set('own', { id: 'own', linkFrom: mark } as unknown as SessionMeta)
    expect((await successorCreate(w.deps, { fromId: 'm39' }, { startedBy: 'own' })).raw).not.toHaveProperty('fromJob')
    // A thread outside the job, or of another, starts none: the notes it would carry are the job's.
    w.sessions.set('plain', { id: 'plain' } as unknown as SessionMeta)
    w.sessions.set('other', { id: 'other', linkFrom: { ...mark, workspaceId: 'other' } } as unknown as SessionMeta)
    for (const startedBy of ['plain', 'other', 'nobody']) await expect(successorCreate(w.deps, { fromId: 'm39' }, { startedBy })).rejects.toThrow(/carries a job; a thread of that job starts its successor/)
    // His limit on the run plan goes with it, carried rules or none.
    w.sessions.set('m39', { ...w.sessions.get('m39')!, threadRules: { standing: { lines: ['x'], askPlan: true } } } as unknown as SessionMeta)
    expect((await successorCreate(w.deps, { fromId: 'm39', rules: false }, {})).raw.threadRules).toEqual({ standing: { askPlan: true } })
    // That he let it start by itself is not a follower's a thread starts.
    w.sessions.set('m39', { ...w.sessions.get('m39')!, threadRules: { standing: { lines: ['x'], askPlan: false } } } as unknown as SessionMeta)
    expect((await successorCreate(w.deps, { fromId: 'm39' }, { startedBy: 'own' })).raw.threadRules).toEqual({ standing: { lines: ['x'] } })
    expect((await successorCreate(w.deps, { fromId: 'm39' }, {})).raw.threadRules).toEqual({ standing: { lines: ['x'], askPlan: false } })
    // One he opened from a job himself is his own, and follows as any.
    w.sessions.set('m39', { ...w.sessions.get('m39')!, linkFrom: { by: 'owner' } } as unknown as SessionMeta)
    await expect(successorCreate(w.deps, { fromId: 'm39' }, {})).resolves.toBeTruthy()
  })

  it('a master that starts its own successor hands over: archived when its turn ends, not at the first message', async () => {
    const w = world({ status: 'running' })
    const s = await successorCreate(w.deps, { fromId: 'm39' }, {})
    w.sessions.set('m40', { id: 'm40', startedBy: 'm39' } as SessionMeta)
    s.started({ id: 'm40' } as SessionMeta)
    const first = successorAtFirst(w.deps, 'm40')!
    expect(first).toMatchObject({ archive: null, handover: 'm39' })
    expect(first.block).toContain('handed this work to you; it is archived when its turn ends')
  })

  it('reuses a worktree project of the folder name already in the workspace', async () => {
    const w = world()
    w.projects.set('p40', { id: 'p40', workspaceId: 'w', name: 'Update 40', mode: 'worktree', branch: null, cwd: '/wt/update-40', archived: false, createdAt: 3 } as ProjectMeta)
    const s = await successorCreate(w.deps, { fromId: 'm39', folder: 'Update 40' }, {})
    expect(s.raw.projectId).toBe('p40')
  })

  it('a folder made now names the old folder’s journal in its own; a folder already there keeps its journal as it was', async () => {
    const root = mkdtempSync(join(tmpdir(), 'successor-journal-'))
    try {
      const w = world()
      const create = w.deps.createProject
      w.deps.createProject = async (workspaceId, name, mode) => {
        const p = { ...(await create(workspaceId, name, mode)), cwd: join(root, name) }
        w.projects.set(p.id, p)
        seedJournal(p) // as the host's createProject does
        return p
      }
      const made = await successorCreate(w.deps, { fromId: 'm39', folder: 'Update 40' }, {})
      const journal = journalPath(join(root, 'Update 40'))
      const log = readFileSync(journal, 'utf8').split('## Log\n\n')[1].trim().split('\n')
      expect(made.raw.projectId).toBe('p-Update 40')
      expect(log).toHaveLength(2)
      expect(log[0]).toMatch(/^- \d{4}-\d\d-\d\d — project created \(worktree null\)$/)
      expect(log[1]).toMatch(/^- \d{4}-\d\d-\d\d — follows "Update 39"; its journal: \/wt\/update-39\/\.temp-code\/PROJECT\.md$/)

      const before = readFileSync(journal, 'utf8')
      await successorCreate(w.deps, { fromId: 'm39', folder: 'Update 40' }, {})
      expect(readFileSync(journal, 'utf8')).toBe(before)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('any other thread has nothing at its first message', () => {
    expect(successorAtFirst(world().deps, 'plain')).toBeNull()
  })
})

describe('successorBlock', () => {
  it('points at app_read_thread when the old master has no project', () => {
    const from = { id: 'm1', title: 'Old', parentId: null } as SessionMeta
    expect(successorBlock(from, null, { fate: 'archived', seeded: false })).toContain('app_read_thread m1 reads its transcript')
  })
})

describe('composePreambled', () => {
  it("a successor's block alone opens with its own heading, never under the project's rules", async () => {
    const { composePreambled, stampOf, PREAMBLE_HEADING } = await import('@shared/preamble')
    const text = `${SUCCESSOR_HEADING}\n\nYou follow "Old".`
    const read = composePreambled(stampOf(text), 'Go')
    expect(read.startsWith(SUCCESSOR_HEADING)).toBe(true)
    expect(read).not.toContain(PREAMBLE_HEADING)
  })
})
