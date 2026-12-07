/**
 * Stop with a steer waiting, and /compact into a busy thread, end to end
 * (lane B2: src/main/server/stopSteer.ts, sessions.ts interrupt and
 * answerAfterStop, the claude driver's interruptHeld). An in-process
 * registry with its own database and a scratch folder; one
 * claude-sonnet-5-5 thread in full access. Proves:
 *   0. A steer into a slow Bash call, then his Stop: the command moves to
 *      the background (lane B1's backgroundCall), nothing is stopped, the
 *      model answers the steer and the command runs to its end.
 *   1. The same with nothing the harness can move (backgroundCall taken off
 *      the handle, as for an app tool), Stop pressed twice and once more
 *      just after the stop settles: one stopped turn, the steer sent again
 *      by the host and answered once as a fresh turn, one user row.
 *   2. /compact steered into a busy thread queues, and runs as the command
 *      when the turn ends: a compaction, never text.
 *   3. Compact, then send: /compact and a message queued on an idle
 *      thread compact first, then the message is answered.
 * Run: bun run script:e2e-stop-steer (DUMP=1 prints part 1's rows and stops there; DUMP=2 prints them and goes on).
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import type { EventRow } from '../src/shared/events'

const dataDir = mkdtempSync(join(tmpdir(), 'tc-stop-steer-'))
const store = new Store(openDb(join(dataDir, 'app.db')))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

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
const rows = (id: string, after = 0): EventRow[] => registry.eventsAfter(id, after)
const lastSeq = (id: string): number => rows(id).at(-1)?.seq ?? 0
const settled = (r: EventRow): boolean => r.event.type === 'status' && (r.event.status === 'idle' || r.event.status === 'watching' || r.event.status === 'error')
const said = (id: string, after: number): string =>
  rows(id, after)
    .filter((r) => r.event.type === 'assistant-text' && !r.event.delta)
    .map((r) => (r.event as { text: string }).text)
    .join(' ')

const thread = await registry.create({
  provider: 'claude',
  model: 'claude-sonnet-5-5',
  reasoning: 'low',
  agentType: 'implementer',
  permission: 'auto',
  cwd: mkdtempSync(join(tmpdir(), 'tc-stop-steer-work-')),
  threadType: 'chat',
  parentId: null
})
const id = thread.id
const HIM = { kind: 'key', keyId: 'e2e', owner: true } as const

// ── 0. Stop with a steer waiting behind a command that can move ────────
console.log('\n[0] a steer behind a shell command, then Stop: the command moves aside')
{
  const before0 = lastSeq(id)
  await registry.send(id, 'This is a test; ask no questions. Run `python3 -c "import time; time.sleep(40); print(\'NAPPED\')"` with the Bash tool in the foreground (not in the background), then report its output.')
  await waitFor(id, (r) => r.event.type === 'tool-call' && !r.event.partial && typeof (r.event.input as { command?: unknown } | undefined)?.command === 'string', before0)
  await sleep(2_000)
  registry.queueAdd(id, 'Reply with the single word MANGO first, then carry on.', { steer: true, by: HIM })
  const s0 = (rows(id).findLast((r) => r.event.type === 'user-text')?.event as { steerId?: string }).steerId
  await waitFor(id, (r) => r.event.type === 'steer' && r.event.steerId === s0 && r.event.state === 'sent', before0)
  await registry.interrupt(id, { person: true })
  const read0 = await waitFor(id, (r) => r.event.type === 'steer' && r.event.steerId === s0 && r.event.state === 'received', before0, 30_000).catch(() => null)
  check('the steer is read within seconds', !!read0)
  const mango = await waitFor(id, (r) => r.event.type === 'assistant-text' && !r.event.delta && /MANGO/.test(r.event.text), before0, 30_000).catch(() => null)
  check('the model answers it', !!mango)
  const stopped0 = rows(id, before0).some((r) => r.event.type === 'error' && r.event.stopped)
  check('nothing was stopped', !stopped0)
  if (stopped0 || process.env.DUMP) {
    for (const r of rows(id, before0)) if (!('delta' in r.event && r.event.delta)) console.log(r.seq, r.ts % 100_000, JSON.stringify(r.event).slice(0, 220))
  }
  const napped = await waitFor(id, (r) => r.event.type === 'assistant-text' && !r.event.delta && /NAPPED/.test(r.event.text), before0, 120_000).catch(() => null)
  check('the command ran to its end and the model reported it', !!napped)
  await waitFor(id, (r) => r.event.type === 'status' && r.event.status === 'idle', napped?.seq ?? before0, 120_000).catch(() => null)
}

// ── 1. Stop with a steer waiting and nothing to move ───────────────────
console.log('\n[1] a steer, nothing to move, then Stop pressed twice and once after')
const handles = (registry as unknown as { handles: Map<string, { backgroundCall?: unknown }> }).handles
const h1 = handles.get(id)
const kept = h1?.backgroundCall
if (h1) h1.backgroundCall = undefined
await registry.send(id, 'This is a test; ask no questions. Run `python3 -c "import time; time.sleep(90); print(\'done\')"` with the Bash tool in the foreground (not in the background), then report its output.')
await waitFor(id, (r) => r.event.type === 'tool-call' && !r.event.partial && typeof (r.event.input as { command?: unknown } | undefined)?.command === 'string')
await sleep(3_000)
const added = registry.queueAdd(id, 'Reply with the single word PINEAPPLE, and nothing else.', { steer: true, by: HIM })
check('the steer went straight in', added.kind === 'steered', `${added.kind}, the row ${registry.get(id)?.status}`)
const steerId = rows(id).findLast((r) => r.event.type === 'user-text')?.event as { steerId?: string } | undefined
const sid = steerId?.steerId
await waitFor(id, (r) => r.event.type === 'steer' && r.event.steerId === sid && r.event.state === 'sent')
const beforeStop = lastSeq(id)
await registry.interrupt(id, { person: true })
await sleep(400)
await registry.interrupt(id, { person: true })
const stop = await waitFor(id, (r) => r.event.type === 'error', beforeStop)
check('the turn ended stopped', stop.event.type === 'error' && stop.event.stopped === true, stop.event.type === 'error' ? stop.event.message : '')
const settle = await waitFor(id, settled, stop.seq)
await sleep(300)
await registry.interrupt(id, { person: true })
const got = await waitFor(id, (r) => r.event.type === 'steer' && r.event.steerId === sid && r.event.state === 'received', settle.seq).catch(() => null)
check('the steer is read by a fresh turn', !!got, got?.event.type === 'steer' ? got.event.how ?? '' : 'never')
const answered = await waitFor(id, (r) => r.event.type === 'turn-complete' || r.event.type === 'error', settle.seq).catch(() => null)
check('that turn completes, never stopped', answered?.event.type === 'turn-complete', answered?.event.type === 'error' ? answered.event.message : '')
const words = said(id, settle.seq)
check('the model answered it', /PINEAPPLE/.test(words), words.slice(0, 120))
const errors = rows(id, beforeStop).filter((r) => r.event.type === 'error')
check('one stopped turn, no second one', errors.length === 1, `${errors.length} error rows`)
const steers = rows(id).flatMap((r) => (r.event.type === 'steer' && r.event.steerId === sid ? [r.event.state] : []))
check('the steer rows read sent, queued, sent, received', steers.join(',') === 'sent,queued,sent,received', steers.join(','))
const users = rows(id).filter((r) => r.event.type === 'user-text' && /PINEAPPLE/.test((r.event as { text: string }).text))
check('one user row for the steer: no resend', users.length === 1, `${users.length}`)
await waitFor(id, settled, answered?.seq ?? settle.seq)
if (h1) h1.backgroundCall = kept
if (process.env.DUMP) {
  for (const r of rows(id, beforeStop)) if (!('delta' in r.event && r.event.delta)) console.log(r.seq, r.ts % 100_000, JSON.stringify(r.event).slice(0, 200))
  if (process.env.DUMP === '1') process.exit(failures === 0 ? 0 : 1)
}

// ── 2. /compact into a busy thread ─────────────────────────────────────
console.log('\n[2] /compact steered into a busy thread')
const before2 = lastSeq(id)
await registry.send(id, 'Run `python3 -c "import time; time.sleep(8); print(\'ok\')"` with the Bash tool in the foreground, then say ok.')
await waitFor(id, (r) => r.event.type === 'tool-call' && !r.event.partial, before2)
const compact = registry.queueAdd(id, '/compact', { steer: true, by: HIM })
check('it queues, never steers', compact.kind === 'queued', compact.kind)
const start = await waitFor(id, (r) => r.event.type === 'compaction' && r.event.phase === 'start', before2).catch(() => null)
check('it runs as the command when the turn ends', !!start)
const done = await waitFor(id, (r) => r.event.type === 'compaction' && r.event.phase !== 'start', start?.seq ?? before2).catch(() => null)
check('the compaction finishes', !!done, done?.event.type === 'compaction' ? String(done.event.phase) : 'never')
await waitFor(id, settled, done?.seq ?? before2)

// ── 3. Compact, then send ──────────────────────────────────────────────
console.log('\n[3] Compact, then send on an idle thread')
const before3 = lastSeq(id)
registry.queueAdd(id, '/compact', { by: HIM })
registry.queueAdd(id, 'Reply with the single word ORANGE, and nothing else.', { by: HIM })
const start3 = await waitFor(id, (r) => r.event.type === 'compaction' && r.event.phase === 'start', before3).catch(() => null)
check('it compacts first', !!start3)
const orange = await waitFor(id, (r) => r.event.type === 'assistant-text' && !r.event.delta && /ORANGE/.test(r.event.text), before3).catch(() => null)
check('then the message is answered, after the compaction', !!orange && !!start3 && orange.seq > start3.seq)

await registry.close()
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
