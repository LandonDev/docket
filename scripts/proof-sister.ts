/**
 * The sister on a copy of his real data (docs/agents/sister.md, slice S2's proof). Run on the box:
 *
 *   env -u ELECTRON_RUN_AS_NODE NODE_ENV=production bun --preload scripts/lib/electron-stub.ts scripts/proof-sister.ts \
 *     [--master <id>] [--model claude-opus-5-5]
 *
 * A copy of the box's hot database (`VACUUM INTO`, read-only on the live file) in a private folder under
 * /srv/agents/home/.one-docket-proof/, quieted as the proof kit quiets a copy (no queued start, no resume, no report,
 * no routine, every batch disarmed) but keeping each batch's members. The registry alone, as the in-process proofs
 * run it: no window, no listener, no Work. A real master with a batch is picked; his kind of questions go to her real
 * Claude Code harness under her own options, and each answer's time to her first word, total time, input tokens,
 * tools and sources are kept. Then:
 *   - her process's command line holds her options alone (no other server, no setting source, tool search alone);
 *   - the master's row, rows, status facts, batch row and timeline are byte-equal before and after;
 *   - no list, search or thread read holds her.
 * Evidence (his names in it) stays in the private folder; the summary printed names nothing of his.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AgentEvent, EventRow, SessionMeta } from '../src/shared/events'
import { appListThreads, appReadThread, setAppToolsRegistry } from '../src/main/server/apptools'
import { Batches } from '../src/main/server/batch'
import { hostBatchTimeline } from '../src/main/server/batchTimeline'
import { hostBoardDigests } from '../src/main/server/boardDigest'
import { openDb, Store } from '../src/main/server/db'
import { threadDigest, threadDigestAround } from '../src/main/server/mirror'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { SessionRegistry } from '../src/main/server/sessions'
import { sisterHooks } from '../src/main/server/sister/harness'
import { Sisters } from '../src/main/server/sister/open'
import { sisterPrompt } from '../src/main/server/sister/prompt'
import { batchNow, SISTER_READ_MAX_CHARS, type SisterReadDeps } from '../src/main/server/sister/reads'
import { sisterServer } from '../src/main/server/sister/tools'

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const LIVE = '/srv/agents/temp-code-data/docket.db'
const ROOT = '/srv/agents/home/.one-docket-proof'
const dir = join(ROOT, `sister-${Date.now().toString(36)}`)
mkdirSync(dir, { recursive: true, mode: 0o700 })
const dbPath = join(dir, 'docket.db')
const log = (m: string): void => console.log(`      ${m}`)
let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`)
  if (!ok) failures++
}

// ── the copy, quieted ──
log(`copying the hot database into ${dir}`)
const t0 = Date.now()
{
  const live = new DatabaseSync(LIVE, { readOnly: true })
  live.exec(`VACUUM INTO '${dbPath.replace(/'/g, "''")}'`)
  live.close()
}
log(`copied in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
{
  const db = new DatabaseSync(dbPath)
  const has = (t: string): boolean => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(t)
  db.exec('BEGIN')
  for (const t of ['resume_after_boot', 'owed_starts', 'saved_queues', 'parked_reports', 'limit_stops', 'limit_resumes', 'device_offers', 'device_removals', 'device_rekeys', 'work_mail_nudge_routines'])
    if (has(t)) db.exec(`DELETE FROM ${t}`)
  db.exec(`DELETE FROM settings WHERE key IN ('fleet.wants','fleet.asked') OR key GLOB 'landing:rearm:*' OR key GLOB 'landing:promised:*' OR key GLOB 'gate:waiting:*' OR key GLOB 'review:run:*' OR key GLOB 'remote.environments.*' OR key GLOB 'crossHost.*'`)
  const update = db.prepare('UPDATE settings SET value=? WHERE key=?')
  for (const { key, value } of db.prepare("SELECT key,value FROM settings WHERE key GLOB 'batch:*'").all() as { key: string; value: string }[]) {
    const b = JSON.parse(value) as Record<string, unknown> & { steps?: { status: string }[] }
    b.armed = false
    for (const f of ['phase', 'afterDeploy', 'gateCall', 'deployWatch', 'landingDebts', 'landingOwed', 'landedLate', 'holds']) delete b[f]
    for (const s of b.steps ?? []) if (s.status === 'running') s.status = 'skipped'
    update.run(JSON.stringify(b), key)
  }
  db.exec(`UPDATE sessions SET status='stopped', busy_since=NULL, owes_first=0 WHERE status IN ('running','starting','watching','waiting','queued') OR owes_first=1`)
  if (has('work_routines')) db.exec('UPDATE work_routines SET enabled=0')
  if (has('work_held_acts')) db.exec(`DELETE FROM work_held_acts WHERE state IN ('held','live','failed','sending','scheduled')`)
  db.exec('COMMIT')
  db.close()
}

// ── the registry alone ──
const store = new Store(openDb(dbPath))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
const batches = new Batches({ registry, store })
const boardDigests = hostBoardDigests(registry, store, () => true)
const timeline = hostBatchTimeline(registry, store, () => null)
const reads: SisterReadDeps = {
  session: (id) => (registry.sisterOf(id) ? null : registry.get(id)),
  children: (m) => registry.batchChildren(m).filter((c) => !registry.sisterOf(c.id)),
  subagents: (id) => registry.treeIds(id).filter((x) => x !== id).flatMap((x) => registry.get(x) ?? []),
  board: (m) => boardDigests.board(m, () => batches.get(m)),
  log: (m, before, limit) => timeline.page(m, before, limit),
  reach: (reader, thread) => registry.readReachOf(reader, thread),
  digest: (meta, seq) => (seq === undefined ? threadDigest(registry, meta) : threadDigestAround(registry, meta, seq, SISTER_READ_MAX_CHARS)),
  search: (query, ids) => store.searchEvents({ query, sessionIds: ids, limit: 40 }),
  now: () => Date.now(),
  timeZone: 'America/Chicago'
}
const sisters = new Sisters({ registry: registry as never, store })
sisters.attach()
sisterHooks.current = {
  masterOf: (id) => registry.sisterOf(id),
  server: (_id, masterId) => sisterServer(reads, () => registry.get(masterId)),
  prompt: (masterId) => sisterPrompt({ title: registry.get(masterId)?.title ?? 'a master' })
}
registry.sisterReady = () => true
registry.sisterLead = async (id) => {
  const m = registry.sisterOf(id)
  const master = m ? registry.get(m) : null
  return master ? batchNow(reads, master) : null
}

// ── a real master with a batch ──
const masters = registry.list().filter((s) => s.isMaster && !s.parentId)
const ranked = masters.map((m) => ({ m, n: registry.batchChildren(m.id).length })).filter((x) => x.n >= 3).sort((a, b) => b.m.updatedAt - a.m.updatedAt)
const master = arg('master') ? registry.get(arg('master')!) : ranked[0]?.m
if (!master) throw new Error('no master with a batch of three or more in the copy')
const children = registry.batchChildren(master.id)
log(`master picked: ${children.length} batch threads, provider ${master.provider} ${master.model}`)
const model = arg('model') ?? 'claude-opus-5-5'
sisters.setPick(master.id, { same: false, model, reasoning: 'high' })

// ── what must not move ──
const raw = new DatabaseSync(dbPath, { readOnly: true })
const snapshot = (): string =>
  JSON.stringify({
    row: raw.prepare('SELECT * FROM sessions WHERE id=?').get(master.id),
    rows: raw.prepare('SELECT count(*) n, max(seq) s FROM events WHERE session_id=?').get(master.id),
    facts: raw.prepare('SELECT * FROM status_facts WHERE session_id=?').get(master.id) ?? null,
    batch: raw.prepare('SELECT value FROM settings WHERE key=?').get(`batch:${master.id}`) ?? null,
    timeline: raw.prepare('SELECT count(*) n, max(at) a FROM batch_timeline WHERE master_id=?').get(master.id),
    children: children.map((c) => raw.prepare('SELECT status, updated_at, master_id FROM sessions WHERE id=?').get(c.id))
  })
const before = snapshot()

// ── his questions ──
const atWork = children.find((c) => c.status !== 'done' && c.status !== 'idle') ?? children.at(-1)!
const questions = [`Where is ${atWork.title} at?`, 'What landed overnight?', 'What needs me right now?']
const waitFor = (id: string, pred: (e: AgentEvent, row: EventRow) => boolean, after: number, ms = 300_000): Promise<EventRow> =>
  new Promise((resolve, reject) => {
    const prior = registry.eventsAfter(id, after).find((r) => pred(r.event, r))
    if (prior) return resolve(prior)
    const timer = setTimeout(() => (off(), reject(new Error('timeout'))), ms)
    const off = registry.subscribe(id, (row) => {
      if (row.seq > after && pred(row.event, row)) {
        clearTimeout(timer)
        off()
        resolve(row)
      }
    })
  })
const evidence: Record<string, unknown>[] = []
let sisterId: string | null = null
// Her first request, as the harness reports its context after a turn that reads nothing: her prompt, her tools,
// the harness's framing, the lead block and these words, with the reply's few tokens.
{
  await sisters.open(master.id, 'Reply with the word ok and nothing else. Read nothing.', { kind: 'owner' })
  sisterId = store.sisterFor(master.id)
  await waitFor(sisterId!, (e) => e.type === 'turn-complete' || (e.type === 'status' && (e.status === 'error' || e.status === 'idle')), 0)
  await new Promise((r) => setTimeout(r, 500))
  const ctx = registry.get(sisterId!)?.context ?? null
  const reads = registry.eventsAfter(sisterId!, 0).filter((r) => r.event.type === 'tool-call').length
  console.log(`FIRST request: ${ctx ? `${ctx.tokens} tokens of ${ctx.window ?? "?"}` : 'no context reading'}, reads ${reads}`)
  evidence.push({ question: 'first request', context: ctx, reads })
}
for (const question of questions) {
  const from = sisterId ? store.lastSeq(sisterId) : 0
  const asked = Date.now()
  await sisters.open(master.id, question, { kind: 'owner' })
  sisterId ??= store.sisterFor(master.id)
  const id = sisterId!
  const first = await waitFor(id, (e) => e.type === 'assistant-text' && !!e.text, from)
  const end = await waitFor(id, (e) => e.type === 'turn-complete' || (e.type === 'status' && (e.status === 'error' || e.status === 'idle')), from)
  const rows = registry.eventsAfter(id, from)
  const tools = rows.flatMap((r) => (r.event.type === 'tool-call' && !r.event.partial ? [r.event.name] : []))
  const usage = rows.flatMap((r) => (r.event.type === 'usage' ? [r.event] : []))
  const view = sisters.view(master.id)
  const ex = view.exchanges.at(-1)!
  const row = { question, firstWordMs: first.ts - asked, totalMs: end.ts - asked, tools: [...new Set(tools)], usage, sources: ex.sources.map((s) => s.kind), answer: ex.answer, state: ex.state }
  evidence.push(row)
  console.log(`ASK   q${evidence.length - 1}: first word ${(row.firstWordMs / 1000).toFixed(1)} s, done ${(row.totalMs / 1000).toFixed(1)} s, tools [${row.tools.map((t) => t.replace('mcp__sister__', '')).join(', ')}], sources ${row.sources.length}, ${ex.answer.length} chars, ${ex.state}`)
  check(`q${evidence.length - 1} answered`, ex.state === 'done' && ex.answer.length > 0)
  check(`q${evidence.length - 1} used no tool but hers`, tools.every((t) => t.startsWith('mcp__sister__') || t === 'ToolSearch'), tools.join(','))
  if (evidence.length === 2) {
    const pid = registry.harnessPid(id)
    const cmd = pid ? readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0') : []
    // The SDK passes `--name=value`; an in-process server rides the SDK's own channel, never `--mcp-config`.
    const flag = (name: string): string | null => {
      const eq = cmd.find((a) => a.startsWith(`${name}=`))
      return eq !== undefined ? eq.slice(name.length + 1) : cmd.includes(name) ? (cmd[cmd.indexOf(name) + 1] ?? '') : null
    }
    writeFileSync(join(dir, 'cmdline.json'), JSON.stringify(cmd, null, 2))
    check('her process runs with tool search alone', flag('--tools') === 'ToolSearch', String(flag('--tools')))
    check('no setting source', flag('--setting-sources') === '', JSON.stringify(flag('--setting-sources')))
    check('strict MCP config', cmd.includes('--strict-mcp-config'))
    check('no MCP server from a file', flag('--mcp-config') === null, String(flag('--mcp-config')))
    check('only her reads allowed', (flag('--allowedTools') ?? '').split(',').every((t) => t.startsWith('mcp__sister__')), String(flag('--allowedTools')))
    check('permission mode default', flag('--permission-mode') === 'default')
  }
}

// ── nothing moved, nothing shows her ──
check('the master, its rows, facts, batch and timeline are byte-equal', snapshot() === before)
check('no list holds her', !registry.list().some((s) => s.id === sisterId) && !registry.list({ archived: undefined }).some((s) => s.id === sisterId))
check('no thread list holds her', !appListThreads(registry, master, true).some((t) => t.threadId === sisterId))
check('no thread may read her', (await appReadThread(registry, sisterId!, master)) === null)
const words = (evidence[1]!.answer as string).split(/\s+/).find((w) => w.length > 6) ?? 'landed'
check('no search finds her', !(await store.searchEvents({ query: words })).hits.some((h) => h.sessionId === sisterId))

writeFileSync(join(dir, 'evidence.json'), JSON.stringify({ masterId: master.id, model, sisterId, evidence }, null, 2), { mode: 0o600 })
log(`evidence (private): ${join(dir, 'evidence.json')}`)
await registry.close()
raw.close()
console.log(failures ? `${failures} FAILED` : 'ALL PASS')
process.exit(failures ? 1 : 0)
