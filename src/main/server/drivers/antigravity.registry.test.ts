import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'

// The registry with the REAL antigravity driver over the stand-in agy
// (harness/antigravityFakeAcp.mjs): what the driver unit tests cannot show,
// since there the registry's half is a stub. Who answers agy's asks at Full
// access and while Away is the registry's rule (`requestApproval`,
// @shared/away `decideAsk`), the one every provider follows.
const scratch = mkdtempSync(join(tmpdir(), 'agy-registry-'))
const fakeBin = join(scratch, 'agy')
const fakeScript = join(process.cwd(), 'src/main/server/drivers/harness/antigravityFakeAcp.mjs')
writeFileSync(fakeBin, `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`)
chmodSync(fakeBin, 0o755)
const fixture = (name: string): string => join(process.cwd(), 'src/main/server/drivers/fixtures/antigravity', name)

/** The transcripts the next starts play, in order; the last one repeats. */
const play = { transcripts: [] as string[], seen: '', starts: 0 }
vi.mock('./binaries', async () => ({
  ...(await vi.importActual<typeof import('./binaries')>('./binaries')),
  resolveAgyBinary: async () => ({ path: fakeBin, version: '1.5.26' }),
  harnessEnv: async () => {
    const transcript = play.transcripts[Math.min(play.starts, play.transcripts.length - 1)]
    return { PATH: process.env.PATH, FAKE_AGY_TRANSCRIPT: fixture(transcript), FAKE_AGY_SEEN: `${play.seen}.${play.starts++}` }
  }
}))
vi.mock('./index', async () => ({ BUILT_IN_DRIVERS: { antigravity: (await import('./antigravity')).antigravityDriver } }))

const { openDb, Store } = await import('../db')
const { SessionRegistry } = await import('../sessions')
const { setOrchestrationRegistry } = await import('../orchestration')
const { cancelMirrors } = await import('../mirror')
const { configureAntigravityProfiles, profileDir } = await import('../antigravityProfiles')
const { AGY_SESSION_LOST } = await import('./antigravity')

const SID = '5f0c1a52-7d0e-4c1b-9a53-2f6f0f4e9b11'
let root = ''
let db: ReturnType<typeof openDb>
let store: InstanceType<typeof Store>
let registry: InstanceType<typeof SessionRegistry>
const away = { enabled: false, on: (): boolean => away.enabled, count: vi.fn() }

beforeEach(() => {
  away.enabled = false
  away.count.mockClear()
  root = mkdtempSync(join(tmpdir(), 'agy-reg-run-'))
  play.transcripts = []
  play.starts = 0
  play.seen = join(root, 'seen')
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.away = away
  setOrchestrationRegistry(registry)
  const ws = join(root, 'repo')
  mkdirSync(ws)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: null, cwd: ws, archived: false, createdAt: 1 })
  configureAntigravityProfiles({ root: join(root, 'antigravity-accounts') })
  profileDir('spare')
})
afterEach(async () => {
  await registry.close()
  cancelMirrors()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const rows = (id: string): AgentEvent[] => store.eventsAfter(id, 0).map((r) => r.event)
const of = <T extends AgentEvent['type']>(id: string, type: T) => rows(id).filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)
const said = (id: string): string => of(id, 'assistant-text').filter((e) => !e.delta).map((e) => e.text).join('')
/** What the client sent the nth agy it started. */
const sent = (start = 0): Array<{ method?: string; id?: unknown; params?: Record<string, unknown>; result?: unknown }> =>
  readFileSync(`${play.seen}.${start}`, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((l) => !('started' in l))
const waitFor = async (pred: () => boolean, label: string, ms = 15_000): Promise<void> => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    try {
      if (pred()) return
    } catch {
      // the record file is not there yet
    }
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error(`timed out waiting for ${label}`)
}

async function thread(permission: 'safe' | 'edits' | 'auto', transcripts: string[]): Promise<string> {
  play.transcripts = transcripts
  const s = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'antigravity', model: 'gemini-4-carbon', reasoning: 'high', permission })
  expect(s.provider).toBe('antigravity')
  expect(s.permission).toBe(permission)
  return s.id
}

describe('the registry over the real antigravity driver', () => {
  it('Full access answers agy\'s ask by itself: no card, no notice, and agy gets its allow-once option', async () => {
    const id = await thread('auto', ['1.5.26/turn-approval.jsonl'])
    await registry.send(id, 'clean the build folder')
    await waitFor(() => said(id).includes('Removed build.'), 'the turn')
    expect(sent().find((f) => f.method === undefined)).toEqual({ jsonrpc: '2.0', id: 9001, result: { outcome: { outcome: 'selected', optionId: 'proceed_once' } } })
    expect(rows(id).some((e) => e.type === 'approval-request' || e.type === 'approval-resolved' || e.type === 'notice')).toBe(false)
    expect(away.count).not.toHaveBeenCalled()
    expect(store.getSession(id)?.nativeId).toBe(SID)
    await waitFor(() => store.getSession(id)?.status === 'idle', 'idle')
  })

  it('Away answers it too, on a Supervised thread, with its one quiet row', async () => {
    away.enabled = true
    const id = await thread('safe', ['1.5.26/turn-approval.jsonl'])
    await registry.send(id, 'clean the build folder')
    await waitFor(() => said(id).includes('Removed build.'), 'the turn')
    expect(sent().find((f) => f.method === undefined)?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'proceed_once' } })
    expect(of(id, 'approval-request')).toEqual([])
    expect(of(id, 'notice').map((n) => n.message)).toEqual(['Allowed while away: Run rm -rf build?'])
    expect(away.count).toHaveBeenCalledTimes(1)
  })

  it('with nobody answering for him the ask is his card, and his Deny sends agy its reject option', async () => {
    const id = await thread('safe', ['1.5.26/turn-approval.jsonl'])
    await registry.send(id, 'clean the build folder')
    await waitFor(() => of(id, 'approval-request').length === 1, 'the card')
    const card = of(id, 'approval-request')[0]
    expect(card).toMatchObject({ toolName: 'Bash', title: 'Run rm -rf build?', callId: 'tc-rm-1', input: { command: 'rm -rf build' } })
    expect(store.getSession(id)?.status).toBe('waiting')
    await registry.approve(id, card.requestId, false)
    await waitFor(() => sent().some((f) => f.method === undefined), 'the answer')
    expect(sent().find((f) => f.method === undefined)?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'cancel' } })
  })

  it('a signed-out agy lands as a row whose failure is "Not signed in to Antigravity"', async () => {
    const id = await thread('edits', ['1.5.26/signed-out.jsonl'])
    await registry.send(id, 'hello').catch(() => undefined)
    await waitFor(() => of(id, 'error').length === 1, 'the error row')
    const error = of(id, 'error')[0]
    expect(error.message).toBe('Antigravity is not signed in on this computer: Authentication required')
    expect(error.failure).toMatchObject({ kind: 'oauth_expired', summary: 'Not signed in to Antigravity', account: null })
    expect(store.getSession(id)?.nativeId).toBeNull()
  })

  it('a quota stop lands as a limit with the window and the reset agy gave', async () => {
    const id = await thread('edits', ['1.5.26/turn-quota.jsonl'])
    const before = Date.now()
    await registry.send(id, 'keep going')
    await waitFor(() => of(id, 'error').length === 1, 'the error row')
    const failure = of(id, 'error')[0].failure
    expect(failure).toMatchObject({ kind: 'rate_limited', summary: 'The Google account hit its Antigravity 5-hour limit', limit: { window: '5h' } })
    expect(failure?.limit?.resetsAt).toBeGreaterThanOrEqual(before + 15_123_000 - 1_000)
    expect(failure?.limit?.resetsAt).toBeLessThanOrEqual(Date.now() + 15_123_000)
  })

  it("a session agy has no record of: the id is forgotten and a fresh session gets the thread's own transcript", async () => {
    const id = await thread('edits', ['1.5.26/turn-stream.jsonl', '1.5.26/resume-lost.jsonl', '1.5.26/turn-stream.jsonl'])
    await registry.send(id, 'say hello')
    await waitFor(() => said(id).includes('Hello from Gemini.') && store.getSession(id)?.status === 'idle', 'the first turn')
    expect(store.getSession(id)?.nativeId).toBe(SID)
    // The harness is put down (a restart); the next message finds agy with no such session.
    await registry.restart(id)
    await registry.send(id, 'and again').catch(() => undefined)
    await waitFor(() => of(id, 'error').some((e) => e.message === AGY_SESSION_LOST), 'the lost row')
    // The registry starts over: a new agy, a new session, the conversation so far as context.
    await waitFor(() => sent(2).some((f) => f.method === 'session/prompt'), 'the fresh session', 20_000)
    expect(sent(1).map((f) => f.method)).toEqual(['initialize', 'authenticate', 'session/resume'])
    expect(sent(2).map((f) => f.method).slice(0, 3)).toEqual(['initialize', 'authenticate', 'session/new'])
    const prompt = (sent(2).find((f) => f.method === 'session/prompt')?.params?.prompt as Array<{ text: string }>)[0].text
    expect(prompt).toContain('say hello')
    expect(prompt).toContain('Hello from Gemini.')
    expect(prompt).toContain('<continue-run>')
  }, 40_000)
})
