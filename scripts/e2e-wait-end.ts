/**
 * A waiting command ends when its background task does (waitEnd.ts, sessions.ts `endWait`, the claude driver's
 * `endWait`), timed on the real Claude CLI under a real registry. The model is a stand-in on the loopback
 * (scripts/lib/scriptedModel.ts) that says the same calls every time, so the run needs no account, costs nothing and
 * can be repeated on an older commit for the time before. Its own HOME, data folder and work folder, all new.
 *
 * Three threads, each with a 5 s task in the background and then a foreground wait:
 *   sleep    `tail; sleep 120; tail` of the task's log (a call that starts with a long sleep never runs: longSleep.ts)
 *   loop     a loop on a line the task's log never gets, since the task failed
 *   other    `tail; sleep 30; tail` of the log of a second task that still runs: left alone
 * Run: bun run script:e2e-wait-end
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EventRow } from '../src/shared/events'
import { scriptedModel, type Block, type ModelRequest } from './lib/scriptedModel'

if (!process.env.WAIT_END_ROOT) {
  // Again in an environment of its own: nothing of this computer's Claude settings, accounts or gateway is reached.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-wait-end-')))
  mkdirSync(join(root, 'home'))
  const env = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, HOME: join(root, 'home'), WAIT_END_ROOT: root, TEMP_CODE_DIRECT_PROVIDERS: 'claude', ANTHROPIC_AUTH_TOKEN: 'stand-in', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
  const run = spawnSync(process.execPath, ['--preload', join(import.meta.dir, 'lib/electron-stub.ts'), import.meta.path], { env: env as NodeJS.ProcessEnv, stdio: 'inherit' })
  rmSync(root, { recursive: true, force: true })
  process.exit(run.status ?? 1)
}
const root = process.env.WAIT_END_ROOT

const bash = (id: string, command: string, extra: object = {}): Block => ({ type: 'tool_use', id, name: 'Bash', input: { command, ...extra } })
const back = { run_in_background: true }
const CASES = {
  sleep: [[bash('sleep_task', `sleep 5; echo built ok > ${root}/sleep.log`, back)], [bash('sleep_wait', `tail -1 ${root}/sleep.log; sleep 120; tail -3 ${root}/sleep.log`, { timeout: 300_000 })]],
  loop: [[bash('loop_task', `sleep 5; echo build FAILED > ${root}/loop.log; exit 3`, back)], [bash('loop_wait', `until grep -q PASSED ${root}/loop.log; do sleep 5; done; tail -3 ${root}/loop.log`, { timeout: 120_000 })]],
  other: [
    [bash('other_task', `sleep 5; echo a > ${root}/other-a.log`, back), bash('other_long', `sleep 60; echo b > ${root}/other-b.log`, back)],
    [bash('other_wait', `tail -1 ${root}/other-b.log; sleep 30; tail -3 ${root}/other-b.log; echo waited`, { timeout: 300_000 })]
  ]
} satisfies Record<string, Block[][]>
type Case = keyof typeof CASES
const names = Object.keys(CASES) as Case[]

const asked = new Map<Case, ModelRequest[]>(names.map((n) => [n, []]))
const model = await scriptedModel((request) => {
  const name = names.find((n) => request.all.includes(`case-${n}`))
  if (!name) return [{ type: 'text', text: 'ok' }]
  const mine = asked.get(name)!
  mine.push(request)
  return CASES[name][mine.length - 1] ?? [{ type: 'text', text: 'done' }]
})
process.env.ANTHROPIC_BASE_URL = model.url

const { openDb, Store } = await import('../src/main/server/db')
const { SessionRegistry } = await import('../src/main/server/sessions')
const { setOrchestrationRegistry } = await import('../src/main/server/orchestration')
const { setAppToolsRegistry } = await import('../src/main/server/apptools')
const { wireRuns } = await import('../src/main/server/runWiring')

const store = new Store(openDb(join(root, 'app.db')))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'
const { runWatch } = wireRuns({ registry, row: (id) => registry.rowOf(id), pastTask: () => null, serves: () => false })

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`)
  if (!ok) failures++
}
const secs = (ms: number): string => `${(ms / 1000).toFixed(1)} s`

async function run(name: Case): Promise<void> {
  const cwd = join(root, name)
  mkdirSync(cwd)
  const { id } = await registry.create({ provider: 'claude', model: 'claude-opus-5-5', agentType: 'implementer', permission: 'auto', cwd, threadType: 'chat', parentId: null })
  const rows = (): EventRow[] => registry.eventsAfter(id, 0)
  const at = (pred: (r: EventRow) => boolean): number | undefined => rows().find(pred)?.ts
  await registry.send(id, `case-${name}`)
  const wait = `${name}_wait`
  const until = Date.now() + 200_000
  while (Date.now() < until && !rows().some((r) => r.event.type === 'tool-result' && r.event.callId === wait)) await Bun.sleep(200)
  const start = at((r) => r.event.type === 'tool-call' && !r.event.partial && r.event.callId === wait) ?? 0
  const end = at((r) => r.event.type === 'tool-result' && r.event.callId === wait) ?? Infinity
  const taskEnd = at((r) => r.event.type === 'background-task') ?? 0
  const result = rows().find((r) => r.event.type === 'tool-result' && r.event.callId === wait)?.event
  console.log(`\n[${name}] the wait held the turn ${secs(end - start)}, ${secs(end - taskEnd)} past the end of the 5 s task`)
  console.log(`  its result: ${result?.type === 'tool-result' ? JSON.stringify(result.output.slice(0, 400)) : 'none'}`)
  if (name === 'other') check('a wait on a task that still runs is left alone', end - start >= 29_000 && result?.type === 'tool-result' && /waited/.test(result.output))
  else {
    check('the wait ends within 15 s of its task', end - taskEnd < 15_000, secs(end - taskEnd))
    const output = result?.type === 'tool-result' ? result.output : ''
    // The task's line is a list of commands, whose log the host does not read: its own output has the exit code.
    check('its result says what ended and how', name === 'sleep' ? /background task \w+ .* finished[^]*exited with code 0/.test(output) : /background task \w+ .* failed[^]*exited with code 3/.test(output))
    await Bun.sleep(3_000)
    const requests = asked.get(name)!.length
    const settles = rows().filter((r) => r.event.type === 'background-task').length
    check('the thread is idle, with one ended task on record', registry.get(id)?.status === 'idle' && settles === 1, `${registry.get(id)?.status}, ${settles}`)
    // Past the end the sleep would have had: nothing is left to wake the thread.
    if (name === 'sleep') await Bun.sleep(Math.max(0, start + 125_000 - Date.now()))
    check('nothing wakes the thread later', asked.get(name)!.length === requests && requests === 3, `${asked.get(name)!.length} model requests`)
  }
}
await Promise.all(names.map(run))

runWatch.dispose()
await registry.close()
await model.close()
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS')
process.exit(failures ? 1 : 0)
