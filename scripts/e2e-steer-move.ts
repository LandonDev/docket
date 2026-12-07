/**
 * A steer moves the running command to the background, end to end
 * (steerMove.ts, sessions.ts backgroundRunning, the claude driver's
 * backgroundCall, processGuard.ts spare; STEER_MOVE_PROVIDER=muse
 * STEER_MOVE_MODEL=muse-spark-1.3 runs it on Muse). An in-process registry with its own
 * database, the real thread-ports relay and the real process guard under an
 * instance id of its own (it owns nothing of the host's other threads); one
 * claude-sonnet-5-5 thread in full access. The thread runs a 90 s command in
 * the foreground and a steer goes in 15 s later. Proves:
 *   1. The steer is stamped received within seconds, not at the command's end.
 *   2. The command's call returns as backgrounded, and its process lives on:
 *      the guard kills nothing, at the call's end or on its sweeps.
 *   3. The order through Docket's relay: whether the harness listed the task
 *      before the call's result reached the guard (safe either way: the guard
 *      was told first).
 *   4. The model answers the steer, does not start the command again, and the
 *      thread watches the task.
 *   5. The command runs to its end, the harness wakes the model, and the
 *      model reports what it printed.
 * Not in the gate: it boots a harness and spends real turns.
 * Run: bun run script:e2e-steer-move
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import { SharedScanner, ThreadPorts } from '../src/main/server/threadPorts'
import { DEFAULT_CALL_CAP_BYTES, ProcessGuard, guardInstanceOf, hostGuardDeps, setGuardInstance } from '../src/main/server/processGuard'
import { STEER_MOVE_FLOOR_MS } from '../src/main/server/steerMove'
import type { AgentEvent, EventRow } from '../src/shared/events'

const NAP_S = Number(process.env.NAP_S ?? 90)
/** STEER_MOVE_PROVIDER=muse STEER_MOVE_MODEL=muse-spark-1.3 runs the same pass on Muse's login (as scripts/e2e-muse.ts). */
const PROVIDER = (process.env.STEER_MOVE_PROVIDER ?? 'claude') as 'claude' | 'muse'
const MODEL = process.env.STEER_MOVE_MODEL ?? 'claude-sonnet-5-5'
if (PROVIDER === 'muse') {
  process.env.TBH_CREDENTIAL_BACKEND ??= 'file'
  process.env.MUSE_CONTRIBUTOR_MODE ??= '0'
}
const STEER_AT_MS = Number(process.env.STEER_AT_MS ?? 15_000)

const dataDir = mkdtempSync(join(tmpdir(), 'tc-steer-move-'))
const store = new Store(openDb(join(dataDir, 'app.db')))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'

// The relay as index.ts wires it: a shell call's result reaches the ports, whose settle ends the call for the guard.
const environmentId = 'e2e-env'
const threadPorts = new ThreadPorts({
  resources: { record: () => null as never, listAll: () => [], live: () => [], ended: () => undefined as never, setPid: () => undefined as never },
  environmentId,
  harnessPid: (id) => registry.harnessPid(id),
  scanner: new SharedScanner()
})
registry.onEvent((row) => threadPorts.observeEvent(row))
const guardInstance = guardInstanceOf(dataDir, store, false)
setGuardInstance(guardInstance)
const kills: string[] = []
const guardLog: string[] = []
const host = hostGuardDeps()
const listed = (id: string): Set<string> => new Set((registry.get(id)?.background?.tasks ?? []).flatMap((t) => (t.callId ? [t.callId] : [])))
const guard = new ProcessGuard({
  ...host,
  kill: (pid, signal) => {
    kills.push(`${signal} ${pid}`)
    return host.kill(pid, signal)
  },
  instance: guardInstance,
  ledgerPids: () => new Set(),
  backgroundCalls: listed,
  harnessPids: () => new Set(registry.harnessPids()),
  threadOfHarness: (pid) => [...registry.liveIds()].find((id) => registry.harnessPid(id) === pid) ?? null,
  capBytes: () => DEFAULT_CALL_CAP_BYTES,
  log: (line) => guardLog.push(line),
  ownPid: process.pid
})
registry.onEvent((row) => guard.observeEvent(row))
/** What the guard knew when each call ended: was the task on the harness's list already? */
const endedWith: { callId: string; listed: boolean }[] = []
threadPorts.onCallEnd((sessionId, callId) => {
  endedWith.push({ callId, listed: listed(sessionId).has(callId) })
  void guard.callEnded(sessionId, callId)
})
const spared: string[] = []
registry.callSpare = {
  spare: (callId) => {
    spared.push(callId)
    guard.spare(callId)
  },
  settled: (sessionId, callId, moved) => void guard.spareSettled(sessionId, callId, moved)
}
guard.start()

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
function waitFor(sessionId: string, pred: (row: EventRow) => boolean, afterSeq = 0, timeoutMs = 240_000): Promise<EventRow> {
  return new Promise((resolve, reject) => {
    const prior = registry.eventsAfter(sessionId, afterSeq).find(pred)
    if (prior) return resolve(prior)
    const timer = setTimeout(() => {
      off()
      reject(new Error(`timeout waiting on ${sessionId}`))
    }, timeoutMs)
    const off = registry.subscribe(sessionId, (row: EventRow) => {
      if (row.seq > afterSeq && pred(row)) {
        clearTimeout(timer)
        off()
        resolve(row)
      }
    })
  })
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const rows = (id: string, after = 0): EventRow[] => registry.eventsAfter(id, after)
const said = (id: string, after = 0, before = Infinity): string =>
  rows(id, after)
    .filter((r) => r.seq < before && r.event.type === 'assistant-text' && !r.event.delta)
    .map((r) => (r.event as { text: string }).text)
    .join(' ')
const commandOf = (e: AgentEvent): string => (e.type === 'tool-call' && !e.partial ? String((e.input as { command?: unknown } | undefined)?.command ?? '') : '')

const cwd = mkdtempSync(join(tmpdir(), 'tc-steer-move-work-'))
const tag = `nap-${Math.random().toString(36).slice(2, 10)}`
writeFileSync(join(cwd, 'nap.py'), 'import sys, time\ntime.sleep(int(sys.argv[1]))\nprint("SLEPT", sys.argv[2])\n')
const napAlive = (): boolean => {
  try {
    return execFileSync('pgrep', ['-f', `nap.py ${NAP_S} ${tag}`], { encoding: 'utf8' }).trim().length > 0
  } catch {
    return false
  }
}

const thread = await registry.create({
  provider: PROVIDER,
  model: MODEL,
  reasoning: 'low',
  agentType: 'implementer',
  permission: 'auto',
  cwd,
  threadType: 'chat',
  parentId: null
})
const id = thread.id

console.log(`\n[1] a ${NAP_S} s command in the foreground, a steer ${STEER_AT_MS / 1000} s in`)
await registry.send(
  id,
  `This is a test; ask no questions. Run exactly \`python3 nap.py ${NAP_S} ${tag}\` with the Bash tool in the foreground (never run_in_background), with a timeout of 300000 ms. When it has finished, tell me in one line what it printed.`
)
const call = await waitFor(id, (r) => commandOf(r.event).includes(tag))
const callId = (call.event as { callId: string }).callId
await sleep(STEER_AT_MS)
check('the command is still running in the foreground', napAlive() && !rows(id, call.seq).some((r) => r.event.type === 'tool-result' && r.event.callId === callId))
const steerAt = Date.now()
const added = registry.queueAdd(id, 'Quick question while that runs: what is 17 + 25? Reply with the number.', { steer: true })
check('the steer went straight in', added.kind === 'steered', added.kind)
const steerId = rows(id)
  .map((r) => r.event)
  .filter((e): e is Extract<AgentEvent, { type: 'user-text' }> => e.type === 'user-text')
  .at(-1)?.steerId
const received = await waitFor(id, (r) => r.event.type === 'steer' && r.event.steerId === steerId && r.event.state === 'received', 0, 30_000).catch(() => null)
const how = received?.event.type === 'steer' ? received.event.how : undefined
check('the steer is stamped received within seconds, in-turn', !!received && received.ts - steerAt < 10_000 && how === 'in-turn', received ? `${received.ts - steerAt} ms after the steer, ${how}` : 'never (30 s)')

const result = rows(id, call.seq).find((r) => r.event.type === 'tool-result' && r.event.callId === callId)
const output = result?.event.type === 'tool-result' ? result.event.output : ''
// Claude Code ends the call with a receipt; on Muse the call's row stays open until the command ends.
if (PROVIDER === 'claude') check("the command's call returned as backgrounded", !!result && /background/i.test(output), result ? `${result.ts - steerAt} ms after the steer: ${output.slice(0, 110)}` : 'no result yet')
else check("the command's row is still open", !result)
check('the host told the guard before it asked the harness', spared.includes(callId), spared.join(','))
const end = endedWith.find((e) => e.callId === callId)
if (end) console.log(`INFO  order through the relay: the harness's list ${end.listed ? 'held the task before' : 'did NOT hold the task when'} the call's result reached the guard`)
await sleep(500)
const listRow = rows(id, call.seq).find((r) => r.event.type === 'background-tasks' && (r.event.items ?? []).some((i) => i.callId === callId))
check('the thread lists the moved command as a background task with its call id', !!listRow, listRow ? `list row seq ${listRow.seq}${result ? `, result row seq ${result.seq}` : ''}` : 'no list row')

// Past the guard's kill grace and a sweep: the command is alive and nothing was killed.
await sleep(12_000)
check('the command is still running after the call ended and a guard sweep', napAlive())
check('the guard killed nothing', kills.length === 0, kills.join(', ') || guardLog.join(' | '))

const firstEnd = await waitFor(id, (r) => r.event.type === 'turn-complete' || (r.event.type === 'status' && (r.event.status === 'watching' || r.event.status === 'idle' || r.event.status === 'error')), received?.seq ?? call.seq)
const answered = said(id, received?.seq ?? call.seq, firstEnd.seq + 1)
check('the model answered the steer', /\b42\b/.test(answered), answered.slice(0, 160))
const watching = await waitFor(id, (r) => r.event.type === 'status' && (r.event.status === 'watching' || r.event.status === 'idle' || r.event.status === 'error'), received?.seq ?? call.seq)
const sinceCall = Date.now() - call.ts
if (sinceCall < NAP_S * 1000 - 5_000) {
  check('the turn ended with the thread watching the command', watching.event.type === 'status' && watching.event.status === 'watching', `${watching.event.type === 'status' ? watching.event.status : ''}; ${registry.get(id)?.activity ?? ''}`)
} else console.log('INFO  the model held its turn until the command ended (no watching stretch to check)')

console.log('\n[2] the command runs to its end and the model reports it')
const done = await waitFor(id, (r) => r.event.type === 'background-task', call.seq, (NAP_S + 60) * 1000).catch(() => null)
check('the command finished by itself', done?.event.type === 'background-task' && done.event.status === 'completed', done?.event.type === 'background-task' ? `${done.event.status}, ${Math.round((done.ts - call.ts) / 1000)} s after it started` : 'no notification')
const settled = await waitFor(id, (r) => r.event.type === 'status' && (r.event.status === 'idle' || r.event.status === 'error'), done?.seq ?? call.seq, 120_000).catch(() => null)
check('the thread settled idle after the wake', settled?.event.type === 'status' && settled.event.status === 'idle', settled?.event.type === 'status' ? settled.event.status : 'never')
const report = said(id, done?.seq ?? call.seq)
check('the model reported what the command printed', /SLEPT/.test(report), report.slice(-200))
const starts = rows(id).filter((r) => commandOf(r.event).includes('nap.py') && !/tasks\/|\.output|cat |tail /.test(commandOf(r.event)))
check('the command was started once', new Set(starts.map((r) => (r.event as { callId: string }).callId)).size === 1, `${new Set(starts.map((r) => (r.event as { callId: string }).callId)).size} calls`)
check('the guard killed nothing, to the end', kills.length === 0, kills.join(', '))
console.log(`INFO  floor ${STEER_MOVE_FLOOR_MS} ms; guard log: ${guardLog.join(' | ') || 'empty'}`)
console.log(
  `INFO  tools after the move: ${rows(id, result?.seq ?? call.seq)
    .filter((r) => r.event.type === 'tool-call' && !r.event.partial && (r.event as { input?: unknown }).input !== undefined)
    .map((r) => `${(r.event as { name: string }).name}${commandOf(r.event) ? `(${commandOf(r.event).slice(0, 60)})` : ''}`)
    .join(', ') || 'none'}`
)

guard.stop()
await registry.close()
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
