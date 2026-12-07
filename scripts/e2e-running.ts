/**
 * What a thread is running, end to end on a real harness
 * (docs/agents/background-work-and-watching.md "What a thread is running").
 * An isolated registry with its own database and a scratch workspace, joined
 * to the run watch as the server joins it (runWiring.ts); one Claude thread
 * (claude-sonnet-5-5) that runs a foreground command printing a line a
 * second, a subagent, and a background command it ends its turn on. Proves,
 * against the CLI's real task files:
 *   1. the open turn's long command is a row with the host's line for it
 *      ("Counting to forty"), its last output, the count its tool printed,
 *      and its live output read from the CLI's own file while it runs;
 *   2. the row goes when the command ends;
 *   3. the thread waiting on its background command says what it waits on,
 *      never "Watching", with a last output that keeps moving and the
 *      output readable;
 *   4. what ended stays a few minutes saying how it ended, its output still
 *      there to read.
 * It prints the line's whole timeline, for the record.
 * Run (a clean environment: no TEMP_CODE_*, no gateway address):
 *   env -i HOME="$HOME" PATH="$PATH" NODE_ENV=production bun --preload scripts/lib/electron-stub.ts scripts/e2e-running.ts
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import { wireRuns } from '../src/main/server/runWiring'
import { readTaskLog } from '../src/main/server/taskLog'
import type { AgentEvent, EventRow, SessionMeta } from '../src/shared/events'

for (const key of Object.keys(process.env)) {
  if (/^TEMP_CODE_/.test(key) || key === 'ANTHROPIC_BASE_URL' || key === 'CLAUDE_CONFIG_DIR') {
    console.error(`${key} is set: run this in a clean environment (see the head of this file)`)
    process.exit(2)
  }
}

const dataDir = mkdtempSync(join(tmpdir(), 'tc-running-'))
const store = new Store(openDb(join(dataDir, 'app.db')))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'
const { taskLogDeps, runWatch } = wireRuns({
  registry,
  row: (id) => store.getSession(id),
  pastTask: (sid, taskId) => store.backgroundTaskItem(sid, taskId),
  // No port sweep here: the CLI's file is found by the session and the task id alone, the path the host builds.
  fileOfCall: () => null,
  fileOfTask: () => null,
  serves: () => false
})

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const started = Date.now()
const at = (): string => `${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s`
async function until<T>(name: string, read: () => T | null | undefined | false | Promise<T | null | undefined | false>, timeoutMs: number): Promise<T | null> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const v = await read()
    if (v) return v
    await sleep(500)
  }
  console.log(`      (gave up waiting for ${name})`)
  return null
}
const isSettle = (e: AgentEvent): boolean => e.type === 'turn-complete' || (e.type === 'status' && (e.status === 'waiting' || e.status === 'error'))
function settledAfter(id: string, seq: number, timeoutMs: number): Promise<EventRow | null> {
  return new Promise((resolve) => {
    const prior = registry.eventsAfter(id, seq).find((r) => isSettle(r.event))
    if (prior) return resolve(prior)
    const timer = setTimeout(() => {
      off()
      resolve(null)
    }, timeoutMs)
    const off = registry.subscribe(id, (row: EventRow) => {
      if (row.seq > seq && isSettle(row.event)) {
        clearTimeout(timer)
        off()
        resolve(row)
      }
    })
  })
}

const folder = mkdtempSync(join(tmpdir(), 'tc-running-ws-'))
// Programs that print a line a second. (A shell loop around `sleep` reads as a wait, whose own output is no sign of
// the work it waits for: runWords.ts `commandShape`.)
writeFileSync(join(folder, 'count.py'), 'import sys, time\nn = int(sys.argv[1])\nfor i in range(1, n + 1):\n    print(f"[{i} / {n}] counting", flush=True)\n    time.sleep(1)\n')
writeFileSync(join(folder, 'tick.py'), 'import sys, time\nfor i in range(1, int(sys.argv[1]) + 1):\n    print(f"tick {i}", flush=True)\n    time.sleep(1)\nprint("finished", flush=True)\n')
const ws = await registry.createWorkspace(folder, 'running-ws')
const project = await registry.createProject(ws.id, 'Running', 'local')
const thread = await registry.create({
  provider: 'claude',
  model: 'claude-sonnet-5-5',
  reasoning: 'low',
  agentType: 'implementer',
  permission: 'auto',
  projectId: project.id,
  threadType: 'chat',
  parentId: null
})
const id = thread.id
const meta = (): SessionMeta => registry.get(id)!

// The line's timeline: every change of the status, the line and the rows, as the wire would carry it.
const timeline: string[] = []
let last = ''
const watchLine = setInterval(() => {
  const m = registry.get(id)
  if (!m) return
  const rows = (m.background?.tasks ?? []).map((t) => `${t.foreground ? 'fg' : 'bg'}:${t.label}${t.life?.quietSince ? ' (quiet)' : ''}`).join(' | ')
  const ended = (m.background?.ended ?? []).map((t) => `${t.label} ${t.outcome}`).join(' | ')
  const now = `${m.status}  line=${JSON.stringify(m.busyWith?.line ?? null)}  rows=[${rows}]${ended ? `  ended=[${ended}]` : ''}`
  if (now === last) return
  last = now
  timeline.push(`${at()}  ${now}`)
  console.log(`      ${at()}  ${now}`)
}, 500)

const FOREGROUND = 'python3 count.py 40'
const BACKGROUND = 'python3 tick.py 50'
const prompt = [
  'This is a test of a harness. Do exactly these three steps, in this order, and nothing else. Do not explain.',
  `Step 1: call the Bash tool once, in the foreground, with description "Count to forty", timeout 120000 and exactly this command: ${FOREGROUND}`,
  'Step 2: call the Agent (Task) tool once with a general-purpose subagent, description "Sleep ten seconds" and the prompt: Run `sleep 10` with the Bash tool, then reply with the single word done.',
  `Step 3: call the Bash tool once with run_in_background true, description "Print a tick a second" and exactly this command: ${BACKGROUND}`,
  'Then end your turn with the single word: waiting. Do not check on the background command, do not read its output, do not wait for it.',
  'Later you will be told it finished: reply then with the single word: done.'
].join('\n')

console.log(`\n[1] a long command of the open turn (${id})`)
await registry.send(id, prompt)

const fg = await until(
  'the foreground row',
  () => {
    const m = meta()
    const row = m.background?.tasks.find((t) => t.foreground)
    return row && m.busyWith?.item === row.id ? { m, row } : null
  },
  120_000
)
check('the open command is a row once it has run ten seconds, and the line names it', !!fg, fg ? JSON.stringify(fg.m.busyWith) : 'no row')
if (fg) {
  check('the line is the command in plain words, its verb turned', fg.m.busyWith?.line === 'Counting to forty', fg.m.busyWith?.line)
  check('the thread is running, not watching', fg.m.status === 'running', fg.m.status)
  check('the row lists where its output is read from', JSON.stringify(fg.row.sources) === JSON.stringify(['Output']), JSON.stringify(fg.row.sources))
  const alive = await until('its last output', () => meta().background?.tasks.find((t) => t.id === fg.row.id)?.life?.lastOutputAt, 30_000)
  check("the host sees its output grow in the CLI's own file", typeof alive === 'number' && Date.now() - alive < 90_000, alive ? `${Math.round((Date.now() - alive) / 1000)}s ago` : 'no life')
  const count = await until('its count', () => meta().background?.tasks.find((t) => t.id === fg.row.id)?.life?.count, 30_000)
  check('the count its tool printed is on the row', !!count && count.total === 40 && count.done >= 1 && count.done <= 40, JSON.stringify(count))
  const first = await readTaskLog(taskLogDeps, id, fg.row.id, undefined)
  await sleep(3_000)
  const more = await readTaskLog(taskLogDeps, id, fg.row.id, first.next)
  check('its live output is read from the file while it runs', first.source === 'file' && /\[\d+ \/ 40\] counting/.test(first.data), `${first.source}, ${first.data.length} chars`)
  check('a later read from the offset brings only what is new', more.source === 'file' && more.data.length > 0 && more.data.length < first.data.length + 200 && /counting/.test(more.data), `${more.data.length} new chars`)
  check('it is not called quiet while it prints', !meta().busyWith?.quietSince && !meta().busyWith?.notStarted)

  console.log('\n[2] the row goes when the command ends')
  const gone = await until('the row to go', () => !meta().background?.tasks.some((t) => t.id === fg.row.id), 90_000)
  check('no row once the command has ended', gone === true)
}

console.log('\n[3] waiting on a background command')
const startSeq = registry.eventsAfter(id, 0).at(-1)?.seq ?? 0
// The model may run its subagent in the background too: the thread then waits on the subagent first ("Waiting on
// Sleep ten seconds and 1 more"), which is right. The state looked at here is the wait on the command alone.
const watching = await until(
  'the thread to wait on its background command',
  () => {
    const m = meta()
    const named = m.background?.tasks.find((t) => t.id === m.busyWith?.item)
    return m.status === 'watching' && named && !named.foreground && named.kind === 'shell' ? m : null
  },
  240_000
)
const onAgent = timeline.find((l) => /line="Waiting on /.test(l))
if (onAgent) check('while its subagent ran, the line named the subagent', /line="Waiting on Sleep ten seconds/.test(onAgent), onAgent.trim())
check('the thread waits on its background command', !!watching, watching ? JSON.stringify(watching.busyWith) : meta().status)
let bgId: string | undefined
if (watching) {
  const line = watching.busyWith!.line
  check('its line says what runs, never Watching', line === 'Printing a tick a second' && !/watching/i.test(line), line)
  const row = watching.background?.tasks.find((t) => t.id === watching.busyWith?.item)
  bgId = row?.id
  check('the line names its row, a background one', !!row && !row.foreground, row?.label)
  check('the older words still say the subject for an older reader', (watching.statusDetail ?? '').length > 0 && !/^watching/i.test(watching.statusDetail ?? ''), watching.statusDetail)
  if (row) {
    const a = await until('its last output', () => meta().background?.tasks.find((t) => t.id === row.id)?.life?.lastOutputAt, 30_000)
    check('the host sees it print', typeof a === 'number', a ? `${Math.round((Date.now() - a) / 1000)}s ago` : 'no life')
    const log = await readTaskLog(taskLogDeps, id, row.id, undefined)
    check('its output is readable while the thread waits', log.source === 'file' && /tick \d+/.test(log.data), `${log.source}, ${log.data.length} chars`)
  }
}

console.log('\n[4] what ended says how, and keeps its output')
const woke = await settledAfter(id, startSeq + 1, 240_000)
const ended = await until('the ended row', () => meta().background?.ended?.find((t) => t.id === bgId), 120_000)
check('the task that ended stays in the list, saying how', !!ended && ended.outcome === 'finished', ended ? `${ended.label}: ${ended.outcome}` : 'not listed')
if (ended) {
  const log = await readTaskLog(taskLogDeps, id, ended.id, undefined)
  check('its whole output is still there to read', log.source !== 'none' && /tick 50/.test(log.data) && /finished/.test(log.data), `${log.source}, ${log.data.length} chars`)
}
const records = registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'background-task' ? [r.event] : []))
const record = records.find((e) => e.taskId === bgId)
check('the transcript keeps a record of the task: what it was, how it ended, how long it ran', !!record && record.status === 'completed' && typeof record.ranMs === 'number' && record.ranMs > 30_000, record ? `${record.description}, ${record.status}, ${Math.round((record.ranMs ?? 0) / 1000)}s` : 'no row')
check("the open turn's own command left no second row: its call is its record", !records.some((e) => /count/i.test(e.description)), records.map((e) => e.description).join(' | '))
const call = registry.eventsAfter(id, 0).filter((r) => (r.event.type === 'tool-call' && !r.event.partial && /count\.py/.test(JSON.stringify(r.event.input))) || r.event.type === 'tool-result')
const opened = call.find((r) => r.event.type === 'tool-call')
const closed = opened && call.find((r) => r.event.type === 'tool-result' && r.event.callId === (opened.event as { callId: string }).callId)
check('its call row can say how long it ran (the rows carry both times)', !!opened && !!closed && closed.ts - opened.ts >= 38_000, opened && closed ? `${Math.round((closed.ts - opened.ts) / 1000)}s` : 'no rows')
check('the thread woke and settled', !!woke)
await until('the thread to go idle', () => meta().status === 'idle', 120_000)
check('nothing is said of a thread at rest', !meta().busyWith, JSON.stringify(meta().busyWith ?? null))

clearInterval(watchLine)
console.log('\nThe line over the run:')
for (const line of timeline) console.log(`  ${line}`)
runWatch.dispose()
await registry.close()
console.log(failures ? `\n${failures} FAILED` : '\nall passed')
process.exit(failures ? 1 : 0)
