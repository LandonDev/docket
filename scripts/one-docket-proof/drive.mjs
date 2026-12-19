import { createServer, request } from 'node:http'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'
import { ownedRun } from './owner.mjs'
import { client, until } from './pair.mjs'
import { root, save, read } from './data.mjs'
import { runPlanProof } from './runplan.mjs'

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

// Only these proof operations cross the socket. The two admin ports stay private.
export async function control(dir, peer) {
  const server = createServer(async (req, res) => {
    try {
      let body = ''
      for await (const block of req) body += block
      const input = JSON.parse(body)
      const output = input.away ? await away(dir, input.away) : input.batch === true ? await batch(dir, peer) : input.plan === true ? await runPlanProof(dir, turn, resting) : await drive(dir, peer, input)
      if (output.results.some((r) => r.result?.isError)) res.writeHead(422)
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
  const batchRun = process.argv[2] === 'batch' || process.argv[2] === 'plan'
  const planRun = process.argv[2] === 'plan'
  const [name, target, sector, raw = '[{"tool":"files_places"}]', type] = process.argv.slice(awayRun || batchRun ? 3 : 2)
  if (ownedRun(name).mode !== 'pair') throw Error('Expected a named pair')
  const dir = root + '/' + name
  if (!read(dir + '/ready.json').peer) throw Error('Start proof pair first')
  const req = request({ socketPath: dir + '/drive.sock', method: 'POST' }, (res) => {
    res.pipe(process.stdout)
    if (res.statusCode !== 200) process.exitCode = 1
  })
  // `away NAME JSON`: the second argument is the steps.
  // `batch NAME` and `plan NAME`: no more arguments.
  req.end(JSON.stringify(planRun ? { plan: true } : batchRun ? { batch: true } : awayRun ? { away: awaySteps(JSON.parse(target)) } : { target, sector, script: steps(JSON.parse(raw)), type: kind(type) }))
}
