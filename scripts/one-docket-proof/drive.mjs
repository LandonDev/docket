import { createServer, request } from 'node:http'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'
import { ownedRun } from './owner.mjs'
import { client, until } from './pair.mjs'
import { root, save, read } from './data.mjs'
import { runPlanProof } from './runplan.mjs'
import { startsProof } from './starts.mjs'

export function steps(input) {
  if (!Array.isArray(input) || input.length > 20) throw Error('Expected an array of up to 20 steps')
  for (const step of input) {
    if (
      typeof step?.tool !== 'string' ||
      !/^(files_[a-z_]+|repo_open|app_linked_workspaces|list_hosts)$/.test(step?.tool)
    )
      throw Error('Unsupported proof tool')
  }
  return input
}

/** What a proof may start: every type a new thread may take, and a master (a chat born pinned). */
export const KINDS = ['chat', 'research', 'planning', 'project-plan', 'implementation', 'prototype', 'master']
export function kind(input = 'chat') {
  if (!KINDS.includes(input)) throw Error('Unsupported thread type')
  return input
}

/** The thread as its host stored it: where it stands, whatever type the create named. */
function stored(base, id) {
  const db = new DatabaseSync(base + '/data/docket.db', { readOnly: true })
  try {
    return db
      .prepare(
        `SELECT s.scope, s.thread_type type, s.is_master master, s.permission, s.project_id IS NOT NULL filed,
          s.link_from IS NOT NULL linked, w.kind, w.sector IS NOT NULL sectored, s.cwd = w.path inJobFolder,
          s.workspace_id IS NULL outside, s.cwd LIKE '%/Work/Chats' inWorkChats,
          s.plan_path LIKE '%/.temp-code/plans/project-' || s.id || '.md' ownPlan,
          (SELECT count(*) FROM work_links_rows l WHERE l.work_workspace_id = w.id) repos
        FROM sessions s LEFT JOIN workspaces w ON w.id = s.workspace_id WHERE s.id = ?`
      )
      .get(id)
  } finally {
    db.close()
  }
}

/**
 * Away on the copy and on its paired computer: `away.get` (alone, or with `places` for each workspace's key and name) and
 * `away.set` with exactly one of a workspace's key, all workspaces, or a kind. Nothing else of the host crosses.
 */
export function awaySteps(input) {
  if (!Array.isArray(input) || !input.length || input.length > 12) throw Error('Expected 1 to 12 Away steps')
  const flag = (value) => typeof value === 'boolean'
  for (const step of input) {
    const keys = Object.keys(step ?? {}).sort().join()
    if (keys !== 'host,method,params' || !['box', 'own'].includes(step.host)) throw Error('Unsupported Away step')
    const params = step.params
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw Error('Unsupported Away params')
    const names = Object.keys(params)
    if (step.method === 'away.get') {
      if (names.length > 1 || (names.length && (names[0] !== 'places' || params.places !== true)))
        throw Error('Unsupported away.get params')
    } else if (step.method === 'away.set') {
      if (names.length !== 1) throw Error('away.set takes one field')
      const [name] = names
      const space = params.space
      const ok = name === 'space'
        ? !!space && Object.keys(space).sort().join() === 'key,on' && typeof space.key === 'string' && space.key.length <= 512 && flag(space.on)
        : ['enabled', 'code', 'work'].includes(name) && flag(params[name])
      if (!ok) throw Error('Unsupported away.set params')
    } else throw Error('Unsupported Away method')
  }
  return input
}

/** Each step's answer, or the host's refusal in words: a refused key is a result, not a failure of the run. */
async function away(dir, script) {
  const results = []
  for (const step of awaySteps(script)) {
    const host = client(step.host === 'own' ? dir + '/own' : dir)
    try {
      results.push({ ...step, result: await host(step.method, step.params) })
    } catch (e) {
      results.push({ ...step, error: e.message })
    }
  }
  return { results }
}

function turn(dir, script) {
  const id = randomBytes(16).toString('hex')
  const path = dir + '/turns/' + id
  save(path + '.json', script)
  return {
    text: 'proof-turn-' + id,
    result: () =>
      until('Scripted turn', () => {
        if (existsSync(path + '.error')) throw Error(read(path + '.error').error)
        return existsSync(path + '.result') && read(path + '.result')
      })
  }
}

export function install(dir) {
  mkdirSync(dir + '/turns')
  // Codex starts only where a sign-in file stands (drivers/codexSignIn.ts asks its presence, never its content);
  // without one it asks the gateway for an account, and a proof has none. The scripted stand-in reads neither.
  for (const home of [dir + '/home', dir + '/own/home']) {
    mkdirSync(home + '/.codex', { recursive: true })
    writeFileSync(home + '/.codex/auth.json', '{}\n', { flag: 'wx', mode: 0o600 })
  }
  // The namespace has its own empty /usr/local/bin and HOME.
  const script = import.meta.dirname + '/scripted.mjs'
  writeFileSync(
    '/usr/local/bin/codex',
    '#!/bin/bash\nexec /usr/bin/node ' +
      JSON.stringify(script) +
      ' ' +
      JSON.stringify(dir + '/turns') +
      ' "$@"\n',
    { mode: 0o700, flag: 'wx' }
  )
}

async function drive(dir, peer, { target, sector, script, type }) {
  const as = kind(type)
  if (!['box', 'own', 'far'].includes(target)) throw Error('Use box, own or far')
  const remote = target === 'far'
  const source = target === 'own' ? dir + '/own' : dir
  const host = client(source)
  const jobs = (await host('workspace.list')).filter(
    (w) => w.kind === 'work' && w.sector === sector
  )
  const chat = sector === '-'
  if (!chat && jobs.length !== 1) throw Error('Expected one job on the source host')
  const child = turn(dir, steps(script))
  const model = {
    provider: 'codex',
    threadType: as === 'master' ? 'chat' : as,
    ...(as === 'master' && { master: true }),
    model: 'gpt-6.3-astra',
    title: 'Scripted proof'
  }
  const parent = remote
    ? turn(dir, [
        {
          tool: 'app_start_thread',
          args: { ...model, environmentId: peer.envId, firstMessage: child.text }
        }
      ])
    : child
  const session = await host('session.create', {
    ...model,
    permission: 'auto',
    ...(chat ? { scope: 'work', workspaceId: null } : { workspaceId: jobs[0].id })
  })
  if (session.scope !== 'work') throw Error('Work scope missing')
  await host('session.send', { sessionId: session.id, text: parent.text })
  const report = await parent.result()
  if (report.sessionId !== session.id) throw Error('Wrong source thread')
  if (!remote) return { ...report, scope: session.scope, peer: target === 'own', row: stored(source, session.id) }
  const reply = report.results[0].result
  const words = reply.content?.map((c) => c.text).join(' ') ?? ''
  let started
  try {
    started = JSON.parse(words)
  } catch {
    /* The host returns a refusal in words. */
  }
  if (reply.isError || started?.host !== peer.envId)
    throw Error('Far start: ' + words.slice(0, 500))
  const result = await child.result()
  if (started.threadId !== peer.envId + ':' + result.sessionId) throw Error('Wrong peer thread')
  const db = new DatabaseSync(dir + '/own/data/docket.db', { readOnly: true })
  try {
    const row = db
      .prepare(
        'SELECT s.scope,w.sector FROM sessions s LEFT JOIN workspaces w ON w.id=s.workspace_id WHERE s.id=?'
      )
      .get(result.sessionId)
    if (row?.scope !== 'work' || row.sector !== (chat ? null : sector))
      throw Error('Wrong peer scope or sector')
    return { ...result, peer: true, scope: row.scope, sector: row.sector }
  } finally {
    db.close()
  }
}

const resting = (base, id) => {
  const db = new DatabaseSync(base + '/data/docket.db', { readOnly: true })
  try {
    return !['running', 'starting'].includes(db.prepare('SELECT status FROM sessions WHERE id = ?').get(id)?.status)
  } finally {
    db.close()
  }
}

/**
 * Masters' batches on the copy, as their threads hear of them: each start reports the `<batch-context>` and
 * `<project-context>` blocks of its own first message (`said`). The driver picks two repos and a job itself, so the
 * command line names nothing: a code master's first thread, a later one, one in a second repo and one a window starts
 * under it (`session.create { masterId }`); a job master's two Work threads; a Work Chats master's thread on the
 * paired computer; and a plain thread asked into the job master's batch, which the host refuses.
 */
async function batch(dir, peer) {
  const host = client(dir)
  const base = { provider: 'codex', model: 'gpt-6.3-astra', threadType: 'chat' }
  const spaces = await host('workspace.list')
  const repos = (await host('project.list')).filter(
    (p) => !p.archived && p.mode !== 'worktree' && existsSync(p.cwd) && spaces.some((w) => w.id === p.workspaceId && w.kind !== 'work')
  )
  const second = repos.find((p) => p.workspaceId !== repos[0]?.workspaceId)
  const job = spaces.find((w) => w.kind === 'work' && w.sector)
  if (!second || !job) throw Error('Expected two repos and a job')
  const results = []
  const heard = async (name, child, at = dir) => {
    const report = await child.result()
    results.push({ case: name, sessionId: report.sessionId, said: report.said, row: stored(at, report.sessionId), read: report.results })
  }
  const send = async (id, text) => {
    await until('Thread at rest', () => resting(dir, id))
    await host('session.send', { sessionId: id, text })
  }
  // One start a turn, each heard before the next: a thread's block is made before the next thread exists.
  const master = async (name, where) => {
    const session = await host('session.create', { ...base, master: true, permission: 'auto', title: 'Proof master: ' + name, ...where })
    let first = true
    return {
      id: session.id,
      start: async (label, args = {}, script = [], at) => {
        const child = turn(dir, script)
        const parent = turn(dir, [{ tool: 'app_start_thread', args: { ...base, title: 'Proof thread: ' + label, firstMessage: child.text, ...args } }])
        await send(session.id, parent.text)
        const report = await parent.result()
        if (first) results.push({ case: name + ' master', sessionId: report.sessionId, said: report.said, row: stored(dir, session.id) })
        first = false
        const reply = report.results[0].result
        if (reply.isError) throw Error('Start refused: ' + (reply.content?.map((c) => c.text).join(' ') ?? '').slice(0, 500))
        await heard(label, child, at)
      }
    }
  }
  const code = await master('code', { projectId: repos[0].id })
  await code.start('first')
  await code.start('later', {}, [{ tool: 'app_read_thread', args: { threadId: code.id } }])
  await code.start('second repo', { projectId: second.id })
  const window = turn(dir, [])
  const made = await host('session.create', { ...base, permission: 'auto', title: 'Proof thread: window', projectId: repos[0].id, masterId: code.id })
  await send(made.id, window.text)
  await heard('window', window)
  const work = await master('job', { workspaceId: job.id })
  await work.start('job first')
  await work.start('job later')
  try {
    const plain = await host('session.create', { ...base, permission: 'auto', title: 'Proof thread: plain', projectId: repos[0].id, masterId: work.id })
    const asked = turn(dir, [])
    await send(plain.id, asked.text)
    await heard('plain under the job master', asked)
  } catch (e) {
    results.push({ case: 'plain under the job master', refused: e.message })
  }
  const chats = await master('chats', { scope: 'work', workspaceId: null })
  await chats.start('far', { environmentId: peer.envId }, [], dir + '/own')
  // What a reader must not find in its project block: another thread of these batches, by id or by title.
  for (const r of results)
    r.projectNames = results.filter((o) => o.sessionId && o.sessionId !== r.sessionId && r.said?.project?.includes(o.sessionId)).map((o) => o.case)
      .concat(/Proof (thread|master): /.test(r.said?.project ?? '') ? ['a proof title'] : [])
  return { results }
}

/** A thread's stamp for one kind of thread as the copy holds it, and what its mark says: no name, no path. */
export const KIND_ROW = `SELECT s.scope, s.is_master master, s.thread_type type,
  json_extract(s.link_from, '$.by') markedBy, json_extract(s.link_from, '$.projectSector') IS NOT NULL carriesJob,
  k.session_id IS NOT NULL stamped, k.instructions IS NOT NULL textRead, length(k.instructions) textBytes
  FROM sessions s LEFT JOIN session_one_kind k ON k.session_id = s.id WHERE s.id = ?`
/** The stamps on the copy, counted: every one of them, by what the thread is, and the fenced threads left without one. */
export const KIND_COUNTS = `SELECT
  (SELECT count(*) FROM session_one_kind) stamps,
  (SELECT count(*) FROM session_one_kind k JOIN sessions s ON s.id = k.session_id WHERE s.scope = 'work') workThreads,
  (SELECT count(*) FROM session_one_kind k JOIN sessions s ON s.id = k.session_id WHERE s.scope <> 'work') projectThreads,
  (SELECT count(*) FROM session_one_kind k JOIN sessions s ON s.id = k.session_id WHERE s.is_master = 1) masters,
  (SELECT count(*) FROM session_one_kind k JOIN workspaces w ON w.id = k.workspace_id WHERE w.sector = 'purdue') purdue,
  (SELECT count(*) FROM sessions s WHERE (s.scope = 'work' OR json_extract(s.link_from, '$.by') = 'thread')
    AND s.id NOT IN (SELECT session_id FROM session_one_kind)) fencedUnstamped`
/** A plain repo thread's record of its job ("A plain thread carries its job"): there or not, and nothing of the thread changed. */
export const PLAIN_ROW = `SELECT s.scope, s.link_from IS NOT NULL marked, j.session_id IS NOT NULL recorded,
  (SELECT sector FROM workspaces w WHERE w.id = j.workspace_id) sector,
  (SELECT count(*) FROM session_one_kind k WHERE k.session_id = s.id) stamped
  FROM sessions s LEFT JOIN session_job j ON j.session_id = s.id WHERE s.id = ?`
/** What a plain thread of a linked repo does in the proof with its job's tools: a document made in the job's folder, the folder listed, the Outbox read. */
export const PLAIN_TURN = [
  { tool: 'files_places', args: {} },
  { tool: 'files_make', args: { place: 'folder', kind: 'document', name: 'Proof note' } },
  { tool: 'files_list', args: { place: 'folder' } },
  { tool: 'outbox_list', args: {} }
]
/** The tools a plain thread was offered, as counts and flags: how many, a write tool of each family, and none that drives the job's screens. */
export function plainTools(tools) {
  const has = (name) => tools.includes(name)
  return { count: tools.length, files_make: has('files_make'), doc_write: has('doc_write'), outbox_request: has('outbox_request'), mail_offer: has('mail_offer'), screens: tools.filter((t) => /^(windows_|browser_|box_browser_)/.test(t)).length }
}
/** The records on the copy, counted: all of them, Purdue's (never one), any on a thread that carries its job another
 *  way (never one), the jobs they name, and the unfenced repo threads left without one. */
export const PLAIN_COUNTS = `SELECT
  (SELECT count(*) FROM session_job) recorded,
  (SELECT count(*) FROM session_job j JOIN workspaces w ON w.id = j.workspace_id WHERE w.sector = 'purdue') purdue,
  (SELECT count(*) FROM session_job j JOIN sessions s ON s.id = j.session_id
    WHERE s.scope = 'work' OR json_extract(s.link_from, '$.by') = 'thread' OR s.agent_type = 'reviewer') notPlain,
  (SELECT count(*) FROM session_job j WHERE j.session_id IN (SELECT session_id FROM session_one_kind)) alsoStamped,
  (SELECT count(DISTINCT workspace_id) FROM session_job) jobs,
  (SELECT count(*) FROM sessions s WHERE s.scope <> 'work' AND (s.link_from IS NULL OR json_extract(s.link_from, '$.by') <> 'thread')
    AND s.id NOT IN (SELECT session_id FROM session_job)) unrecorded`
function kindRead(base, sql, ...args) {
  const db = new DatabaseSync(base + '/data/docket.db', { readOnly: true })
  try {
    return db.prepare(sql).get(...args)
  } finally {
    db.close()
  }
}
/** A thread id as a proof may name it: one of the copy's own rows, never a path or a statement. */
export function kindThread(input) {
  if (input === undefined || input === '') return undefined
  if (typeof input !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(input)) throw Error('Unsupported thread id')
  return input
}

/**
 * One kind of thread on the copy (docs/agents/workspace-links.md "One kind of thread"). It reports the stamps the
 * boot's backfill left (`stamps`), and for a thread he names the row of it (`thread`): a thread from before the kind
 * must carry a stamp with no press. Then a thread of one of his jobs starts a thread in a repo linked to that job
 * (`app_start_thread {workspaceId}`) twice: with the job as it stands (nothing stored: the kind is on), and with his
 * limit switched on by the copy's owner key (`oneKind: false`), which is put back. Each reports the tools its thread
 * was offered and its row. Before both, his own start in that repo (the repo named, no job) reports the record the
 * host kept of its job (`plain.born`), beside the records the boot's backfill left (`plain`, "A plain thread carries
 * its job"). His own repos are read-only in the run's namespace and a started thread needs a worktree
 * of its own, so the repo is a scratch one this proof makes and links to the job on the copy alone.
 */
async function oneKind(dir, threadId) {
  const host = client(dir)
  const base = { provider: 'codex', model: 'gpt-6.3-astra', threadType: 'chat' }
  const spaces = await host('workspace.list')
  const links = (await host('work.links.list')).links ?? []
  const job = spaces.find((w) => w.kind === 'work' && w.sector && w.sector !== 'purdue' && !w.home && links.some((l) => l.workWorkspaceId === w.id))
  if (!job) throw Error('Expected a job with a linked repo')
  const here = links.find((l) => l.workWorkspaceId === job.id).workHost
  const before = (await host('work.workspace.get', { workspaceId: job.id })).oneKind
  // A scratch repo with a remote that holds a CLAUDE.md, linked to the job by the copy's owner.
  // A name of its own, so the proof runs again on the same pair.
  const path = dir + '/kind-repo-' + randomBytes(4).toString('hex')
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=proof', '-c', 'user.email=proof@localhost', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
  mkdirSync(path + '-seed', { recursive: true })
  git(path + '-seed', 'init', '-q', '-b', 'main')
  writeFileSync(path + '-seed/CLAUDE.md', 'Proof repo: run the tests.\n')
  git(path + '-seed', 'add', '-A')
  git(path + '-seed', 'commit', '-qm', 'first')
  execFileSync('git', ['clone', '-q', '--bare', path + '-seed', path + '-remote.git'])
  execFileSync('git', ['clone', '-q', path + '-remote.git', path])
  const code = await host('workspace.create', { path, name: 'Proof repo' })
  await host('work.links.set', { workWorkspaceId: job.id, code: { host: here, workspaceId: code.id, name: 'Proof repo' }, linked: true })
  const row = (id) => ({ ...kindRead(dir, KIND_ROW, id), linkedRepo: stored(dir, id)?.repos })
  const pass = async (label) => {
    const child = turn(dir, [])
    const parent = turn(dir, [{ tool: 'app_start_thread', args: { ...base, title: 'Proof thread: in the linked repo', workspaceId: code.id, firstMessage: child.text } }])
    const session = await host('session.create', { ...base, permission: 'auto', title: 'Proof thread: of the job', workspaceId: job.id })
    await host('session.send', { sessionId: session.id, text: parent.text })
    const report = await parent.result()
    const reply = report.results[0].result
    const starter = { tools: report.tools, servers: report.servers, row: row(session.id) }
    if (reply.isError) return { case: label, starter, refused: (reply.content?.map((c) => c.text).join(' ') ?? '').slice(0, 500) }
    const kid = await child.result()
    return { case: label, starter, started: { tools: kid.tools, servers: kid.servers, row: row(kid.sessionId) } }
  }
  const results = []
  let plain
  try {
    // His own start in the linked repo, as Classic and the phone send it: the repo named, no job. A plain thread, and
    // the host records the repo's job for it.
    const mine = await host('session.create', { ...base, permission: 'auto', title: 'Proof thread: his own, in the linked repo', workspaceId: code.id })
    plain = kindRead(dir, PLAIN_ROW, mine.id)
    // And it has the job's things ("A plain thread has its job's things"): one turn of it, through its own bridge,
    // makes a document in the job's folder and reads the job's Outbox. Nothing here leaves the copy.
    const work = turn(dir, PLAIN_TURN)
    await host('session.send', { sessionId: mine.id, text: work.text })
    const did = await work.result()
    plain.tools = plainTools(did.tools)
    plain.calls = did.results.map((r, i) => ({ tool: PLAIN_TURN[i].tool, refused: r.result?.isError === true, ...(PLAIN_TURN[i].tool.startsWith('files_') ? { said: (r.result?.content?.map((c) => c.text).join(' ') ?? '').slice(0, 300) } : {}) }))
    plain.after = kindRead(dir, PLAIN_ROW, mine.id)
    results.push(await pass('as the job stands'))
    await host('work.workspace.set', { workspaceId: job.id, patch: { oneKind: false } })
    results.push(await pass('his limit on'))
  } finally {
    // As it stood: what he stored, or on where he stored nothing (the kit cannot unset a key; on reads the same).
    await host('work.workspace.set', { workspaceId: job.id, patch: { oneKind: before !== false } })
    await host('work.links.set', { workWorkspaceId: job.id, code: { host: here, workspaceId: code.id }, linked: false }).catch(() => {})
  }
  for (const r of results) {
    const mine = new Set(r.starter.tools)
    if (r.started) r.started.beyondStarter = r.started.tools.filter((t) => !mine.has(t))
    if (r.started) r.started.jobTools = r.started.tools.filter((t) => /^(files_|doc_|mail_|outbox_|work_)/.test(t)).length
  }
  return { results, sector: job.sector, stored: before ?? null, stamps: kindRead(dir, KIND_COUNTS), plain: { born: plain, ...kindRead(dir, PLAIN_COUNTS) }, ...(threadId ? { thread: kindRead(dir, KIND_ROW, threadId) ?? null } : {}) }
}

/** A process that still runs: there, and no zombie waiting to be reaped. */
function alive(pid) {
  try {
    const stat = readFileSync('/proc/' + pid + '/stat', 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z'
  } catch {
    return false
  }
}
/** Every process of this run's private PID namespace that runs now. */
const everyPid = () => readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number).filter(alive)
const kidsOf = (pid) => {
  try {
    return readFileSync('/proc/' + pid + '/task/' + pid + '/children', 'utf8').trim().split(/\s+/).filter(Boolean).map(Number)
  } catch {
    return []
  }
}

/**
 * His Stop on the copy (docs/agents/what-is-running.md "Stop"), against real processes that are this proof's own:
 * two scratch threads, each with scratch sleeps under its scripted agent app (`scripted.mjs` `hold`). The host
 * must list each thread's things, refuse another thread's thing in a thread's scope, refuse an agent app and an
 * id it does not hold, then end one thing and that thing alone: every other process of the run's private PID
 * namespace is counted before and after. Nothing outside the namespace can be reached from here.
 */
async function running(dir) {
  const host = client(dir)
  const base = { provider: 'codex', model: 'gpt-6.3-astra', threadType: 'chat', permission: 'auto', scope: 'work', workspaceId: null }
  const start = async (title, script) => {
    const child = turn(dir, script)
    const session = await host('session.create', { ...base, title })
    await host('session.send', { sessionId: session.id, text: child.text })
    const report = await child.result()
    if (report.sessionId !== session.id || !report.held) throw Error('Wrong scratch thread')
    const pid = (kind) => report.held.find((h) => h.hold === kind)?.pid
    return { id: session.id, agent: report.agent, own: pid('own'), beside: pid('beside') }
  }
  const one = await start('Scratch thread one', [{ hold: 'own' }, { hold: 'beside' }])
  const two = await start('Scratch thread two', [{ hold: 'own' }])
  // The top of a thing in its own group, and the sleeps under it.
  const tree = (pid) => [pid, ...kidsOf(pid)]
  const things = async (thread) => (await host('running.get', { scope: { thread } })).things
  const seen = (list) => list.map((t) => ({ kind: t.kind, name: t.name, processes: t.processes, state: t.state, stop: t.stop }))
  // The book reads a look a moment old: wait until it lists what the threads started.
  const listed = await until('Things listed', async () => {
    const mine = await things(one.id)
    const theirs = await things(two.id)
    const found = { own: mine.find((t) => t.kind !== 'agent' && t.processes === 3), beside: mine.find((t) => t.kind !== 'agent' && t.processes === 1), agent: mine.find((t) => t.kind === 'agent'), other: theirs.find((t) => t.kind !== 'agent' && t.processes === 3) }
    return found.own && found.beside && found.agent && found.other && { ...found, mine, theirs }
  })
  const ownPids = tree(one.own)
  const otherPids = tree(two.own)
  if (ownPids.length !== 3 || otherPids.length !== 3) throw Error('Scratch tree missing')
  const pause = (ms) => new Promise((done) => setTimeout(done, ms))
  const nameOf = (pid) => {
    try {
      return readFileSync('/proc/' + pid + '/comm', 'utf8').trim()
    } catch {
      return '?'
    }
  }
  // What runs steadily in the namespace: there at two looks two seconds apart, so a helper that lives a moment is no part of the count.
  const steady = async () => {
    const first = new Set(everyPid())
    await pause(2000)
    return new Map(everyPid().filter((pid) => first.has(pid)).map((pid) => [pid, nameOf(pid)]))
  }
  const counted = await steady()
  const steps = []
  const ask = async (label, params, dies) => {
    const before = await steady()
    const answer = await host('running.stop', params)
    if (dies.length) await until(label + ': ended', () => dies.every((pid) => !alive(pid)))
    // A refusal must end nothing: give a wrong signal time to land before counting.
    else await pause(1500)
    const now = new Set(everyPid())
    // Every steady process that went and was not asked to: its program's name, so the report says what it was.
    const alsoGone = [...before].filter(([pid]) => !now.has(pid) && !dies.includes(pid)).map(([, name]) => name)
    steps.push({ label, answer, ended: dies.length, alsoGone: alsoGone.length, ...(alsoGone.length && { alsoGoneNames: alsoGone }) })
  }
  await ask('another thread\'s thing, asked in this thread\'s scope', { thing: listed.other.id, scope: { thread: one.id } }, [])
  await ask('the thread\'s own agent app', { thing: listed.agent.id, scope: { thread: one.id } }, [])
  await ask('an id the book does not hold', { thing: 'no-such-thing', scope: { thread: one.id } }, [])
  await ask('a thing in a process group of its own', { thing: listed.own.id, scope: { thread: one.id } }, ownPids)
  await ask('a thing left in the agent app\'s own group', { thing: listed.beside.id, scope: { thread: one.id } }, [one.beside])
  const after = await until('Things gone from the book', async () => {
    const mine = await things(one.id)
    return !mine.some((t) => t.id === listed.own.id || t.id === listed.beside.id) && mine
  })
  const stands = { agentOne: alive(one.agent), agentTwo: alive(two.agent), otherThing: otherPids.every(alive), server: alive(read(dir + '/data/server.json').pid) }
  const ok =
    steps.slice(0, 3).every((s) => s.answer.stopped === false && s.alsoGone === 0) &&
    steps.slice(3).every((s) => s.answer.stopped === true && s.alsoGone === 0) &&
    Object.values(stands).every(Boolean)
  return { ok, results: [], listed: { one: seen(listed.mine), two: seen(listed.theirs) }, steps, after: seen(after), stands, processes: { before: counted.size, after: everyPid().length } }
}

// Only these proof operations cross the socket. The two admin ports stay private.
export async function control(dir, peer) {
  const server = createServer(async (req, res) => {
    try {
      let body = ''
      for await (const block of req) body += block
      const input = JSON.parse(body)
      const output = input.away ? await away(dir, input.away) : input.onekind === true ? await oneKind(dir, kindThread(input.thread)) : input.batch === true ? await batch(dir, peer) : input.plan === true ? await runPlanProof(dir, turn, resting) : input.running === true ? await running(dir) : input.starts === true ? await startsProof(dir, peer, turn, resting) : await drive(dir, peer, input)
      // A refused start is a failure of the one-kind proof (a batch's own cases name the refusals they expect).
      if (output.results.some((r) => r.result?.isError || (input.onekind === true && r.refused)) || (input.running === true && output.ok === false)) res.writeHead(422)
      res.end(JSON.stringify(output) + '\n')
    } catch (e) {
      res.writeHead(400)
      res.end(JSON.stringify({ error: e.message }))
    }
  })
  server.listen(dir + '/drive.sock')
  await once(server, 'listening')
}

if (process.argv[1] === import.meta.filename) {
  const awayRun = process.argv[2] === 'away'
  const batchRun = ['batch', 'plan', 'starts'].includes(process.argv[2])
  const startsRun = process.argv[2] === 'starts'
  const planRun = process.argv[2] === 'plan'
  const runningRun = process.argv[2] === 'running'
  const kindRun = process.argv[2] === 'onekind'
  const [name, target, sector, raw = '[{"tool":"files_places"}]', type] = process.argv.slice(awayRun || batchRun || runningRun || kindRun ? 3 : 2)
  if (ownedRun(name).mode !== 'pair') throw Error('Expected a named pair')
  const dir = root + '/' + name
  if (!read(dir + '/ready.json').peer) throw Error('Start proof pair first')
  const req = request({ socketPath: dir + '/drive.sock', method: 'POST' }, (res) => {
    res.pipe(process.stdout)
    if (res.statusCode !== 200) process.exitCode = 1
  })
  // `away NAME JSON`: the second argument is the steps.
  // `batch NAME`, `plan NAME`, `starts NAME` and `running NAME`: no more arguments.
  // `onekind NAME [THREAD]`: the second argument is a thread of the copy to report the stamp of.
  req.end(JSON.stringify(kindRun ? { onekind: true, thread: kindThread(target) } : runningRun ? { running: true } : startsRun ? { starts: true } : planRun ? { plan: true } : batchRun ? { batch: true } : awayRun ? { away: awaySteps(JSON.parse(target)) } : { target, sector, script: steps(JSON.parse(raw)), type: kind(type) }))
}
