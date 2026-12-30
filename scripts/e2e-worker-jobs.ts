/**
 * A job's code threads on workers for real (docs/agents/workspace-links.md "On a worker"): a home box and two
 * Linux workers, Work on at all three and no LifeOS sign-in at the workers, isolated headless instances of the BUILT tree (scripts/lib/workerRig.ts). The job
 * and its repo are on the box alone; GitHub is a bare repo in the run's folder behind a stand-in `gh`.
 *  1. a thread of the job starts a thread on worker 1: the repo is cloned there by itself, the thread has no Work tools
 *     and its mark names the job at the box, with no sector
 *  2. a project thread of the box, with a commit and uncommitted work, moves to worker 1 and on to worker 2, which
 *     clones the repo, and back to the box, where its job is asked for again
 *  3. one that read the job's LifeOS stays, and says why
 *  4. an unlinked repo is refused; nothing is cloned
 *  5. a folder of repos, copied to the workers by hand: a start finds it by its name, a start in the job itself runs
 *     there too, and a thread in it moves out, on and back; one with unsaved work in a worktree it made stays
 *  6. a worker takes no LifeOS sign-in
 *  7. a job's thread on a worker lists the job's files by way of the box, and has no tool that reads mail, messages,
 *     LifeOS or a document
 * Run: bun scripts/e2e-worker-jobs.ts   (build first: electron-vite build). TC_KEEP=1 keeps the run's folder.
 */
import './lib/asOwner'
import { createHmac, randomBytes } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { bare, Rig, type Inst } from './lib/workerRig'

const rig = new Rig('jobs')
const { check } = rig
process.on('SIGINT', () => (check('the proof ran to its end', false, 'stopped by hand'), void rig.end()))

const G = await rig.inst('mac', { TEMP_CODE_BUILD_PLATFORM: 'darwin' })
const X = await rig.inst('box')
const W1 = await rig.inst('worker1', { TEMP_CODE_WORKER: '1' })
const W2 = await rig.inst('worker2', { TEMP_CODE_WORKER: '1' })
const all = [X, G, W1, W2]
/** The key of the workers' tool tokens, so this script calls a thread's job tools as its harness does (work/ctx.ts). */
const seed = randomBytes(32).toString('hex')
const token = (id: string): string => createHmac('sha256', Buffer.from(seed, 'hex')).update(id).digest('base64url')
for (const w of [W1, W2]) w.extra.TEMP_CODE_WORK_TOKEN_SEED = seed
rig.vault(G, { account: 'proof@example.test' })
const origin = join(rig.root, 'proj.git')
const gh = join(rig.root, 'bin')
mkdirSync(gh)
writeFileSync(join(gh, 'gh'), `#!/bin/bash
case "$1 $2" in
  "auth token") echo proof ;;
  "repo clone") exec git clone --quiet "https://github.com/$3.git" "$4" ;;
  *) exit 1 ;;
esac
`)
chmodSync(join(gh, 'gh'), 0o755)
for (const i of all) {
  i.extra.PATH = `${gh}:${process.env.PATH}`
  writeFileSync(join(i.home, '.gitconfig'), `${readFileSync(join(i.home, '.gitconfig'), 'utf8')}[url "file://${rig.root}/"]\n\tinsteadOf = https://github.com/proof/\n`)
}
const proj = join(X.work, 'proj')
const sql = <T>(i: Inst, text: string, ...args: string[]): T | undefined => {
  const db = new DatabaseSync(join(i.data, existsSync(join(i.data, 'docket.db')) ? 'docket.db' : 'temp-code.db'))
  try {
    return db.prepare(text).get(...args) as T | undefined
  } finally {
    db.close()
  }
}
const mark = (i: Inst, id: string): { by?: string; host?: string; workspaceId?: string; projectSector?: string } =>
  JSON.parse(sql<{ link_from: string | null }>(i, 'SELECT link_from FROM sessions WHERE id = ?', bare(id))?.link_from ?? '{}')

try {
  await rig.start(X, G, W1, W2)
  rig.note(`X ${X.env}, G ${G.env}, W1 ${W1.env}, W2 ${W2.env}; logs under ${rig.root}`)
  await rig.giver(G, X)
  for (const [n, w] of [W1, W2].entries()) check(`worker ${n + 1} joins`, (await rig.join(G, w, `cosmic-worker-${n + 1}`)).code === 0)
  for (const w of [W1, W2])
    await rig.until(`${w.name} holds the account`, 90_000, async () => (await rig.rpc<{ providers: { claude: { profiles: unknown[] } } }>(w, 'accounts.list')).providers.claude.profiles.length > 0)
  for (const i of all) await rig.rpc(i, 'defaults.set', { workspaceId: null, defaults: { provider: 'claude', model: '', reasoning: 'medium', permission: 'auto' } })
  rig.git(rig.root, 'init', '--bare', '-q', '-b', 'main', origin)
  mkdirSync(proj)
  rig.git(proj, 'init', '-q', '-b', 'main')
  writeFileSync(join(proj, 'a.txt'), 'one\n')
  rig.git(proj, 'add', '.')
  rig.git(proj, 'commit', '-qm', 'first')
  rig.git(proj, 'remote', 'add', 'origin', 'https://github.com/proof/proj.git')
  rig.git(proj, 'push', '-q', origin, 'main')
  rig.git(proj, 'update-ref', 'refs/remotes/origin/main', 'HEAD')

  for (const i of [X, W1, W2]) await rig.rpc(i, 'work.set', { enabled: true })
  const code = await rig.rpc<{ id: string }>(X, 'workspace.create', { path: proj, name: 'proj' })
  const project = await rig.rpc<{ id: string }>(X, 'project.create', { workspaceId: code.id, name: 'proj', mode: 'local' })
  const job = await rig.rpc<{ id: string }>(X, 'workspace.create', { name: 'Cosmic', kind: 'work', sector: 'cosmic' })
  const linkId = async (): Promise<string | null> => (await rig.rpc<{ id: string; linkId?: string | null }[]>(X, 'workspace.list')).find((w) => w.id === code.id)?.linkId ?? null
  const link = async (linked: boolean): Promise<unknown> => rig.rpc(X, 'work.links.set', { workWorkspaceId: job.id, code: { host: X.env, workspaceId: code.id, linkId: await linkId(), name: 'proj' }, linked })
  await link(true)
  const chat = await rig.rpc<{ id: string }>(X, 'session.create', { provider: 'claude', workspaceId: job.id, scope: 'work', title: 'The job', threadType: 'chat', permission: 'auto' })
  const start = async (title: string, message: string, on?: Inst): Promise<string> => {
    const r = await rig.rpc<{ threadId: string } | string>(X, 'app.startThread', { sessionId: chat.id, threadType: 'implementation', provider: 'claude', title, projectId: project.id, firstMessage: message, ...(on ? { environmentId: on.env } : {}) })
    if (typeof r === 'string') throw new Error(r)
    return r.threadId
  }
  const rest = (i: Inst, id: string): Promise<unknown> => rig.until(`${bare(id)} rests on ${i.name}`, 120_000, async () => (await rig.thread(i, id))?.status === 'idle')
  const move = (id: string, from: Inst, to: Inst, over: object = {}): Promise<{ cwd: string }> => rig.rpc(X, 'session.move', { sessionId: bare(id), from: from.env, to: to.env, ...over }, 200_000)
  const words = async (i: Inst, id: string): Promise<string> => JSON.stringify(await rig.rows(i, id))

  /** Both workers dialled the box again after its restart. */
  const back = (): Promise<void> => rig.until('the workers are back on the box', 90_000, async () => {
    for (const w of [W1, W2]) if (/not a host this one reaches|not connected/.test(await rig.refused(move('nobody', w, X)))) return false
    return true
  })

  await rig.stage('1. a start on a worker', async () => {
    const id = await start('on worker 1', 'RUN[pwd > ../started]', W1)
    await rig.until('it ran', 120_000, () => !!sql(W1, "SELECT 1 FROM sessions WHERE status = 'idle' AND id = ?", bare(id)))
    await rest(W1, id)
    const t = await rig.thread(W1, id)
    check('the repo was cloned there and the thread works in it', !!t && existsSync(join(W1.work, 'proj', 'a.txt')) && t.cwd !== join(W1.work, 'proj') && existsSync(join(t.cwd, 'a.txt')), t?.cwd)
    const m = mark(W1, id)
    check('its mark names the job at the box, with no sector', m.host === X.env && m.workspaceId === job.id && !m.projectSector, JSON.stringify(m))
    check('no workspace of a job is on the worker', !sql(W1, "SELECT 1 AS n FROM workspaces WHERE kind = 'work'"))
  })

  await rig.stage('2. a project thread moves out, on, and back', async () => {
    const id = await start('moves', 'RUN[echo two > b.txt && git add . && git commit -qm two && echo changed >> a.txt && echo new > c.txt]')
    await rest(X, id)
    // The box of this proof has no LifeOS sign-in, so the job is pinned by hand as a signed-in one pins it.
    await rig.stop(X)
    sql(X, 'UPDATE sessions SET link_from = ?, project_press = 1 WHERE id = ? RETURNING id', JSON.stringify({ ...mark(X, id), projectSector: 'cosmic' }), id)
    sql(X, 'DELETE FROM settings WHERE key = ? RETURNING key', `job.late.${id}`)
    await rig.start(X)
    await back()
    const at = (await rig.thread(X, id))!.cwd
    const head = rig.git(at, 'rev-parse', 'HEAD')
    const whole = (cwd: string): boolean => rig.git(cwd, 'rev-parse', 'HEAD') === head && readFileSync(join(cwd, 'a.txt'), 'utf8') === 'one\nchanged\n' && existsSync(join(cwd, 'c.txt'))
    let from = X
    for (const to of [W1, W2]) {
      const name = `${from.name} → ${to.name}`
      const moved = await move(id, from, to).catch((e: Error) => e)
      if (moved instanceof Error) return check(name, false, moved.message)
      const t = await rig.thread(to, id)
      check(`${name}: whole, in a worktree of its own`, !!t && t.cwd !== join(to.work, 'proj') && whole(t.cwd), t && `${t.cwd} ${rig.git(t.cwd, 'status', '--short')}`)
      const m = mark(to, id)
      check(`${name}: no sector, and the job named at the box`, m.host === X.env && m.workspaceId === job.id && !m.projectSector, JSON.stringify(m))
      await rig.rpc(to, 'session.send', { sessionId: id, text: `RUN[pwd > ../../../../went]` })
      await rig.until(`${name}: a turn runs`, 90_000, async () => (await words(to, id)).includes('went') && (await rig.thread(to, id))?.status === 'idle')
      from = to
    }
    check('nothing went to GitHub', rig.git(origin, 'branch', '--list').split('\n').length === 1, rig.git(origin, 'branch', '--list'))
    const home = await move(id, W2, X).catch((e: Error) => e)
    check('worker 2 → the box', !(home instanceof Error) && !!(await rig.thread(X, id)), home instanceof Error ? home.message : undefined)
    check('the box asks for its job again', !!sql(X, 'SELECT 1 AS n FROM settings WHERE key = ?', `job.late.${id}`))
  })

  await rig.stage('3. a thread that read the job stays', async () => {
    const id = await start('read mail', 'RUN[true]')
    await rest(X, id)
    await rig.stop(X)
    sql(X, 'INSERT INTO events (session_id, seq, ts, payload) SELECT ?, max(seq) + 1, 1, ? FROM events WHERE session_id = ? RETURNING seq', id, JSON.stringify({ type: 'tool-call', callId: 'm', name: 'mcp__app__lifeos__search_mail', input: {} }), id)
    await rig.start(X)
    await back()
    const why = await rig.refused(move(id, X, W1))
    check('it stays, and says what it read', why.includes('lifeos__search_mail') && !!(await rig.thread(X, id)) && !(await rig.thread(W1, id)), why)
  })

  await rig.stage('4. a repo the job is not linked to', async () => {
    const id = await start('unlinked', 'RUN[true]')
    await rest(X, id)
    await link(false)
    const why = await rig.refused(move(id, X, W2))
    check('it stays, in words', why.length > 0 && !!(await rig.thread(X, id)) && !(await rig.thread(W2, id)), why)
    await link(true)
  })
  await rig.stage('5. a folder of repos', async () => {
    const shop = join(X.work, 'shop')
    for (const name of ['one', 'two']) {
      mkdirSync(join(shop, name), { recursive: true })
      rig.git(join(shop, name), 'init', '-q', '-b', 'main')
      writeFileSync(join(shop, name, 'a.txt'), `${name}\n`)
      rig.git(join(shop, name), 'add', '.')
      rig.git(join(shop, name), 'commit', '-qm', 'first')
    }
    for (const w of [W1, W2]) cpSync(shop, join(w.work, 'shop'), { recursive: true })
    const ws = await rig.rpc<{ id: string }>(X, 'workspace.create', { path: shop, name: 'shop' })
    const row = await rig.rpc<{ id: string }>(X, 'project.create', { workspaceId: ws.id, name: 'shop', mode: 'local' })
    const id = (await rig.rpc<{ id: string; linkId?: string | null }[]>(X, 'workspace.list')).find((w) => w.id === ws.id)?.linkId ?? null
    await rig.rpc(X, 'work.links.set', { workWorkspaceId: job.id, code: { host: X.env, workspaceId: ws.id, linkId: id, name: 'shop' }, linked: true })
    const run = async (by: string, over: object): Promise<string> => {
      const r = await rig.rpc<{ threadId: string } | string>(X, 'app.startThread', { sessionId: by, threadType: 'implementation', provider: 'claude', title: 'in the shop', firstMessage: 'RUN[pwd]', ...over })
      if (typeof r === 'string') throw new Error(r)
      return r.threadId
    }
    // One starts threads and one moves: with no LifeOS sign-in at this box, a pinned thread runs no turn for the reports it is sent.
    const here = await run(chat.id, { projectId: row.id })
    const goes = await run(chat.id, { projectId: row.id })
    for (const id of [here, goes]) await rest(X, id)
    await rig.stop(X)
    for (const id of [here, goes]) {
      sql(X, 'UPDATE sessions SET link_from = ?, project_press = 1 WHERE id = ? RETURNING id', JSON.stringify({ ...mark(X, id), projectSector: 'cosmic' }), id)
      sql(X, 'DELETE FROM settings WHERE key = ? RETURNING key', `job.late.${id}`)
    }
    await rig.start(X)
    await back()
    const lands = async (name: string, on: Inst, start: () => Promise<string>): Promise<void> => {
      const id = await start().catch((e: Error) => e)
      if (id instanceof Error) return check(name, false, id.message)
      await rig.until(`${name}: it ran`, 60_000, () => !!sql(on, "SELECT 1 FROM sessions WHERE status = 'idle' AND id = ?", bare(id)))
      const t = await rig.thread(on, id)
      const m = mark(on, id)
      check(name, t?.cwd === join(on.work, 'shop') && m.host === X.env && m.workspaceId === job.id && !m.projectSector && !sql(on, "SELECT 1 AS n FROM workspaces WHERE kind = 'work'"), `${t?.cwd} ${JSON.stringify(m)}`)
    }
    // The first start in the job itself has no copy of the folder's row there yet: it is found by its name.
    await lands('a start in the job itself, from the folder, runs in the folder on worker 2', W2, () => run(here, { workspaceId: job.id, environmentId: W2.env }))
    await lands('a start in the repo finds the folder on worker 1', W1, () => run(here, { environmentId: W1.env }))
    await lands('a start in the job itself on worker 1, with the folder known there', W1, () => run(here, { workspaceId: job.id, environmentId: W1.env }))
    const chatty = await rig.rpc<{ threadId: string } | string>(X, 'app.startThread', { sessionId: chat.id, threadType: 'implementation', provider: 'claude', firstMessage: 'RUN[pwd]', environmentId: W1.env })
    check('a thread of the job in no repo is refused in words', typeof chatty === 'string' && chatty.includes('is a worker'), JSON.stringify(chatty))
    let from = X
    for (const to of [W1, W2, X]) {
      const name = `the folder's thread, ${from.name} → ${to.name}`
      const moved = await move(goes, from, to).catch((e: Error) => e)
      if (moved instanceof Error) return check(name, false, moved.message)
      const t = await rig.thread(to, goes)
      await rig.rpc(to, 'session.send', { sessionId: goes, text: `RUN[echo at-${to.name}-$PWD]` })
      const ran = await rig.until(`${name}: a turn runs`, 60_000, async () => (await words(to, goes)).includes(`at-${to.name}-`) && (await rig.thread(to, goes))?.status === 'idle').then(() => true, () => false)
      check(name, ran && t?.cwd === join(to.work, 'shop') && !!mark(to, goes).workspaceId && !mark(to, goes).projectSector, `${t?.cwd} ${JSON.stringify(mark(to, goes))}`)
      from = to
    }
  })

  await rig.stage('6. no LifeOS sign-in on a worker', async () => {
    for (const [method, params] of [['work.lifeos.pairStart', {}], ['work.lifeos.setToken', { token: `lo_${'a'.repeat(43)}` }]] as const) {
      const why = await rig.refused(rig.rpc(W1, method, params))
      check(`${method} is refused with Work on`, why.includes('is a worker'), why)
    }
  })

  await rig.stage("7. the job's file names, and nothing else of it", async () => {
    const folder = sql<{ path: string }>(X, 'SELECT path FROM workspaces WHERE id = ?', job.id)!.path
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'boss-list.txt'), 'the words inside\n')
    const id = bare(await start('reads the job', 'RUN[true]', W1))
    await rig.until('it ran', 60_000, () => !!sql(W1, "SELECT 1 FROM sessions WHERE status = 'idle' AND id = ?", id))
    const listed = await rig.rpc<{ tools: { name: string }[] }>(W1, 'app.workTools', { sessionId: id, token: token(id) })
    check('it has the file names and the repos of the job, and no other tool', listed.tools.map((t) => t.name).sort().join() === 'files_list,files_places,files_search,repo_list,repo_open', JSON.stringify(listed.tools.map((t) => t.name)))
    let calls = 0
    const call = (tool: string, args: object): Promise<string> => rig.rpc(W1, 'app.workCall', { sessionId: id, token: token(id), call: ++calls, tool, args }, 60_000).then((r) => JSON.stringify(r), (e: Error) => e.message)
    const places = await call('files_places', {})
    const names = await call('files_list', { place: 'folder' })
    check("the box answers the job's file names", names.includes('boss-list.txt') && names.includes('Material from Cosmic'), `${places} ${names}`)
    const found = await call('files_search', { query: 'inside' })
    check('a search by words answers names alone', !found.includes('the words inside'), found)
    for (const tool of ['mail_waiting', 'messages_read', 'doc_read', 'work_search']) {
      const why = await call(tool, {})
      check(`${tool} is not there`, why.includes(`${tool} is not in this thread's tool list`), why)
    }
    check('the worker keeps no workspace of the job', !sql(W1, "SELECT 1 AS n FROM workspaces WHERE kind = 'work'"))
    check('the box knows both as workers', [W1, W2].every((w) => sql<{ value: string }>(X, "SELECT value FROM settings WHERE key = 'work.links.workers'")?.value.includes(w.env)))
  })
} catch (err) {
  check('the proof ran to its end', false, (err as Error).stack ?? String(err))
}
await rig.end()
