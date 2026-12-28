/**
 * A thread moved between a home box, two Linux workers and his Mac for real (docs/agents/several-computers.md "Moving a
 * thread between any two of his computers"): four isolated headless instances of the BUILT tree (scripts/lib/workerRig.ts).
 * The thread is recorded in its project's shared checkout and works in a worktree it made, with one commit, one changed
 * file and one new file, while the shared checkout holds someone else's change.
 *  1. his moves, asked from the Mac's window: box → worker 1 → worker 2 (the box carries it) → box → worker 1 → Mac. At
 *     each end the branch, the commit, both uncommitted files, its notes and its words are there, and it answers a turn
 *  2. a move refused says why and loses nothing: a thread at work, one with unsaved work in two folders
 *  3. by load: a master's thread on a worker that is tight goes to the other worker by itself, whole, and its master is told
 *  4. held back: no start is placed on that worker, one that names it is refused, and its threads at rest leave it
 *  5. a worker whose disk is nearly full takes no start
 *  6. a worker that dies for good: ten minutes on, its thread starts again on another from what the box keeps, whole; the
 *     dead one, back after all, does not run it a second time
 * Run: bun scripts/e2e-worker-moves.ts   (build first: electron-vite build). TC_KEEP=1 keeps the run's folder.
 */
import './lib/asOwner'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bare, Rig, sleep, type Inst } from './lib/workerRig'

const rig = new Rig('moves')
const { check } = rig
process.on('SIGINT', () => (check('the proof ran to its end', false, 'stopped by hand'), void rig.end()))
const pressure = (i: Inst): string => join(i.data, 'pressure.json')
const say = (i: Inst, numbers: object): void => writeFileSync(pressure(i), JSON.stringify(numbers))
// Every number is played: the machine under the proof may itself be full.
const EASY = { cpu: 1, memShare: 0.2, load1: 1, lagMs: 5, diskFree: 1e12, diskTotal: 2e12 }
/** Fuller than the others and still open: under the line where a full swap counts. */
const FULLER = { ...EASY, memShare: 0.78 }

const G = await rig.inst('mac', { TEMP_CODE_BUILD_PLATFORM: 'darwin' })
const X = await rig.inst('box')
const W1 = await rig.inst('worker1', { TEMP_CODE_WORKER: '1' })
const W2 = await rig.inst('worker2', { TEMP_CODE_WORKER: '1' })
const all = [X, G, W1, W2]
rig.vault(G, { account: 'proof@example.test' })
for (const i of all) {
  i.extra.TEMP_CODE_TEST_PRESSURE_FILE = pressure(i)
  say(i, EASY)
}
const proj = (i: Inst): string => join(i.work, 'proj')
const at = (env: string): Inst => all.find((i) => i.env === env)!

try {
  await rig.start(X, G, W1, W2)
  rig.note(`X ${X.env}, G ${G.env}, W1 ${W1.env}, W2 ${W2.env}; logs under ${rig.root}`)
  await rig.giver(G, X)
  for (const [n, w] of [W1, W2].entries()) check(`worker ${n + 1} joins`, (await rig.join(G, w, `cosmic-worker-${n + 1}`)).code === 0)
  const origin = join(rig.root, 'proj.git')
  rig.git(rig.root, 'init', '--bare', '-q', '-b', 'main', origin)
  for (const i of all) {
    rig.git(rig.root, 'clone', '-q', origin, proj(i))
    if (i !== X) continue
    writeFileSync(join(proj(i), 'a.txt'), 'one\n')
    rig.git(proj(i), 'checkout', '-q', '-B', 'main')
    rig.git(proj(i), 'add', '.')
    rig.git(proj(i), 'commit', '-qm', 'first')
    rig.git(proj(i), 'push', '-q', 'origin', 'main')
  }
  const projects = new Map<Inst, string>()
  for (const i of all) {
    const ws = await rig.rpc<{ id: string }>(i, 'workspace.create', { path: proj(i), name: 'proj' })
    projects.set(i, (await rig.rpc<{ id: string }>(i, 'project.create', { workspaceId: ws.id, name: 'proj', mode: 'local' })).id)
  }
  const linkOf = async (i: Inst): Promise<string | null | undefined> => (await rig.rpc<{ id: string; linkId?: string | null }[]>(i, 'project.list')).find((p) => p.id === projects.get(i))?.linkId
  await rig.until('the four copies are one project', 180_000, async () => {
    const links = await Promise.all(all.map(linkOf))
    return !!links[0] && links.every((l) => l === links[0])
  })

  const rest = (i: Inst, id: string, ms = 120_000): Promise<unknown> => rig.until(`${bare(id)} rests on ${i.name}`, ms, async () => (await rig.thread(i, id))?.status === 'idle')
  const said = async (i: Inst, id: string): Promise<string> => JSON.stringify(await rig.rows(i, id))
  /** A thread as the batch starts one, that made a worktree beside the shared checkout and worked there. */
  const worker = async (i: Inst, title: string, branch: string): Promise<string> => {
    const t = await rig.rpc<{ id: string }>(i, 'session.create', { provider: 'claude', projectId: projects.get(i), title, threadType: 'implementation', permission: 'auto' })
    const git = 'git -c user.name=Proof -c user.email=proof@example.test'
    await rig.rpc(i, 'session.send', { sessionId: t.id, text: `RUN[git worktree add ../${branch} -b ${branch}] RUN[cd ../${branch} && echo two > b.txt && git add . && ${git} commit -qm ${branch} && echo changed >> a.txt && echo new > c.txt]` })
    await rig.until(`${title} worked`, 90_000, () => existsSync(join(i.work, branch, 'c.txt')))
    await rest(i, t.id)
    return t.id
  }
  const whole = (cwd: string, branch: string, head: string): boolean =>
    existsSync(cwd) && rig.git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD') === branch && rig.git(cwd, 'rev-parse', 'HEAD') === head &&
    readFileSync(join(cwd, 'a.txt'), 'utf8') === 'one\nchanged\n' && existsSync(join(cwd, 'c.txt')) && !existsSync(join(cwd, 'theirs.txt'))

  await rig.stage('1. his moves, in every direction', async () => {
    writeFileSync(join(proj(X), 'theirs.txt'), 'someone else is at work here\n')
    const id = await worker(X, 'Fix the parser', 'fix-parser')
    const head = rig.git(join(X.work, 'fix-parser'), 'rev-parse', 'HEAD')
    await rig.rpc(X, 'session.notes.set', { sessionId: id, text: '## Goal\n\nthe parser, whole\n' }).catch((e: Error) => rig.note(e.message))
    let from = X
    for (const to of [W1, W2, X, W1, G]) {
      const name = `${from.name} → ${to.name}`
      const moved = await rig.rpc<{ cwd: string; to: string }>(G, 'session.move', { sessionId: id, from: from.env, to: to.env }).catch((e: Error) => e)
      if (moved instanceof Error) {
        check(name, false, moved.message)
        return
      }
      const t = await rig.thread(to, id)
      check(`${name}: it is there alone, in a worktree of its own`, !!t && !t.archived && t.cwd !== proj(to) && !(await rig.thread(from, id)), t?.cwd)
      check(`${name}: its branch, its commit and both uncommitted files came, and nothing of anyone else's`, !!t && whole(t.cwd, 'fix-parser', head), t && rig.git(t.cwd, 'status', '--short'))
      check(`${name}: its words came`, (await said(to, id)).includes('git worktree add ../fix-parser'))
      const mark = `turn-${from.name}-${to.name}`
      await rig.rpc(to, 'session.send', { sessionId: id, text: `RUN[pwd > /tmp/../${to.tmp.slice(1)}/${mark}]` })
      await rig.until(`${name}: a turn runs`, 90_000, () => existsSync(join(to.tmp, mark)))
      await rest(to, id)
      check(`${name}: it works on, in that folder`, readFileSync(join(to.tmp, mark), 'utf8').trim() === t?.cwd)
      from = to
    }
  })

  await rig.stage('2. a refused move loses nothing', async () => {
    const id = await worker(W1, 'Two folders', 'two-a')
    const busy = await rig.rpc<{ id: string }>(W1, 'session.create', { provider: 'claude', projectId: projects.get(W1), title: 'At work', threadType: 'implementation', permission: 'auto' })
    await rig.rpc(W1, 'session.send', { sessionId: busy.id, text: 'RUN[sleep 12]' })
    await rig.until('it runs', 60_000, async () => (await rig.thread(W1, busy.id))?.status === 'running')
    const working = await rig.refused(rig.rpc(G, 'session.move', { sessionId: busy.id, from: W1.env, to: W2.env }))
    check('a thread at work stays, and it says so', /working|running/.test(working) && !(await rig.thread(W2, busy.id)), working)
    await rig.rpc(W1, 'session.send', { sessionId: id, text: 'RUN[git worktree add ../two-b -b two-b] RUN[echo more > ../two-b/d.txt]' })
    await rig.until('the second folder has work', 60_000, () => existsSync(join(W1.work, 'two-b', 'd.txt')))
    await rest(W1, id)
    const two = await rig.refused(rig.rpc(G, 'session.move', { sessionId: id, from: W1.env, to: X.env }))
    check('unsaved work in two folders keeps it where it is, and names them', two.includes('two-a') && two.includes('two-b') && !(await rig.thread(X, id)), two)
    check('it is whole there', existsSync(join(W1.work, 'two-a', 'c.txt')) && existsSync(join(W1.work, 'two-b', 'd.txt')) && !(await rig.thread(W1, id))?.archived)
  })

  const master = await rig.rpc<{ id: string }>(X, 'session.create', { provider: 'claude', projectId: projects.get(X), title: 'Master', threadType: 'chat', permission: 'auto' })
  await rig.rpc(X, 'session.setMaster', { sessionId: master.id, master: true })
  const start = (title: string, message: string, over: object = {}): Promise<{ threadId: string; host?: string; placed?: string } | string> =>
    rig.rpc(X, 'app.startThread', { sessionId: master.id, provider: 'claude', threadType: 'implementation', firstMessage: message, title, ...over })
  const dead = new Set<Inst>()
  const hostOf = async (id: string): Promise<Inst | undefined> => {
    for (const i of all) if (!dead.has(i) && (await rig.thread(i, id))) return i
    return undefined
  }

  // A computer says which projects it holds in a round every ten minutes: asked for here, as Clone all does.
  for (const w of [W1, W2]) await rig.rpc(w, 'sync.now', { kind: 'checkouts' })
  const link = await linkOf(X)
  await rig.until('the box hears that both workers hold the project', 120_000, async () => {
    const { hosts } = await rig.rpc<{ hosts: { environmentId: string; facts: { checkouts?: { rows: { project: string | null }[] } } }[] }>(X, 'hosts.facts')
    return [W1, W2].every((w) => hosts.find((h) => h.environmentId === w.env)?.facts.checkouts?.rows.some((r) => r.project === link))
  })

  say(X, FULLER)
  say(G, FULLER)
  await sleep(35_000)
  await rig.stage('3. moved by load, from one worker to the other', async () => {
    const git = 'git -c user.name=Proof -c user.email=proof@example.test'
    const r = await start('By load', `RUN[git worktree add ../by-load -b by-load] RUN[cd ../by-load && echo two > b.txt && git add . && ${git} commit -qm two && echo changed >> a.txt && echo new > c.txt]`)
    if (typeof r === 'string') throw new Error(r)
    const first = at(r.host ?? '')
    check('it starts on the worker with the most room, not on the fuller box', first === W1 || first === W2, `${first?.name}: ${r.placed}`)
    await rig.until('it worked', 90_000, () => existsSync(join(first.work, 'by-load', 'c.txt')))
    await rest(first, r.threadId)
    const head = rig.git(join(first.work, 'by-load'), 'rev-parse', 'HEAD')
    say(first, { ...EASY, memShare: 0.97, load1: 90, lagMs: 700 })
    const other = first === W1 ? W2 : W1
    await rig.until('it moved by itself', 240_000, async () => !!(await rig.thread(other, r.threadId)))
    const t = await rig.thread(other, r.threadId)
    check('it is whole on the other worker', !!t && whole(t.cwd, 'by-load', head) && !(await rig.thread(first, r.threadId)), t?.cwd)
    check('nothing of it went to origin', !rig.git(origin, 'for-each-ref', '--format=%(refname)').includes('by-load'))
    check('its master has it on its new computer', JSON.stringify(await rig.rpc(X, 'app.checkAgent', { sessionId: master.id, agentId: `${other.env}:${bare(r.threadId)}` })).includes('moved for load'))
    say(first, EASY)
    await sleep(35_000)

    await rig.stage('4. held back from new work', async () => {
      const settings = (await rig.rpc<{ settings: object }>(X, 'hosts.get')).settings
      await rig.rpc(X, 'hosts.set', { settings: { ...settings, held: [other.env] } })
      await rig.until('its thread at rest leaves it', 240_000, async () => (await hostOf(r.threadId)) !== other && !!(await hostOf(r.threadId)))
      const now = (await hostOf(r.threadId))!
      const moved = await rig.thread(now, r.threadId)
      check('it is whole where it went', !!moved && whole(moved.cwd, 'by-load', head), `${now.name} ${moved?.cwd}`)
      const next = await start('Another', 'RUN[true]')
      check('no start is placed there', typeof next !== 'string' && next.host !== other.env, JSON.stringify(next))
      const named = await start('By name', 'RUN[true]', { environmentId: other.env })
      check('a start that names it is refused in words', typeof named === 'string' && /takes no new threads/.test(named), JSON.stringify(named))
    })
  })
  await rig.rpc(X, 'hosts.set', { settings: { ...(await rig.rpc<{ settings: object }>(X, 'hosts.get')).settings, held: [] } })

  await rig.stage('5. a disk nearly full', async () => {
    say(W1, { ...EASY, diskFree: 5e9, diskTotal: 2e12 })
    await sleep(35_000)
    for (const n of [1, 2]) {
      const r = await start(`While its disk is full ${n}`, 'RUN[true]')
      check(`start ${n} goes to the other worker`, typeof r !== 'string' && r.host === W2.env, JSON.stringify(r))
    }
  })

  await rig.stage('6. a worker that dies for good', async () => {
    say(W1, EASY)
    say(W2, FULLER)
    await sleep(35_000)
    const git = 'git -c user.name=Proof -c user.email=proof@example.test'
    const r = await start('Outlives its computer', `RUN[git worktree add ../outlive -b outlive] RUN[cd ../outlive && echo two > b.txt && git add . && ${git} commit -qm two && echo changed >> a.txt && echo new > c.txt]`)
    if (typeof r === 'string') throw new Error(r)
    check('it runs on worker 1', r.host === W1.env, r.placed)
    await rig.until('it worked', 90_000, () => existsSync(join(W1.work, 'outlive', 'c.txt')))
    await rest(W1, r.threadId)
    const head = rig.git(join(W1.work, 'outlive'), 'rev-parse', 'HEAD')
    await rig.until('the box keeps its work', 120_000, () => readdirSync(join(X.data, 'wip')).some((m) => rig.git(X.work, `--git-dir=${join(X.data, 'wip', m)}`, 'for-each-ref', '--format=%(refname)').includes(`refs/docket/wip/${bare(r.threadId)}`)))
    await rig.stop(W1, 'kill')
    dead.add(W1)
    say(W2, EASY)
    const again = (): Promise<string> => rig.rpc<string>(X, 'app.restartElsewhere', { sessionId: master.id, threadId: `${W1.env}:${bare(r.threadId)}` })
    await sleep(20_000)
    const early = await again()
    check('it is not started again while its computer may only be restarting', /^refused/.test(early), early)
    let words = early
    await rig.until('it may start again', 13 * 60_000, async () => {
      const now = await again()
      if (now.replace(/\d+ min/g, '') !== words.replace(/\d+ min/g, '')) rig.note(now)
      words = now
      return words.startsWith('Started')
    }, 20_000)
    check('its words name the computers, never their ids', !words.replace(/env_\S+:\S+/g, '').includes('env_'), words)
    const next = /as (\S+?)(?: \(|,|\.)/.exec(words)?.[1] ?? ''
    let on = W2
    await rig.until('its new computer has it', 60_000, async () => !!(on = (await hostOf(next)) ?? on) && !!(await rig.thread(on, next)))
    check('it goes to the other worker', on === W2, on.name)
    await rig.until('it is up', 120_000, async () => (await rig.thread(on, next))?.status === 'idle')
    const t = (await rig.thread(on, next))!
    check('its branch, its commit and its uncommitted files are there', whole(t.cwd, 'outlive', head) || rig.git(t.cwd, 'log', '--format=%H').includes(head), `${on.name} ${t.cwd} ${rig.git(t.cwd, 'status', '--short')}`)
    check('both uncommitted files came back', readFileSync(join(t.cwd, 'a.txt'), 'utf8').includes('changed') && existsSync(join(t.cwd, 'c.txt')))
    const askedOnce = rig.asked.filter((c) => c.includes('worktree add ../outlive')).length
    await rig.start(W1)
    dead.delete(W1)
    await rig.until('the old copy stops when its computer is back', 180_000, async () => JSON.stringify(await rig.rows(W1, r.threadId)).includes('Started again on'))
    check('it ran once', askedOnce >= 1 && rig.asked.filter((c) => c.includes('worktree add ../outlive')).length === askedOnce, `${askedOnce}`)
  })
} catch (err) {
  check('the proof ran to its end', false, (err as Error).stack ?? String(err))
}
await rig.end()
