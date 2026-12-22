import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configure } from 'aliax-core'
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
    return { PATH: process.env.PATH, FAKE_AGY_TRANSCRIPT: transcript.startsWith('/') ? transcript : fixture(transcript), FAKE_AGY_SEEN: `${play.seen}.${play.starts++}` }
  }
}))
// The app's tools need the server's bridge process; here agy runs without them, while the host still counts the thread as reaching them.
vi.mock('./harness/antigravityTools', async (actual) => ({ ...(await actual<Record<string, unknown>>()), startAppTools: async () => null }))
vi.mock('./index', async () => ({ BUILT_IN_DRIVERS: { antigravity: (await import('./antigravity')).antigravityDriver } }))
// The title after a first turn is a Claude one-shot that also reads harnessEnv: it would spend a start of `play`.
vi.mock('./title', () => ({ generateTitle: async () => null }))

const { openDb, Store } = await import('../db')
const { SessionRegistry } = await import('../sessions')
const { storeWorkspaceKeys } = await import('../workspaceKeys')
const { setOrchestrationRegistry } = await import('../orchestration')
const { cancelMirrors } = await import('../mirror')
const { configureAntigravityProfiles, profileDir } = await import('../antigravityProfiles')
const { AGY_SESSION_LOST } = await import('./antigravity')
const { setAppBridge } = await import('../apptools')
const { NOTES_REMINDER_CONTEXT, STEER_MECHANICS } = await import('../notesPrompts')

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
  registry.awayKeyOf = storeWorkspaceKeys(store, 'env_test', () => [])
  setOrchestrationRegistry(registry)
  const ws = join(root, 'repo')
  mkdirSync(ws)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: null, cwd: ws, archived: false, createdAt: 1 })
  // The app configures aliax-core at boot; a limit agy reports is charged to this host's Antigravity row (agyRowOf).
  configure({ dataDir: join(root, 'aliax'), secrets: { mode: 'fileKey' }, environmentId: 'env_test', fetch: async () => { throw new Error('unexpected network') } })
  configureAntigravityProfiles({ root: join(root, 'antigravity-accounts') })
  profileDir('spare')
})
afterEach(async () => {
  setAppBridge(null)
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

  it('Full access with Away on (the box, 2026-12-10): still no card and no "Allowed while away" row per command', async () => {
    away.enabled = true
    const id = await thread('auto', ['1.5.26/turn-approval.jsonl'])
    await registry.send(id, 'clean the build folder')
    await waitFor(() => said(id).includes('Removed build.'), 'the turn')
    expect(sent().find((f) => f.method === undefined)?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'proceed_once' } })
    expect(rows(id).some((e) => e.type === 'approval-request' || e.type === 'notice')).toBe(false)
    expect(away.count).not.toHaveBeenCalled()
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
    // agy's own title is not passed for a command: the card's line is built from the tool and its input (shared/approvalLine.ts).
    expect(card).toMatchObject({ toolName: 'Bash', callId: 'tc-rm-1', input: { command: 'rm -rf build' } })
    expect(card).not.toHaveProperty('title')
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
    // The host's books (AccountsService): the limit is charged to this host's first Antigravity row, and the card reads its reset from there.
    let opens: number | null = null
    const observeQuota = vi.fn((_p: unknown, _account: unknown, _w: unknown, resetsAt: number) => void (opens = resetsAt))
    registry.limits = {
      routeFor: () => ({ route: null, current: null }),
      failover: async () => null,
      observeQuota,
      opensRead: () => (opens === null ? null : { at: opens, asOf: null })
    }
    const id = await thread('edits', ['1.5.26/turn-quota.jsonl'])
    const before = Date.now()
    await registry.send(id, 'keep going')
    await waitFor(() => of(id, 'error').length === 1, 'the error row')
    expect(observeQuota).toHaveBeenCalledWith('antigravity', 'spare@env_test', '5h', opens)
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

  it("agy's system prompt carries the standing mechanics and the first message leaves them out", async () => {
    setAppBridge({ port: 1, scriptPath: '/bridge.mjs', command: 'node', env: {} })
    const id = await thread('edits', ['1.5.26/turn-stream.jsonl'])
    await registry.send(id, 'say hello')
    await waitFor(() => said(id).includes('Hello from Gemini.') && store.getSession(id)?.status === 'idle', 'the turn')
    const opened = sent().find((f) => f.method === 'session/new')?.params as { _meta?: { antigravity?: { systemPrompt?: { append?: string } } } }
    const append = opened._meta?.antigravity?.systemPrompt?.append ?? ''
    expect(append).toContain(STEER_MECHANICS)
    expect(append).toContain('update_notes')
    const prompt = (sent().find((f) => f.method === 'session/prompt')?.params?.prompt as Array<{ text: string }>)[0].text
    expect(prompt).toContain('<thread-instructions>')
    expect(prompt).toContain('say hello')
    expect(prompt).not.toContain(STEER_MECHANICS)
  })

  it('an agy that offers no append reads the mechanics ahead of its first prompt', async () => {
    setAppBridge({ port: 1, scriptPath: '/bridge.mjs', command: 'node', env: {} })
    const plain = join(root, 'no-append.jsonl')
    const lines = readFileSync(fixture('1.5.26/open.jsonl'), 'utf8').replace(/"systemPrompt":\{"append":true\}/, '"systemPrompt":{"append":false}')
    expect(lines).toContain('"append":false')
    writeFileSync(plain, lines)
    const stream = readFileSync(fixture('1.5.26/turn-stream.jsonl'), 'utf8').replace('"file":"open.jsonl"', '"file":"no-append.jsonl"')
    writeFileSync(join(root, 'turn-no-append.jsonl'), stream)
    const id = await thread('edits', [join(root, 'turn-no-append.jsonl')])
    await registry.send(id, 'say hello')
    await waitFor(() => said(id).includes('Hello from Gemini.'), 'the turn')
    expect(sent().find((f) => f.method === 'session/new')?.params?._meta).toBeUndefined()
    const prompt = (sent().find((f) => f.method === 'session/prompt')?.params?.prompt as Array<{ text: string }>)[0].text
    expect(prompt).toContain(STEER_MECHANICS)
    expect(prompt.indexOf(STEER_MECHANICS)).toBeLessThan(prompt.indexOf('say hello'))
  })

  it('a host line starts no turn: held through a turn waiting on his card, it rides his next message', async () => {
    const id = await thread('safe', ['1.5.26/turn-approval.jsonl'])
    await registry.send(id, 'clean the build folder')
    await waitFor(() => of(id, 'approval-request').length === 1, 'the card')
    registry.whisper(id, '<host-line>Your notes are stale.</host-line>')
    await registry.approve(id, of(id, 'approval-request')[0].requestId, false)
    await waitFor(() => store.getSession(id)?.status === 'idle', 'idle')
    await new Promise((r) => setTimeout(r, 200))
    const prompts = (): Array<{ params?: Record<string, unknown> }> => sent().filter((f) => f.method === 'session/prompt')
    expect(prompts()).toHaveLength(1)
    expect(JSON.stringify(prompts()[0].params)).not.toContain('Your notes are stale.')
    // The fake has played its transcript; the frame it records is what agy would read.
    void registry.send(id, 'what next?').catch(() => undefined)
    await waitFor(() => prompts().length === 2, 'the next prompt')
    const text = (prompts()[1].params?.prompt as Array<{ text: string }>)[0].text
    expect(text).toContain('Your notes are stale.')
    expect(text).toContain('what next?')
  })

  it("a host line mid-turn goes into agy's open prompt as a steer, and nothing is held for the next message", async () => {
    const id = await thread('safe', ['1.5.26/turn-steer.jsonl'])
    await registry.send(id, 'write the report')
    await waitFor(() => of(id, 'assistant-text').some((e) => e.text.includes('Drafting')), 'the first words')
    registry.whisper(id, '<host-line>A batch thread landed.</host-line>')
    await waitFor(() => store.getSession(id)?.status === 'idle', 'idle')
    const prompts = sent().filter((f) => f.method === 'session/prompt')
    expect(prompts).toHaveLength(2)
    expect(JSON.stringify(prompts[1].params)).toContain('A batch thread landed.')
    expect(registry.heldNotices(id)).toEqual([])
    expect(of(id, 'turn-complete')).toHaveLength(1)
  })

  it('his steer mid-turn is stamped received in the turn, never "as its own turn"', async () => {
    const id = await thread('safe', ['1.5.26/turn-steer.jsonl'])
    await registry.send(id, 'write the report')
    await waitFor(() => of(id, 'assistant-text').some((e) => e.text.includes('Drafting')), 'the first words')
    expect(registry.queueAdd(id, 'make it short', { steer: true }).kind).toBe('steered')
    await waitFor(() => store.getSession(id)?.status === 'idle', 'idle')
    expect(of(id, 'steer').at(-1)).toMatchObject({ state: 'received', how: 'in-turn' })
    expect(of(id, 'steer').some((e) => e.how === 'next-turn')).toBe(false)
  })

  it("Away turned on mid-turn reaches agy's open prompt, never as a send of its own", async () => {
    const id = await thread('safe', ['1.5.26/turn-steer.jsonl'])
    await registry.send(id, 'write the report')
    await waitFor(() => of(id, 'assistant-text').some((e) => e.text.includes('Drafting')), 'the first words')
    away.enabled = true
    registry.awayChanged({ any: true, moved: true, has: () => true })
    await waitFor(() => store.getSession(id)?.status === 'idle', 'idle')
    const prompts = sent().filter((f) => f.method === 'session/prompt')
    expect(prompts).toHaveLength(2)
    expect(JSON.stringify(prompts[1].params)).toContain('<away')
    expect(of(id, 'error')).toEqual([])
  })

  it('a thread watching the command agy holds its prompt for takes his next message as a turn into that prompt', async () => {
    const id = await thread('auto', ['1.5.26/turn-background-message.jsonl'])
    await registry.send(id, 'start the dev server')
    await waitFor(() => store.getSession(id)?.status === 'watching', 'watching')
    expect(of(id, 'background-tasks').at(-1)?.items?.map((i) => i.callId)).toEqual(['call_dev_1'])
    await registry.send(id, 'what port?')
    await waitFor(() => store.getSession(id)?.status === 'idle', 'idle')
    expect(sent().filter((f) => f.method === 'session/prompt')).toHaveLength(2)
    expect(said(id)).toContain('Port 5173.')
    expect(of(id, 'error')).toEqual([])
  })

  it('the notes reminder near the window is held for his next message, not steered into the turn', async () => {
    const id = await thread('safe', ['1.5.26/turn-compact.jsonl'])
    await registry.send(id, 'long work')
    await waitFor(() => store.getSession(id)?.status === 'idle', 'idle')
    expect(registry.heldNotices(id)).toContain(NOTES_REMINDER_CONTEXT)
    expect(sent().filter((f) => f.method === 'session/prompt')).toHaveLength(1)
  })
})
