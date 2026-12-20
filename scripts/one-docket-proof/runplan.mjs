// The run plan on a pair copy (docs/agents/run-plan.md, slice P1): a scripted master proposes a three-round plan with
// plan_threads; a bare local socket (no owner word, as a thread's shell is) reads it, is refused Start at the door and
// cannot mint itself a key that presses; the copy's owner key (this kit's `client`, the proof-only stand-in for his
// window: src/main/ownerKey.ts) presses Start; the host starts round 1 in the plan's order on the plan's model, and
// round 2 once round 1 is at rest; round 3 begins on a press alone. No model runs: every thread is the scripted
// app-server (scripted.mjs).
import { existsSync, readFileSync } from 'node:fs'
import WebSocket from 'ws'
import { DatabaseSync } from 'node:sqlite'
import { client, until } from './pair.mjs'

/**
 * A socket that speaks as a paired key, as his phone or another of his windows would: the key buys a ticket
 * (`POST /api/ticket`, bearer), and the ticket opens `/ws` with no Origin (remote/listener.ts).
 */
function keyClient(port, token) {
  const origin = 'http://127.0.0.1:' + port
  return async (method, params = {}) => {
    const asked = await fetch(origin + '/api/ticket', { method: 'POST', headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15000) })
    if (!asked.ok) throw Error('ticket refused: ' + asked.status + ' ' + (await asked.text()).slice(0, 200))
    const { ticket } = await asked.json()
    return new Promise((resolve, reject) => {
      const socket = new WebSocket('ws://127.0.0.1:' + port + '/ws?ticket=' + encodeURIComponent(ticket))
      const timer = setTimeout(() => finish(Error(method + ' timed out')), 30000)
      function finish(error, value) {
        clearTimeout(timer)
        socket.close()
        error ? reject(error) : resolve(value)
      }
      socket.on('open', () => socket.send(JSON.stringify({ id: 'proof', method, params })))
      socket.on('message', (data) => {
        let msg
        try {
          msg = JSON.parse(String(data))
        } catch {
          return
        }
        if (msg.id !== 'proof') return
        msg.ok ? finish(null, msg.result) : finish(Error(method + ': ' + msg.error))
      })
      socket.on('error', (e) => finish(Error('Key socket failed: ' + e.message)))
    })
  }
}

/** The local socket with no owner word said: what any process of the machine gets, a thread's shell among them. */
function bareClient(dir) {
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const { port } = JSON.parse(readFileSync(dir + '/data/server.json', 'utf8'))
      const socket = new WebSocket('ws://127.0.0.1:' + port + '/')
      const timer = setTimeout(() => finish(Error(method + ' timed out')), 30000)
      function finish(error, value) {
        clearTimeout(timer)
        socket.close()
        error ? reject(error) : resolve(value)
      }
      socket.on('open', () => socket.send(JSON.stringify({ id: 'proof', method, params })))
      socket.on('message', (data) => {
        let msg
        try {
          msg = JSON.parse(String(data))
        } catch {
          return
        }
        if (msg.id !== 'proof') return
        msg.ok ? finish(null, msg.result) : finish(Error(method + ': ' + msg.error))
      })
      socket.on('error', (e) => finish(Error('Bare socket failed: ' + e.message)))
    })
}

const rows = (dir, masterId) => {
  const db = new DatabaseSync(dir + '/data/docket.db', { readOnly: true })
  try {
    return db.prepare('SELECT id, title, provider, model, reasoning, status, created_at FROM sessions WHERE master_id = ? ORDER BY created_at').all(masterId)
  } finally {
    db.close()
  }
}

export async function runPlanProof(dir, turn, resting) {
  const host = client(dir)
  const results = []
  const base = { provider: 'codex', model: 'gpt-6.3-astra', threadType: 'chat' }
  const spaces = await host('workspace.list')
  const repo = (await host('project.list')).find((p) => !p.archived && p.mode !== 'worktree' && existsSync(p.cwd) && spaces.some((w) => w.id === p.workspaceId && w.kind !== 'work'))
  if (!repo) throw Error('Expected a repo')
  const master = await host('session.create', { ...base, master: true, permission: 'auto', title: 'Proof master: run plan', projectId: repo.id })
  // Each planned thread's brief is a scripted turn that calls nothing and ends.
  const kids = Object.fromEntries(['A', 'B', 'C', 'D'].map((k) => [k, turn(dir, [])]))
  const pick = { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high' }
  const plan = {
    rounds: [{ id: 'r1', name: 'First' }, { id: 'r2', begins: 'rest' }, { id: 'r3', begins: 'press' }],
    threads: [
      { title: 'Proof plan A', threadType: 'research', round: 'r1', brief: kids.A.text, ...pick },
      { title: 'Proof plan B', threadType: 'research', round: 'r1', brief: kids.B.text, after: ['Proof plan A'], ...pick },
      { title: 'Proof plan C', threadType: 'research', round: 'r2', brief: kids.C.text, ...pick },
      { title: 'Proof plan D', threadType: 'research', round: 'r3', brief: kids.D.text, ...pick }
    ]
  }
  const proposing = turn(dir, [{ tool: 'plan_threads', args: plan }])
  await host('session.send', { sessionId: master.id, text: proposing.text })
  const proposed = await proposing.result()
  const said = proposed.results[0].result.content.map((c) => c.text).join(' ')
  results.push({ case: 'master proposes through plan_threads', said: said.slice(0, 600), isError: !!proposed.results[0].result.isError })
  const got = await host('runPlan.get', { masterId: master.id })
  results.push({ case: 'a reader reads it back', rev: got.plan?.rev, state: got.view?.state, threads: got.view?.threads.map((t) => [t.id, t.state]), started: rows(dir, master.id).length })
  await new Promise((r) => setTimeout(r, 3000))
  results.push({ case: 'nothing starts before his press', started: rows(dir, master.id).length })
  const bare = bareClient(dir)
  const refusal = async (label, call) => {
    try {
      await call()
      results.push({ case: label, refused: false })
    } catch (e) {
      results.push({ case: label, refused: e.message.slice(0, 220) })
    }
  }
  const seenBare = await bare('runPlan.get', { masterId: master.id })
  results.push({ case: 'a bare local socket reads the plan', rev: seenBare.plan?.rev, toApprove: seenBare.view?.toApprove })
  await refusal('a bare local socket presses Start', () => bare('runPlan.start', { masterId: master.id, rev: got.plan.rev, scope: 'all' }))
  await refusal('a bare local socket lets a round go', () => bare('runPlan.release', { masterId: master.id, rev: got.plan.rev, round: 'r3' }))
  await refusal('a bare local socket sends a go', () => bare('runPlan.sendGo', { sessionId: master.id, text: 'just go' }))
  await refusal('a bare local socket mints itself a key that may approve', () => bare('remote.keys.create', { name: 'Run plan proof: minted bare', audience: 'client', caps: ['read', 'operate', 'approve'] }))
  const made = []
  const { port } = await host('remote.status')
  // The strongest key a bare socket can make reads and operates: it starts nothing.
  try {
    const weak = await bare('remote.keys.create', { name: 'Run plan proof: minted bare, weak', audience: 'client', caps: ['read', 'operate'] })
    made.push(weak)
    await refusal('the key a bare socket could mint presses Start', () => keyClient(port, weak.token)('runPlan.start', { masterId: master.id, rev: got.plan.rev, scope: 'all' }))
    const seen = await keyClient(port, weak.token)('runPlan.get', { masterId: master.id })
    results.push({ case: 'that key reads the plan', rev: seen.plan?.rev, toApprove: seen.view?.toApprove })
  } catch (e) {
    results.push({ case: 'a bare local socket mints a weak key', refused: e.message.slice(0, 220) })
  }
  // An agent's key (the MCP facade's) cannot hold approve at all, whoever asks for it.
  await refusal('an agent key is made with approve', async () => made.push(await host('remote.keys.create', { name: 'Run plan proof: an agent with approve', audience: 'mcp', caps: ['read', 'operate', 'approve'] })))
  results.push({ case: 'still nothing started', started: rows(dir, master.id).length })
  // His press, as this kit may make it: the copy's owner key, which only an isolated copy takes.
  const press = await host('runPlan.start', { masterId: master.id, rev: got.plan.rev, scope: 'all' })
  results.push({ case: 'the owner key presses Start all', approved: press.approved, via: press.plan.threads[0]?.approved?.via })
  await kids.A.result()
  await until('A at rest', () => rows(dir, master.id).every((r) => resting(dir, r.id)) && rows(dir, master.id).length >= 1)
  await kids.B.result()
  await kids.C.result()
  await until('round 2 at rest', () => rows(dir, master.id).length >= 3 && rows(dir, master.id).every((r) => resting(dir, r.id)))
  await new Promise((r) => setTimeout(r, 25000))
  results.push({ case: 'round 1 in order, then round 2 by its rule; round 3 waits for a press', threads: rows(dir, master.id).map((r) => [r.title, r.provider, r.model, r.reasoning, r.status]) })
  const now = await host('runPlan.get', { masterId: master.id })
  // The rev he read before round 1 and 2 ran still stands: the host's starts did not move it.
  results.push({ case: 'the rev did not move while the host started threads', revAtPress: press.plan.rev, revNow: now.plan.rev, seqAtPress: press.plan.seq, seqNow: now.plan.seq })
  await host('runPlan.release', { masterId: master.id, rev: now.plan.rev, round: 'r3' })
  await kids.D.result()
  const end = await host('runPlan.get', { masterId: master.id })
  results.push({
    case: 'his release starts round 3',
    threads: rows(dir, master.id).map((r) => r.title),
    view: end.view.threads.map((t) => [t.id, t.state, t.sessionId]),
    log: end.changes.map((c) => [c.seq, c.rev, c.by, c.via, c.op.replace(/ as \S+$/, ' as …')])
  })
  // The rev covers the model a thread would start on: a recipe changed after he read the plan refuses his press.
  const byRecipe = await host('session.create', { ...base, master: true, permission: 'auto', title: 'Proof master: the recipe under a plan', projectId: repo.id })
  const kid = turn(dir, [])
  const third = turn(dir, [{ tool: 'plan_threads', args: { threads: [{ title: 'Proof plan R', threadType: 'research', brief: kid.text }] } }])
  await host('session.send', { sessionId: byRecipe.id, text: third.text })
  await third.result()
  await until('Recipe master at rest', () => resting(dir, byRecipe.id))
  const read = await host('runPlan.get', { masterId: byRecipe.id })
  // His rules dialog's own call: the master's standing recipe, research on the scripted model.
  await host('session.setThreadRules', { sessionId: byRecipe.id, threadRules: { standing: { recipe: { research: pick } } } })
  await refusal('Start on the rev read before the recipe changed', () => host('runPlan.start', { masterId: byRecipe.id, rev: read.plan.rev, scope: 'all' }))
  const reread = await host('runPlan.get', { masterId: byRecipe.id })
  results.push({
    case: 'the recipe moved the rev, and the plan reads on the new model',
    revRead: read.plan.rev,
    revNow: reread.plan.rev,
    pickRead: read.view.threads[0].pick?.model ?? null,
    pickNow: reread.view.threads[0].pick?.model ?? null,
    started: rows(dir, byRecipe.id).length,
    lastChange: reread.changes.at(-1) && [reread.changes.at(-1).by, reread.changes.at(-1).via]
  })
  // A go with his message, on the rev he now read: the plan starts with no Start pressed.
  const goText = turn(dir, [])
  const went = await host('runPlan.sendGo', { sessionId: byRecipe.id, text: goText.text, rev: reread.plan.rev })
  await kid.result()
  const after = await host('runPlan.get', { masterId: byRecipe.id })
  results.push({ case: 'his message with go starts the plan he read', approved: went.approved, via: after.plan.threads[0].approved?.via, threads: rows(dir, byRecipe.id).map((r) => [r.title, r.model, r.reasoning]) })
  // A second master's plan left unstarted, for the card's window proof (slice P2) to press with the mouse.
  const waiting = await host('session.create', { ...base, master: true, permission: 'auto', title: 'Proof master: plan for the window', projectId: repo.id })
  const later = Object.fromEntries(['E', 'F', 'G'].map((k) => [k, turn(dir, [])]))
  const second = turn(dir, [
    {
      tool: 'plan_threads',
      args: {
        rounds: [{ id: 'r1', name: 'Looks' }, { id: 'r2', name: 'Builds', begins: 'press' }],
        threads: [
          { title: 'Proof plan E', threadType: 'research', round: 'r1', brief: later.E.text, ...pick },
          { title: 'Proof plan F', threadType: 'research', round: 'r1', brief: later.F.text, ...pick },
          { title: 'Proof plan G', threadType: 'research', round: 'r2', brief: later.G.text, after: ['Proof plan E'], ...pick }
        ]
      }
    }
  ])
  await host('session.send', { sessionId: waiting.id, text: second.text })
  await second.result()
  const left = await host('runPlan.get', { masterId: waiting.id })
  results.push({ case: 'a plan left for the window', masterId: waiting.id, rev: left.plan?.rev, state: left.view?.state, turns: Object.values(later).map((t) => t.text) })
  results.push(await bigPlan(dir, host, turn, base, repo))
  for (const key of made) await host('remote.keys.revoke', { id: key.key.id }).catch(() => {})
  return { results }
}

const TYPES = ['chat', 'planning', 'project-plan', 'implementation', 'research', 'prototype']
const PROVIDERS = ['claude', 'codex', 'cursor', 'grok', 'opencode', 'pi', 'omp', 'fx', 'muse', 'antigravity']
const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']

/**
 * A plan the size of a real batch, on the copy's own names, left unstarted for the card's window proof: the first
 * 86 threads the copy's newest large master started (40 or more), by title and type, each on the model it ran on.
 * Looks, research and plans are round one; the first 40 builds wait for a press; the rest begin once those land.
 * Its names are private: this returns counts and ids, never a title.
 */
async function bigPlan(dir, host, turn, base, repo) {
  const db = new DatabaseSync(dir + '/data/docket.db', { readOnly: true })
  let rows
  try {
    // A copy detaches every batch member from its master (README "Boot the copy"), so the batch is read by who
    // started it: the newest master that started 40 root threads or more.
    const big = db
      .prepare(
        `SELECT s.started_by id, count(*) n, max(s.created_at) newest FROM sessions s
         WHERE s.started_by IS NOT NULL AND s.parent_id IS NULL
           AND (SELECT is_master FROM sessions m WHERE m.id = s.started_by) = 1
         GROUP BY s.started_by HAVING n >= 40 ORDER BY newest DESC LIMIT 1`
      )
      .get()
    if (!big) return { case: 'a real-sized plan left for the window', skipped: 'no master that started 40 threads on the copy' }
    rows = db
      .prepare('SELECT title, thread_type type, provider, model, reasoning FROM sessions WHERE started_by = ? AND parent_id IS NULL ORDER BY created_at LIMIT 86')
      .all(big.id)
  } finally {
    db.close()
  }
  const early = (type) => type !== 'implementation'
  let builds = 0
  const threads = rows
    .filter((r) => typeof r.title === 'string' && r.title.trim())
    .map((r) => {
      const type = TYPES.includes(r.type) ? r.type : 'implementation'
      const round = early(type) ? 'r1' : builds++ < 40 ? 'r2' : 'r3'
      const pick = PROVIDERS.includes(r.provider) && r.model ? { provider: r.provider, model: r.model, ...(EFFORTS.includes(r.reasoning) ? { reasoning: r.reasoning } : {}) } : {}
      return { title: r.title.replace(/\s+/g, ' ').trim().slice(0, 120), threadType: type, round, brief: turn(dir, []).text, ...pick }
    })
  // Two of round two wait for another thread of round two, named by id so a repeated title names one thread.
  const second = threads.filter((t) => t.round === 'r2')
  second.forEach((t, i) => (t.id = 'build-' + (i + 1)))
  if (second.length >= 3) {
    second[1].after = [second[0].id]
    second[2].after = [second[0].id]
  }
  const master = await host('session.create', { ...base, master: true, permission: 'auto', title: 'Proof master: a real-sized plan', projectId: repo.id })
  const rounds = [{ id: 'r1', name: 'Looks and plans' }, { id: 'r2', name: 'Builds', begins: 'press' }, { id: 'r3', name: 'More builds', begins: 'landed' }]
  // A model this copy does not serve is refused at the proposal, by title: that thread falls to the recipe, and the plan is said again.
  let unpicked = 0
  let said = ''
  for (let attempt = 0; attempt < 40; attempt++) {
    const proposing = turn(dir, [{ tool: 'plan_threads', args: { rounds, threads } }])
    await host('session.send', { sessionId: master.id, text: proposing.text })
    const result = (await proposing.result()).results[0].result
    said = result.content.map((c) => c.text).join(' ')
    if (!said.startsWith('refused:')) break
    const named = said.match(/^refused: "(.+?)": /)?.[1]
    const at = threads.findIndex((t) => t.title === named && t.model)
    if (at < 0) return { case: 'a real-sized plan left for the window', masterId: master.id, refused: said.replace(/"[^"]*"/g, '"…"').slice(0, 200) }
    const { provider: _p, model: _m, reasoning: _r, ...rest } = threads[at]
    threads[at] = rest
    unpicked++
    await until('Master at rest', () => !['running', 'starting'].includes(sessionStatus(dir, master.id)))
  }
  const left = await host('runPlan.get', { masterId: master.id })
  const count = (round) => left.plan?.threads.filter((t) => t.round === round).length ?? 0
  return {
    case: 'a real-sized plan left for the window',
    masterId: master.id,
    rev: left.plan?.rev,
    state: left.view?.state,
    threads: left.plan?.threads.length,
    rounds: { r1: count('r1'), r2: count('r2'), r3: count('r3') },
    ownPicks: left.view?.threads.filter((t) => t.ownPick).length,
    fellToRecipe: unpicked,
    toApprove: left.view?.toApprove
  }
}

function sessionStatus(dir, id) {
  const db = new DatabaseSync(dir + '/data/docket.db', { readOnly: true })
  try {
    return db.prepare('SELECT status FROM sessions WHERE id = ?').get(id)?.status
  } finally {
    db.close()
  }
}
