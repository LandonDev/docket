// Inside one job a thread is a thread (docs/agents/workspace-links.md "Starts across the link"), on a pair copy: a
// scripted master of a real job starts a thread in a repo linked to the job; that thread lists what it may start in,
// starts one back in the job, one in the job's second repo, and the same on the paired computer, which holds its own
// copy of the first repo; it spawns a helper there; and it is refused an unlinked repo in words. The three repos are
// scratch checkouts of the proof's own, linked with the copy's owner key (this kit's `client`, the stand-in for his
// window). No model runs: every thread is the scripted app-server (scripted.mjs).
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { client, until } from './pair.mjs'

const git = (path, ...args) =>
  execFileSync('git', ['-C', path, '-c', 'user.name=proof', '-c', 'user.email=proof@localhost', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function checkout(path) {
  mkdirSync(path, { recursive: true })
  git(path, 'init', '-q', '-b', 'master')
  writeFileSync(path + '/README', 'proof\n')
  git(path, 'add', '.')
  git(path, 'commit', '-qm', 'first')
  return path
}

/** A thread's row as its host stored it: ids of the proof's own things by name, his job by its sector alone. */
function row(base, id, names) {
  const db = new DatabaseSync(base + '/data/docket.db', { readOnly: true })
  try {
    const r = db.prepare('SELECT s.*, w.sector, w.kind FROM sessions s LEFT JOIN projects p ON p.id = s.project_id LEFT JOIN workspaces w ON w.id = coalesce(p.workspace_id, s.workspace_id) WHERE s.id = ?').get(id)
    if (!r) return null
    const from = r.link_from ? JSON.parse(r.link_from) : null
    const named = (v) => names.get(v) ?? (v ? 'other' : null)
    const where = r.project_id ? db.prepare('SELECT workspace_id FROM projects WHERE id = ?').get(r.project_id).workspace_id : r.workspace_id
    return {
      scope: r.scope ?? 'code', type: r.thread_type, status: r.status, permission: r.permission, place: named(where), starter: named(r.started_by), parent: named(r.parent_id), batch: named(r.master_id),
      mark: from && { by: from.by, of: named(from.workspaceId), carriesJob: !!from.projectSector, press: !!from.projectPress },
      ownWorktree: /\/worktrees\/link-/.test(r.cwd)
    }
  } finally {
    db.close()
  }
}

export async function startsProof(dir, peer, turn, resting) {
  const box = client(dir)
  const own = client(dir + '/own')
  const names = new Map([[peer.envId, 'peer']])
  const job = (await box('workspace.list')).find((w) => w.kind === 'work' && w.sector && w.sector !== 'purdue')
  if (!job) throw Error('Expected a job')
  names.set(job.id, 'job')
  const repo = async (host, base, name) => {
    const w = await host('workspace.create', { path: checkout(base + '/work/proof-' + name), name: 'proof-' + name })
    return { ...w, project: await host('project.create', { workspaceId: w.id, name: 'main', mode: 'local' }) }
  }
  const site = await repo(box, dir, 'site')
  const web = await repo(box, dir, 'web')
  const stray = await repo(box, dir, 'stray')
  for (const [w, name] of [[site, 'site'], [web, 'web'], [stray, 'stray']]) names.set(w.id, name)
  const here = (await box('remote.status')).environmentId
  for (const w of [site, web])
    await box('work.links.set', { workWorkspaceId: job.id, code: { host: here, workspaceId: w.id, name: w.name }, linked: true })

  const base = { provider: 'codex', model: 'gpt-6.3-astra', threadType: 'chat' }
  const cases = []
  const text = (r) => r?.result?.content?.map((c) => c.text).join(' ') ?? ''
  const answer = (r) => {
    try {
      const got = JSON.parse(text(r))
      return got.threadId ? { started: true, ...(got.host === peer.envId ? { on: 'peer' } : {}) } : got
    } catch {
      return { refused: text(r).slice(0, 400) }
    }
  }
  /** One start by `caller`, heard at the child when it starts one: the call's answer and the row it made. */
  const ask = async (label, caller, args, script = []) => {
    const child = turn(dir, script)
    const parent = turn(dir, [{ tool: 'app_start_thread', args: { ...base, title: 'Proof thread: ' + label, firstMessage: child.text, ...args } }])
    await until('Thread at rest', () => resting(caller.base, caller.id))
    await caller.host('session.send', { sessionId: caller.id, text: parent.text })
    const reply = answer((await parent.result()).results[0])
    if (!reply.started) return void cases.push({ case: label, ...reply })
    let report
    try {
      report = await child.result()
    } catch (e) {
      // Kept there and refused while it was placed: the starter hears that later, as a report.
      return void cases.push({ case: label, ...reply, never: e.message })
    }
    names.set(report.sessionId, label)
    const at = reply.on ? dir + '/own' : dir
    cases.push({ case: label, ...reply, row: row(at, report.sessionId, names), tools: { work: report.tools.some((t) => t.startsWith('files_')), merge: report.tools.includes('merge_branch') } })
    return { id: report.sessionId, base: at, host: reply.on ? own : box, report }
  }

  const made = await box('session.create', { ...base, master: true, permission: 'auto', title: 'Proof master: job', workspaceId: job.id })
  names.set(made.id, 'master')
  const master = { id: made.id, base: dir, host: box }
  const inRepo = await ask('master to repo', master, { workspaceId: site.id }, [{ tool: 'app_linked_workspaces' }])
  if (!inRepo) return { ok: false, results: [], cases }
  const listed = JSON.parse(text(inRepo.report.results[0]))
  cases.push({ case: 'what the repo thread may start in', listed: listed.map((r) => names.get(r.workspaceId) ?? r.kind) })
  await ask('repo to job', inRepo, { workspaceId: job.id })
  await ask('repo to second repo', inRepo, { workspaceId: web.id })
  await ask('repo to unlinked repo', inRepo, { workspaceId: stray.id })
  await ask('repo to job on the peer', inRepo, { workspaceId: job.id, environmentId: peer.envId })
  // Refused, and the two repos' link ids are minted by it (projectLinks.ts): a copy elsewhere is known by its id.
  await ask('repo to second repo on the peer, which has none', inRepo, { workspaceId: web.id, environmentId: peer.envId })
  const db = (path, sql, ...args) => {
    const at = new DatabaseSync(path + '/data/docket.db')
    try {
      return at.prepare(sql)[/^SELECT/.test(sql) ? 'get' : 'run'](...args)
    } finally {
      at.close()
    }
  }
  /** The peer's own copy of a repo, one repo across computers. */
  const twin = async (repoHere, name) => {
    const copy = await repo(own, dir + '/own', name)
    const { link_id } = db(dir, 'SELECT link_id FROM workspaces WHERE id = ?', repoHere.id)
    if (!link_id) throw Error('Expected a link id')
    db(dir + '/own', 'UPDATE workspaces SET link_id = ? WHERE id = ?', link_id, copy.id)
    names.set(copy.id, name + ' on the peer')
  }
  // The peer holds the second repo alone: the starter's own repo is confirmed by the job's home all the same.
  await twin(web, 'web')
  await ask('repo to second repo on the peer', inRepo, { workspaceId: web.id, environmentId: peer.envId })
  await twin(site, 'site')
  await ask('repo to itself on the peer', inRepo, { environmentId: peer.envId })
  const child = turn(dir, [])
  const spawn = turn(dir, [{ tool: 'spawn_agent', args: { task: child.text, title: 'Proof helper', provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high', environmentId: peer.envId } }])
  await until('Thread at rest', () => resting(dir, inRepo.id))
  await box('session.send', { sessionId: inRepo.id, text: spawn.text })
  const reply = answer((await spawn.result()).results[0])
  if (reply.agentId) {
    const id = reply.agentId.split(':').at(-1)
    cases.push({ case: 'helper on the peer', started: true, on: 'peer', row: row(dir + '/own', id, names) })
  } else cases.push({ case: 'helper on the peer', ...reply })

  for (const w of [site, web])
    await box('work.links.set', { workWorkspaceId: job.id, code: { host: here, workspaceId: w.id, name: w.name }, linked: false })
  await ask('repo to job after he unlinks', inRepo, { workspaceId: job.id })
  return { results: [], cases }
}
