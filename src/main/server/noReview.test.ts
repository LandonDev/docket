/**
 * No thread runs a review unless one was asked for (docs/agents/reviews.md "None unless asked"): the whole text the
 * host gives each type of thread, read as its harness gets it through the real registry, in and out of a batch, for
 * Claude (a system prompt and a first message) and for harnesses on the app bridge or with no app tools at all.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { CHAPTERS } from '@shared/playbook/chapters'
import { playbookCore } from '@shared/playbook/core'
import { REVIEW_REQUEST_DESCRIPTION } from '@shared/reviewTools'
import type { PlanThread } from '@shared/runPlan'
import { NO_REVIEW, REVIEWS_OPEN } from '@shared/standingRules'
import { WORK_SETTING_KEY } from '@shared/work'
import { listedTools } from '../../../scripts/app-mcp-bridge.mjs'
import { appStartThread, setAppBridge, startPlanned } from './apptools'
import type { CheckpointStore } from './checkpoint'
import { openDb, Store } from './db'
import type { DriverCtx } from './drivers/types'
import { askLine } from './eta/restate'
import { cancelMirrors } from './mirror'
import {
  chatSpawnPrompt,
  implementerSpawnPrompt,
  orchestratorPrompt,
  planningSpawnPrompt,
  projectPlanSpawnPrompt,
  prototypeSpawnPrompt,
  researchSpawnPrompt,
  setOrchestrationRegistry
} from './orchestration'
import { SessionRegistry } from './sessions'
import { systemPromptMechanics } from './threads'

const sends = new Map<string, string>()
/** The system prompt a harness was started with, built at its boot as the real drivers build it. */
const systems = new Map<string, string>()
const boot = { prompt: (_: SessionMeta): string => '' }
vi.mock('./drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (ctx: DriverCtx) => {
      systems.set(ctx.session.id, boot.prompt(ctx.session))
      return {
        send: async (text: string) => {
          sends.set(ctx.session.id, `${sends.get(ctx.session.id) ?? ''}${text}`)
          ctx.emit({ type: 'status', status: 'running' })
        },
        interrupt: () => {},
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: Object.fromEntries(['claude', 'codex', 'muse', 'antigravity', 'cursor'].map((id) => [id, fake(id)])) }
})

const TYPES = ['chat', 'planning', 'project-plan', 'implementation', 'research', 'prototype', 'orchestration'] as const
const HARNESSES = [
  { provider: 'claude', model: 'claude-opus-5-5' },
  { provider: 'codex', model: 'gpt-6.1-sol' },
  { provider: 'muse', model: 'muse-wonder-1.0' },
  { provider: 'antigravity', model: 'gemini-4-carbon' },
  { provider: 'cursor', model: 'composer-2.5' }
] as const

/** The system prompt Claude gets by type, as drivers/claude.ts picks it. */
const CLAUDE_PROMPT: Record<(typeof TYPES)[number], (s: SessionMeta) => string> = {
  chat: chatSpawnPrompt,
  planning: planningSpawnPrompt,
  'project-plan': projectPlanSpawnPrompt,
  implementation: implementerSpawnPrompt,
  research: researchSpawnPrompt,
  prototype: prototypeSpawnPrompt,
  orchestration: orchestratorPrompt
}
boot.prompt = (s) => (s.provider === 'claude' ? CLAUDE_PROMPT[s.threadType as (typeof TYPES)[number]](s) : s.provider === 'antigravity' ? (systemPromptMechanics(s) ?? '') : '')

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-no-review-'))
  db = openDb(join(root, 'test.db'))
  const store = new Store(db)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  registry = new SessionRegistry(store)
  registry.checkpoints = { ensure: async () => {} } as unknown as CheckpointStore
  store.insertWorkspace({ id: 'w', name: 'W', path: root, git: true, createdAt: 1 })
  store.insertProject({ id: 'p', workspaceId: 'w', name: 'Rail', mode: 'local', branch: null, cwd: root, archived: false, createdAt: 1 })
  setOrchestrationRegistry(registry)
  setAppBridge({ port: 1, scriptPath: '/bridge.mjs', command: 'node', env: {} })
  sends.clear()
  systems.clear()
})
afterEach(async () => {
  setAppBridge(null)
  await registry.close()
  cancelMirrors()
  db.close()
  await rm(root, { recursive: true, force: true })
})

type Create = Parameters<SessionRegistry['create']>[0]
const make = (over: Partial<Create>): Promise<SessionMeta> => registry.create({ projectId: 'p', provider: 'claude', ...over } as Create)

/** Everything the host has this thread read before its first word: its system prompt and its first message. */
async function read(id: string): Promise<string> {
  if (!sends.has(id)) await registry.send(id, 'build it')
  return `${systems.get(id)}\n${sends.get(id)}`
}

const count = (text: string, words: string): number => text.split(words).length - 1
/** What used to send a thread to a review on its own. */
const NUDGE = /independent (?:review|read|second opinion)|a reviewer for|list each review round|review rounds? you expect|when your brief asks for one/i

function holdsOnce(text: string, where: string): void {
  expect(count(text, NO_REVIEW), where).toBe(1)
  expect(count(text, REVIEWS_OPEN), where).toBe(1)
  expect(text, where).not.toMatch(NUDGE)
}

describe('every thread reads once that no review runs unasked', () => {
  it('is one short sentence', () => {
    expect(NO_REVIEW).toBe('Reviews (/council, /sol-loop), review_request and reviewer agents: none unless the person, a standing rule, your brief, another thread or a skill you follow asks for one.')
    expect(Buffer.byteLength(NO_REVIEW)).toBeLessThanOrEqual(170)
  })

  it('outside a batch, whatever its type and harness', async () => {
    for (const harness of HARNESSES)
      for (const threadType of TYPES) {
        const text = await read((await make({ ...harness, threadType })).id)
        holdsOnce(text, `${harness.provider} ${threadType}`)
        expect(text).not.toContain('If so:')
      }
  })

  it("in a batch, at the head of the rules' review line and nowhere else", async () => {
    const master = await make({ threadType: 'chat', master: true })
    for (const harness of HARNESSES)
      for (const threadType of TYPES) {
        const text = await read((await make({ ...harness, threadType, masterId: master.id } as Partial<Create>)).id)
        holdsOnce(text, `${harness.provider} ${threadType}`)
        expect(text).toContain(`\n- ${NO_REVIEW} If so: pass when each reviewer it has reaches its score, Opus 9 and Sol 8; stop after 2 rounds`)
      }
  })

  it('in a Work thread, whose batch rules say nothing of reviews', async () => {
    const master = await make({ threadType: 'chat', master: true, scope: 'work', projectId: undefined } as Partial<Create>)
    for (const harness of HARNESSES.slice(0, 2)) {
      holdsOnce(await read((await make({ ...harness, threadType: 'implementation', scope: 'work', projectId: undefined } as Partial<Create>)).id), `${harness.provider} work`)
      holdsOnce(await read((await make({ ...harness, threadType: 'implementation', scope: 'work', projectId: undefined, masterId: master.id } as Partial<Create>)).id), `${harness.provider} work, in a batch`)
    }
  })

  it('in a master, and once where his playbook page sets the bar', async () => {
    for (const harness of HARNESSES.slice(0, 2)) holdsOnce(await read((await make({ ...harness, threadType: 'chat', master: true })).id), `${harness.provider} master`)
    registry.setPlaybook(null, { review: { opus: 9, sol: 0, rounds: 3 }, lines: [] })
    for (const harness of HARNESSES.slice(0, 2)) {
      const text = await read((await make({ ...harness, threadType: 'chat', master: true })).id)
      holdsOnce(text, `${harness.provider} master with a page`)
      expect(text).toContain('Opus 9 and Sol 0; stop after 3 rounds')
    }
  })

  it('with no rounds allowed, a batch thread reads the stronger line alone', async () => {
    const master = await make({ threadType: 'chat', master: true })
    registry.patchStanding(master.id, { review: { rounds: 0 } })
    for (const harness of HARNESSES) {
      const text = await read((await make({ ...harness, threadType: 'implementation', masterId: master.id } as Partial<Create>)).id)
      expect(text).toContain('- Reviews (/council, /sol-loop) or any other review: skip them, even where your brief asks for one.')
      expect(text).not.toContain(NO_REVIEW)
      expect(count(text, REVIEWS_OPEN)).toBe(1)
    }
  })
})

describe('nothing adds a review for a thread', () => {
  it("a run plan's thread and a finished plan's build start on their brief alone", async () => {
    const master = await make({ threadType: 'chat', master: true })
    const row = { id: 'a', round: 'r1', title: 'Rail', threadType: 'implementation', brief: { sha: 'x', chars: 8, head: 'build it' } } as unknown as PlanThread
    const started = await startPlanned(registry, master.id, row, null, 'build it', '')
    if (!('sessionId' in started)) throw new Error(JSON.stringify(started))
    holdsOnce(await read(started.sessionId!), 'planned')

    const plan = await make({ threadType: 'planning', masterId: master.id } as Partial<Create>)
    await registry.send(plan.id, 'plan it')
    const { mkdir, writeFile } = await import('node:fs/promises')
    const { dirname } = await import('node:path')
    const path = registry.get(plan.id)!.planPath!
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, '# Plan: the rail\n\nDo it.\n')
    holdsOnce(await read((await registry.implementPlan(plan.id)).id), 'the build of a plan')
  })

  it('app_start_thread adds no word to a brief that names none', async () => {
    const chat = await make({ threadType: 'chat' })
    const started = await appStartThread(registry, registry.get(chat.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'build it', title: 'Child' })
    if (typeof started === 'string') throw new Error(started)
    holdsOnce(await read(started.threadId), 'started by a chat')
  })

  it('the ask for a missing landing asks for no review', () => {
    expect(askLine({ why: 'stages', stages: 'rounds' })).toContain("a review's rounds only where one was asked for")
    expect(askLine({ why: 'stages', stages: 'landing' })).not.toMatch(/review/i)
  })

  it('review_request says it is for a review that was asked for, in both lists', () => {
    expect(REVIEW_REQUEST_DESCRIPTION).toMatch(/^Only when a review was asked for\. /)
    const bridge = (listedTools('', false, false, true) as { name: string; description: string }[]).find((t) => t.name === 'review_request')
    expect(bridge?.description).toBe(REVIEW_REQUEST_DESCRIPTION)
  })

  it('the playbook has a master order none unless he asks', () => {
    expect(playbookCore()).toContain('Order no review unless he asks.')
    const chapter = (id: string): string => CHAPTERS.find((c) => c.id === id)!.text
    expect(chapter('reviews')).toContain('None by default. No thread runs a review, and you order none')
    expect(chapter('reviews')).toContain('Never add one to a brief on your own.')
    for (const c of CHAPTERS) expect(c.text, c.id).not.toMatch(/runs its own review|gets his bar|a second opinion is for/)
    expect(chapter('tools')).toContain('- review_request: only when he asks for a review:')
  })
})
