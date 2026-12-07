/**
 * Question cards, end to end (docs/agents/away-from-computer.md "Questions";
 * drivers/claude.ts QUESTION_HOOK_TIMEOUT_S, sessions.ts interceptAway and
 * answerByMessage). An in-process registry with its own database and a
 * scratch workspace; every thread is a real claude child. Proves:
 *   1. A question nobody answers outlives the Claude CLI's ten-minute hook
 *      limit: eleven minutes on, the card is still open, the thread still
 *      reads waiting and no resolved row was written.
 *   2. Turning Away on then answers it with the recommended option (marked
 *      "(Recommended)", the second of two, so the mark and not the place is
 *      what was read), one "Decided without asking" row says which, the
 *      turn finishes and the file holds that option.
 *   3. His message into a second thread that waits on a question answers
 *      the card with his words: nothing queues, the resolved row says
 *      `via: 'message'`, and the file holds what he wrote.
 *   4. A message sent while the model is still writing its question (the
 *      steer that once waited 10.5 minutes behind a card) is not held: the
 *      host answers the card with a line saying the message follows, the
 *      thread never reads waiting, and the file holds what he wrote. The
 *      timing is the model's, so the script says which path it saw: the
 *      message unread at the question (this rule), or the card already up
 *      (rule 3).
 * Run: bun run script:e2e-question-waits   (about 13 minutes;
 * TC_QUESTION_WAIT_MS shortens the wait for a pass that proves 2 and 3 alone)
 */
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import { AwayService } from '../src/main/server/away'
import { MESSAGE_QUESTION_REPLY } from '../src/main/server/awayPrompts'
import type { AgentEvent, EventRow } from '../src/shared/events'

const WAIT_MS = Number(process.env.TC_QUESTION_WAIT_MS ?? 11 * 60 * 1000)

const dataDir = mkdtempSync(join(tmpdir(), 'tc-question-'))
const store = new Store(openDb(join(dataDir, 'app.db')))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'
const away = new AwayService({
  getSetting: (k) => store.getSetting(k),
  setSetting: (k, v) => store.setSetting(k, v),
  environmentId: 'env_e2e'
})
registry.away = away
away.onChange((_snapshot, changed) => {
  if (changed.length) registry.awayChanged(changed)
})

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const stamp = (): string => new Date().toLocaleTimeString('en-US', { hour12: true })

function waitFor(sessionId: string, pred: (e: AgentEvent) => boolean, timeoutMs = 300_000): Promise<AgentEvent> {
  return new Promise((resolve, reject) => {
    const prior = registry.eventsAfter(sessionId, 0).find((r) => pred(r.event))
    if (prior) return resolve(prior.event)
    const timer = setTimeout(() => {
      off()
      reject(new Error(`timeout waiting on ${sessionId}`))
    }, timeoutMs)
    const off = registry.subscribe(sessionId, (row: EventRow) => {
      if (pred(row.event)) {
        clearTimeout(timer)
        off()
        resolve(row.event)
      }
    })
  })
}
const rows = (id: string): AgentEvent[] => registry.eventsAfter(id, 0).map((r) => r.event)
const read = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8').trim() : '(missing)')
const resolvedOf = (id: string): Extract<AgentEvent, { type: 'question-resolved' }>[] =>
  rows(id).filter((e): e is Extract<AgentEvent, { type: 'question-resolved' }> => e.type === 'question-resolved')

const wsPath = mkdtempSync(join(tmpdir(), 'tc-question-ws-'))
const ws = await registry.createWorkspace(wsPath, 'question-ws')
const project = await registry.createProject(ws.id, 'Questions', 'local')
const thread = (title: string) =>
  registry.create({
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    reasoning: 'low',
    agentType: 'implementer',
    permission: 'auto',
    projectId: project.id,
    threadType: 'implementation',
    parentId: null,
    title
  })
const brief = (file: string, options: string): string =>
  `This is a test of the app. First, use the AskUserQuestion tool exactly once to ask which greeting to write, with exactly two options in this order: ${options}. Wait for the answer however long it takes. Then write the file ${file} in the project root containing only the greeting that was answered, without any "(Recommended)" mark. Then give a one-line final report.`

// ── 1. a question nobody answers ────────────────────────────────────────
console.log(`\n[1] a question nobody answers stays open past ten minutes (${stamp()})`)
const waiter = await thread('Question waiter')
await registry.send(waiter.id, brief('waited.txt', '"hi" and "hello (Recommended)"'))
const asked = (await waitFor(waiter.id, (e) => e.type === 'question-request')) as Extract<AgentEvent, { type: 'question-request' }>
const askedAt = Date.now()
check('the question became a card', asked.questions.length === 1, asked.questions[0]?.options.map((o) => o.label).join(' | '))
await waitFor(waiter.id, (e) => e.type === 'status' && e.status === 'waiting')

// ── 3. meanwhile: a message answers a card ──────────────────────────────
console.log(`\n[3] his message into a thread that waits on a question answers the card (${stamp()})`)
const steered = await thread('Question steered')
await registry.send(steered.id, brief('steered.txt', '"hi" and "hello"'))
await waitFor(steered.id, (e) => e.type === 'question-request')
await waitFor(steered.id, (e) => e.type === 'status' && e.status === 'waiting')
const words = 'Neither of those. Write the greeting howdy.'
const result = registry.queueAdd(steered.id, words, { by: { kind: 'owner' } })
check('the message was delivered, not queued', result.kind === 'steered' && registry.queueList(steered.id).length === 0, result.kind)
await waitFor(steered.id, (e) => e.type === 'turn-complete')
const steeredResolved = resolvedOf(steered.id)
check('the card resolved with his words, marked as a message', steeredResolved.length === 1 && steeredResolved[0].via === 'message' && steeredResolved[0].answers?.[0]?.[0] === words, JSON.stringify(steeredResolved))
check('his message is a row of the transcript', rows(steered.id).some((e) => e.type === 'user-text' && e.text === words))
check('the thread wrote what he said', /howdy/i.test(read(join(wsPath, 'steered.txt'))), read(join(wsPath, 'steered.txt')))

// ── 4. meanwhile: a message sent while the question is being written ────
console.log(`\n[4] a message sent while the model writes its question is not held behind the card (${stamp()})`)
const early = await thread('Question behind a steer')
const earlyStatuses: string[] = []
const offEarly = registry.onMeta((m) => {
  if (m.id === early.id) earlyStatuses.push(m.status)
})
await registry.send(early.id, brief('early.txt', '"hi" and "hello"'))
// The model's first output: its request is in flight, so a message sent now is read only after the question's call returns.
await waitFor(early.id, (e) => e.type === 'thinking' || e.type === 'assistant-text' || e.type === 'tool-call')
const late = 'Neither of those. Write the greeting ahoy, and do not ask me again.'
const lateResult = registry.queueAdd(early.id, late, { steer: true, by: { kind: 'owner' } })
await waitFor(early.id, (e) => e.type === 'turn-complete')
offEarly()
const earlyResolved = resolvedOf(early.id)
const pointed = earlyResolved.some((e) => e.answers?.[0]?.[0] === MESSAGE_QUESTION_REPLY)
console.log(`      path: ${pointed ? 'the message was unread when the question came (the host pointed at it)' : earlyResolved.length ? 'the card was already up (his words answered it)' : 'the model read the message before asking'}`)
check('the message went into the turn', lateResult.kind === 'steered', lateResult.kind)
check('no card was left open and every answer was the message', earlyResolved.every((e) => e.via === 'message'), JSON.stringify(earlyResolved))
if (pointed) check('the thread never read waiting', !earlyStatuses.includes('waiting'), earlyStatuses.join(','))
check('the thread wrote what he said', /ahoy/i.test(read(join(wsPath, 'early.txt'))), read(join(wsPath, 'early.txt')))

// ── 1, continued ────────────────────────────────────────────────────────
const left = Math.max(0, WAIT_MS - (Date.now() - askedAt))
console.log(`\n[1] waiting ${Math.round(left / 1000)} s more on the unanswered question (${stamp()})`)
await new Promise((r) => setTimeout(r, left))
const waitedMs = Date.now() - askedAt
const waiterRows = rows(waiter.id)
check(`after ${Math.round(waitedMs / 1000)} s the thread still reads waiting`, store.getSession(waiter.id)?.status === 'waiting', store.getSession(waiter.id)?.status)
check('no resolved row was written', resolvedOf(waiter.id).length === 0, JSON.stringify(resolvedOf(waiter.id)))
check('the model did not ask again', waiterRows.filter((e) => e.type === 'question-request').length === 1)
check('the file is not written yet', !existsSync(join(wsPath, 'waited.txt')))

// ── 2. Away answers it ──────────────────────────────────────────────────
console.log(`\n[2] Away on answers the waiting question with its recommended option (${stamp()})`)
away.set({ enabled: true })
await waitFor(waiter.id, (e) => e.type === 'turn-complete')
const answered = resolvedOf(waiter.id)
check('the card resolved with the recommended option', answered.length === 1 && /^hello \(Recommended\)$/i.test(answered[0].answers?.[0]?.[0] ?? ''), JSON.stringify(answered))
const notices = rows(waiter.id).filter(
  (e): e is Extract<AgentEvent, { type: 'notice' }> => e.type === 'notice' && e.kind === 'away' && e.away?.kind === 'question'
)
check('one "Decided without asking" row names the choice', notices.length === 1 && /hello$/i.test(notices[0].away?.text ?? '') && !/Recommended/.test(notices[0].message), notices.map((n) => n.message).join(' | '))
check('the thread wrote the recommended greeting', /^hello$/i.test(read(join(wsPath, 'waited.txt'))), read(join(wsPath, 'waited.txt')))
check('the tally counted the decision', away.get().decided.threads.some((t) => t.sessionId === waiter.id && t.count >= 1), JSON.stringify(away.get().decided))

await registry.close()
console.log(failures ? `\n${failures} FAILED (${stamp()})` : `\nall passed (${stamp()})`)
process.exit(failures ? 1 : 0)
