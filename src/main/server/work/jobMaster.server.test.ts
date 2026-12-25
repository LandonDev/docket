import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { E2E_APP_TOKEN_SEED, withAppToken } from '../../../../scripts/lib/appToken'
import { localUrl, openClient, type ProbeClient } from '../../../../scripts/lib/connectProbe'
import type { BatchState } from '@shared/contract-batch'
import type { Review } from '@shared/contract-reviews'
import type { SessionMeta } from '@shared/events'
import { windowText } from '@shared/windowProof'
import type { RunningServer } from '../index'
import { StandIns } from './home/standIn'

/**
 * A master he started in a repo of a job, on a real host of its own (docs/agents/master-threads.md "A master that
 * carries a job"): real sockets, database, git, gate queue and Codex driver, with a stand-in for the codex program
 * alone. It files a run plan, which begins by itself; asks Council about the child's branch and reads the score; the
 * child lands past its merge review; and the gate he set runs early on the master's word.
 */
const SECRET = 'this-boot-window-secret'
const MODEL = 'gpt-6.3-astra'
let server: RunningServer
let root: string
let window: ProbeClient

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim()

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'job-master-'))
  const bin = join(root, 'bin')
  mkdirSync(bin)
  const fake = join(import.meta.dirname, '..', 'drivers', 'fixtures', 'fake-reviewer.mjs')
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\nexec ${process.execPath} ${fake} "$@"\n`)
  chmodSync(join(bin, 'codex'), 0o755)
  const home = join(root, 'home')
  mkdirSync(home)
  for (const [k, v] of Object.entries({ HOME: home, SHELL: '/bin/sh', PATH: `${bin}${delimiter}${process.env.PATH}`, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'), TEMP_CODE_WARM_HARNESS: '0', TEMP_CODE_HEADLESS: '1', TEMP_CODE_USER_DATA: root, TEMP_CODE_APP_TOKEN_SEED: E2E_APP_TOKEN_SEED, TEMP_CODE_THREAD: '', TEMP_CODE_INSTANCE: '' })) vi.stubEnv(k, v)
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in tests')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  mkdirSync(join(root, 'out', 'renderer'), { recursive: true })
  writeFileSync(join(root, 'out', 'renderer', 'index.html'), '<!doctype html>')
  // The stdio bridge's script, where the app's own folder holds it.
  symlinkSync(join(import.meta.dirname, '..', '..', '..', '..', 'scripts'), join(root, 'scripts'))
  // No LifeOS sign-in on this copy: the words of it a job's start asks for, here and once the host is up (`jobWaits`).
  vi.spyOn(StandIns.prototype as unknown as { ready(): void }, 'ready').mockImplementation(() => {})
  const { startServer } = await import('../index')
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, windowSecret: SECRET, operator: () => false })
  server.registry.jobWaits = () => null
  window = await openClient(localUrl(server), 20_000, { hello: true })
  window.say(windowText(SECRET))
}, 120_000)

afterAll(async () => {
  window?.close()
  await server?.close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  if (root) rmSync(root, { recursive: true, force: true })
})

const ask = async <T>(method: string, params: unknown, ms = 30_000): Promise<T> => {
  const { frame } = await window.request(method, withAppToken(method, params), ms)
  if (!frame?.ok) throw new Error(`${method}: ${frame?.error ?? 'no answer'}`)
  return frame.result as T
}

it('files its plan, which begins; has a child reviewed with a score; lands it; and runs the gate he set', async () => {
  const repo = join(root, 'game')
  mkdirSync(join(repo, 'scripts'), { recursive: true })
  git(root, 'init', '-q', '-b', 'master', repo)
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'game', scripts: { typecheck: 'true' } }))
  writeFileSync(join(repo, 'scripts', 'gate.ts'), "console.log('✓ the gate he set ran in ' + process.cwd())\n")
  writeFileSync(join(repo, 'shop.txt'), 'gems 10\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'first')

  await ask('work.set', { enabled: true })
  const job = await ask<{ id: string }>('workspace.create', { kind: 'work', sector: 'cosmic', name: 'Cosmic' })
  const code = await ask<{ id: string }>('workspace.create', { path: repo, name: 'game' })
  const project = await ask<{ id: string }>('project.create', { workspaceId: code.id, name: 'game', mode: 'local' })
  const host = server.environmentId
  await ask('work.links.set', { workWorkspaceId: job.id, code: { host, workspaceId: code.id, name: 'game' }, linked: true })
  await ask('review.set', { projectId: project.id, settings: { beforeMerge: true, provider: 'codex', model: MODEL, reasoning: 'high', blockOn: 'confirmed', maxMinutes: 5 } })

  const master = await ask<SessionMeta>('session.create', { provider: 'codex', model: MODEL, reasoning: 'high', permission: 'auto', threadType: 'chat', master: true, title: 'Update 42 Master', projectId: project.id, scope: 'work', fromJob: { host, workspaceId: job.id } })
  expect(server.registry.get(master.id)!.linkFrom).toMatchObject({ by: 'thread', projectSector: 'cosmic' })
  await ask('batch.setRules', { masterId: master.id, rules: { steps: [{ id: 'land', name: 'Land', kind: 'land' }, { id: 'gate', name: 'Gate', kind: 'gate' }] } })

  const filed = await ask<string>('app.planThreads', { sessionId: master.id, threads: [{ id: 'shop', title: 'Fix the shop', threadType: 'implementation', brief: 'Raise the gem price.', model: MODEL, provider: 'codex', reasoning: 'high' }] })
  expect(filed).toMatch(/It begins now, by itself/)
  const child = await vi.waitFor(() => {
    const found = server.registry.list().find((s) => s.masterId === master.id && !s.parentId)
    expect(found).toBeTruthy()
    return found!
  }, 30_000)
  expect(child).toMatchObject({ title: 'Fix the shop', projectId: project.id, linkFrom: { by: 'thread', projectSector: 'cosmic' } })
  await vi.waitFor(() => expect(['idle', 'done']).toContain(server.registry.get(child.id)!.status), 60_000)

  writeFileSync(join(child.cwd, 'shop.txt'), 'gems 20\n')
  git(child.cwd, 'commit', '-qam', 'Raise the gem price')
  const said = await ask<string>('app.reviewRequest', { sessionId: master.id, branch: git(child.cwd, 'branch', '--show-current') }, 90_000)
  console.log(`review_request answered its master:\n${said}\n`)
  expect(said).toMatch(/PASSED round 1 .*on .*Astra 9/)
  const { reviews } = await ask<{ reviews: { id: string }[] }>('reviews.list', { scope: 'master', id: master.id })
  const review = await ask<Review>('reviews.get', { id: reviews[0].id })
  console.table(review.rounds[0].seats.map((s) => ({ seat: s.label, state: s.state, score: s.score, why: s.why, fence: s.fence })))
  expect(review).toMatchObject({ sessionId: child.id, masterId: master.id, state: 'passed' })
  const seat = server.registry.get(review.rounds[0].seats.find((s) => s.state === 'scored')!.reviewerId!)!
  expect(seat).toMatchObject({ agentType: 'reviewer', parentId: child.id, linkFrom: child.linkFrom })

  const landed = await ask<string>('app.mergeBranch', { sessionId: child.id, push: false }, 90_000)
  console.log(`merge_branch answered the child:\n${landed.split('\n')[0]}\n`)
  expect(git(repo, 'show', 'master:shop.txt')).toBe('gems 20')

  // The batch's own end may have begun the same gate: either way it is his step, in his checkout.
  console.log(`batch_gate answered its master:\n${await ask<string>('app.batchGate', { sessionId: master.id, notes: 'words of the thread' })}\n`)
  const batch = await vi.waitFor(async () => {
    const now = await ask<BatchState>('batch.get', { masterId: master.id })
    expect(now.steps.find((s) => s.id === 'gate')).toMatchObject({ status: 'passed' })
    return now
  }, 60_000)
  console.table(batch.steps.map((s) => ({ step: s.name, status: s.status, detail: s.detail })))
  expect(batch.steps.find((s) => s.id === 'gate')!.log.join('\n')).toContain('the gate he set ran in')
}, 300_000)
