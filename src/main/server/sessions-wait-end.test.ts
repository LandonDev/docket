import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { cancelMirrors } from './mirror'
import { wireRuns } from './runWiring'
import type { DriverCtx, DriverHandle } from './drivers/types'
import type { AgentEvent, BackgroundTask } from '../../shared/events'

/**
 * A waiting command ends when its background task does (waitEnd.ts), on a real registry with a fake driver: the
 * harness is asked once, with the result the model reads, and only while the turn runs and the call is open.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
let ended: { callId: string; result: string }[]

vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        emits.set(ctx.session.id, ctx.emit)
        return {
          send: async () => ctx.emit({ type: 'status', status: 'running' }),
          endWait: async (callId, result) => {
            ended.push({ callId, result })
            return true
          },
          interrupt: () => {},
          alive: () => true,
          dispose: async () => {}
        }
      }
    }
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-wait-end-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
  registry.taskTail = async (_id, task) => `tail of ${task.command}\n`
  emits.clear()
  ended = []
})
afterEach(async () => {
  vi.useRealTimers()
  cancelMirrors()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const build: BackgroundTask = { id: 't1', label: 'Build the app', kind: 'shell', startedAt: 1, callId: 'bg' }
const settle: AgentEvent = { type: 'background-task', taskId: 't1', description: 'Build the app', status: 'completed' }
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

/** A thread mid-turn that waits in the foreground beside its background build. */
async function waiting(command = 'sleep 240; tail -3 b.log'): Promise<{ id: string; emit: (e: AgentEvent) => void }> {
  const { id } = await registry.create({ cwd: root, provider: 'claude', title: 'T' })
  await registry.send(id, 'go')
  await new Promise((r) => setTimeout(r, 30))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const emit = emits.get(id)!
  emit({ type: 'tool-call', callId: 'bg', name: 'Bash', input: { command: 'bun run build > b.log', run_in_background: true } })
  emit({ type: 'background-tasks', tasks: ['Build the app'], items: [build] })
  emit({ type: 'tool-result', callId: 'bg', output: 'Command running in background with ID: t1. Output is being written to: /x', isError: false })
  emit({ type: 'tool-call', callId: 'w', name: 'Bash', input: { command } })
  await pass(20_000)
  return { id, emit }
}

it('the task ends: the wait returns at once, saying what ended with the end of its output', async () => {
  const { emit } = await waiting()
  expect(ended).toEqual([])
  emit(settle)
  await pass(10)
  expect(ended).toEqual([
    { callId: 'w', result: "Docket ended this wait early: background task t1 (Build the app) finished. The rest of this command did not run. The end of the task's output:\ntail of bun run build > b.log" }
  ])
  // Asked once.
  emit(settle)
  await pass(60_000)
  expect(ended).toHaveLength(1)
})

it('the harness may take the task off its list before it says how it ended', async () => {
  const { emit } = await waiting()
  emit({ type: 'background-tasks', tasks: [], items: [] })
  emit(settle)
  await pass(10)
  expect(ended).toHaveLength(1)
})

it('a loop that sees the end itself is left to print; one that does not is ended', async () => {
  const { emit } = await waiting('until grep -q DONE b.log; do sleep 5; done; tail -3 b.log')
  emit(settle)
  await pass(4_000)
  emit({ type: 'tool-result', callId: 'w', output: 'DONE', isError: false })
  await pass(60_000)
  expect(ended).toEqual([])
  emit({ type: 'background-tasks', tasks: ['Build the app'], items: [build] })
  emit({ type: 'tool-call', callId: 'w2', name: 'Bash', input: { command: 'until grep -q DONE b.log; do sleep 5; done' } })
  await pass(10_000)
  emit(settle)
  await pass(10_000)
  expect(ended.map((e) => e.callId)).toEqual(['w2'])
})

it('a command with work of its own, and a turn that waits on him, are left alone', async () => {
  const { emit } = await waiting('sleep 240; bun test')
  emit(settle)
  await pass(60_000)
  expect(ended).toEqual([])
  emit({ type: 'tool-call', callId: 'w2', name: 'Bash', input: { command: 'sleep 240; tail b.log' } })
  emit({ type: 'status', status: 'waiting' })
  await pass(60_000)
  expect(ended).toEqual([])
})

it('the host reads the end of the log the task wrote, and never the receipt of a task with no file', async () => {
  const { id } = await registry.create({ cwd: root, provider: 'claude', title: 'T' })
  const { runWatch } = wireRuns({ registry, row: (s) => registry.rowOf(s), pastTask: () => null, serves: () => false })
  const log = join(root, 'b.log')
  await writeFile(log, 'one\nbuilt ok\n')
  expect(await registry.taskTail!(id, { ...build, command: `bun run build > ${log} 2>&1` })).toBe('one\nbuilt ok\n')
  registry.append(id, { type: 'tool-result', callId: 'bg', output: 'Command running in background with ID: t1.', isError: false })
  expect(await registry.taskTail!(id, build)).toBe('')
  runWatch.dispose()
})
