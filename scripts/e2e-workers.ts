/**
 * A home box with two Linux workers for real (docs/agents/linux-workers.md): four isolated headless instances of the
 * BUILT tree on this box (scripts/lib/workerRig.ts), each with its own HOME, userData, vault and port, and a scripted
 * model in place of Anthropic. G plays his Mac, X the home box, W1 a worker by its service's setting
 * (TEMP_CODE_WORKER=1), W2 one by the kit's marker file alone.
 *  1. joining with no window: scripts/worker/docket-join.mjs with the link on stdin; the words match; Allow on G. The
 *     link is in no log, file, command line or environment of the worker. A bare socket joins nothing on X, and
 *     nothing twice on a worker.
 *  2. what each is: X alone is home; the box binds both as his own; each worker says worker and never headless; a
 *     worker whose setting and marker are both gone is a worker still
 *  3. the accounts his Mac gives arrive on both
 *  4. threads: a thread on X starts one on each worker, both run at once, each answer comes back to X
 *  5. a worker's restart in the middle of a turn: the thread carries on and ends once, and its command ran as asked
 *  6. the box's restart while a worker's thread runs: the turn ends there, and X has its answer after
 *  7. a worker cut off as by a power cut, and back
 * Run: bun scripts/e2e-workers.ts   (build first: electron-vite build). TC_KEEP=1 keeps the run's folder.
 */
import './lib/asOwner'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bare, Rig, sleep, type Inst } from './lib/workerRig'

const rig = new Rig('workers')
const { check } = rig
process.on('SIGINT', () => (check('the proof ran to its end', false, 'stopped by hand'), void rig.end()))
const ACCOUNT = 'proof@example.test'
type Hello = { environmentId: string; build?: { headless?: boolean; worker?: boolean } }

/** What a socket is told first. */
const hello = (i: Inst): Promise<Hello> =>
  new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${rig.port(i)}/`)
    const timer = setTimeout(() => (ws.close(), fail(new Error('no hello'))), 20_000)
    ws.addEventListener('message', (ev) => {
      const f = JSON.parse(String(ev.data)) as Hello & { push?: string }
      if (f.push !== 'hello') return
      clearTimeout(timer)
      ws.close()
      ok(f)
    })
  })
/** A request with no owner's key, as a shell on the machine makes it. */
const bareCall = (i: Inst, method: string, params: unknown): Promise<string> =>
  new Promise((ok) => {
    // The key is said only on the root path with no query, so this socket stays bare.
    const ws = new WebSocket(`ws://127.0.0.1:${rig.port(i)}/?bare=1`)
    ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 'b', method, params })))
    ws.addEventListener('message', (ev) => {
      const f = JSON.parse(String(ev.data)) as { id?: string; ok?: boolean; error?: string }
      if (f.id !== 'b') return
      ws.close()
      ok(f.ok ? 'done' : String(f.error))
    })
  })

const G = await rig.inst('mac', { TEMP_CODE_BUILD_PLATFORM: 'darwin' })
const X = await rig.inst('box')
const W1 = await rig.inst('worker1', { TEMP_CODE_WORKER: '1' })
const W2 = await rig.inst('worker2')
const workers = [W1, W2]
rig.vault(G, { account: ACCOUNT })
writeFileSync(join(W2.data, 'worker'), '')

try {
  await rig.start(X, G, W1, W2)
  rig.note(`X ${X.env}, G ${G.env}, W1 ${W1.env}, W2 ${W2.env}; logs under ${rig.root}`)

  await rig.stage('1. joining with no window', async () => {
    await rig.giver(G, X)
    const refusal = await bareCall(X, 'devices.setup.peek', { link: 'https://x.example/setup#v1.x' })
    check('a shell on the home box uses no setup link', refusal !== 'done' && refusal.length > 0, refusal)
    for (const [n, w] of workers.entries()) {
      const name = `cosmic-worker-${n + 1}`
      const joined = await rig.join(G, w, name)
      check(`${name}: docket-join ends linked`, joined.code === 0 && joined.out.includes('Linked.'), joined.out.replaceAll('\n', ' | '))
      const secret = joined.link.slice(joined.link.indexOf('#') + 1)
      check(`${name}: the link is in no log and no file there, and docket-join never said it`, rig.holds(w, secret).length === 0 && !joined.out.includes(secret), rig.holds(w, secret).join(', '))
      const seen = rig.pids(w).filter((pid) => ['cmdline', 'environ'].some((f) => {
        try {
          return readFileSync(`/proc/${pid}/${f}`, 'utf8').includes(secret)
        } catch {
          return false
        }
      }))
      check(`${name}: nor in a command line or an environment`, seen.length === 0)
      const again = await bareCall(w, 'devices.setup.start', { link: joined.link })
      check(`${name}: once linked, its shell uses no other link`, again !== 'done', again)
    }
  })
  if (rig.failures) throw new Error('nothing after the join can be proved')

  await rig.stage('2. one home, two workers', async () => {
    const [x, ...ws] = await Promise.all([X, W1, W2].map(hello))
    check('the box says headless and not worker', x.build?.headless === true && !x.build.worker, JSON.stringify(x.build))
    for (const [n, w] of ws.entries()) check(`worker ${n + 1} says worker and not headless`, w.build?.worker === true && !w.build.headless, JSON.stringify(w.build))
    const { bindings } = await rig.rpc<{ bindings: { envId: string; state: string; computerKind: string }[] }>(X, 'devices.list')
    check('the box binds both as his own', workers.every((w) => bindings.some((b) => b.envId === w.env && b.state === 'active' && b.computerKind === 'own')), JSON.stringify(bindings.map((b) => [b.state, b.computerKind])))
    // Its setting and its marker both gone: having joined is enough, and the marker is back.
    delete W1.extra.TEMP_CODE_WORKER
    rmSync(join(W1.data, 'worker'), { force: true })
    await rig.restart(W1)
    const after = await hello(W1)
    check('a worker that lost its setting and its marker is a worker still', after.build?.worker === true && !after.build.headless && existsSync(join(W1.data, 'worker')), JSON.stringify(after.build))
    W1.extra.TEMP_CODE_WORKER = '1'
  })

  await rig.stage('3. the accounts arrive', async () => {
    for (const w of workers)
      await rig.until(`${w.name} holds the account`, 90_000, async () =>
        (await rig.rpc<{ providers: { claude: { profiles: { name: string }[] } } }>(w, 'accounts.list')).providers.claude.profiles.some((p) => p.name === ACCOUNT))
    check('both workers hold the account his Mac gave', true)
  })

  // One project, cloned on every computer from one origin.
  const origin = join(rig.root, 'origin.git')
  rig.git(rig.root, 'init', '--bare', '-q', '-b', 'main', origin)
  for (const i of [X, G, W1, W2]) {
    rig.git(rig.root, 'clone', '-q', origin, join(i.work, 'proj'))
    if (i === X) {
      writeFileSync(join(i.work, 'proj', 'README.md'), 'proof\n')
      rig.git(join(i.work, 'proj'), 'add', '.')
      rig.git(join(i.work, 'proj'), 'commit', '-qm', 'first')
      rig.git(join(i.work, 'proj'), 'push', '-q', 'origin', 'HEAD:main')
    }
  }
  const caller = await rig.rpc<{ id: string }>(X, 'session.create', { provider: 'claude', cwd: join(X.work, 'proj'), title: 'on the box', threadType: 'chat', permission: 'auto' })
  const startOn = async (w: Inst, message: string): Promise<string> => {
    const r = await rig.rpc<{ threadId: string; host: string; cwd: string } | string>(X, 'app.startThread', { sessionId: caller.id, environmentId: w.env, threadType: 'chat', provider: 'claude', firstMessage: message, title: `on ${w.name}` })
    if (typeof r === 'string') throw new Error(r)
    if (r.host !== w.env) throw new Error(`it landed on ${r.host}`)
    return r.threadId
  }
  const waitFor = async (id: string): Promise<{ status: string; reply?: string; linkDown?: boolean }> =>
    JSON.parse(await rig.rpc<string>(X, 'app.waitForAgent', { sessionId: caller.id, agentId: id, timeoutSeconds: 200 }, 220_000))
  const ran = (w: Inst, file: string): number => (existsSync(join(w.work, file)) ? readFileSync(join(w.work, file), 'utf8').split('\n').filter(Boolean).length : 0)

  await rig.stage('4. threads on both workers at once', async () => {
    const began = Date.now()
    const ids = await Promise.all(workers.map((w) => startOn(w, `RUN[echo start >> ../both; sleep 6; echo end >> ../both]`)))
    await rig.until('both run', 90_000, () => workers.every((w) => ran(w, 'both') >= 1))
    check('both run at the same moment', workers.every((w) => ran(w, 'both') === 1), `${Date.now() - began} ms`)
    const settled = await Promise.all(ids.map(waitFor))
    check('each answer reaches the box', settled.every((s) => s.status === 'idle' && !s.linkDown), JSON.stringify(settled))
    check('each command ran once, on its own computer', workers.every((w) => ran(w, 'both') === 2) && ran(X, 'both') === 0)
    for (const [n, w] of workers.entries()) {
      const t = await rig.thread(w, ids[n])
      check(`${w.name}'s thread works in its own checkout`, t?.cwd === join(w.work, 'proj'), t?.cwd)
    }
  })

  await rig.stage('5. a worker restarts in the middle of a turn', async () => {
    const id = await startOn(W1, 'RUN[echo a >> ../restart; sleep 15; echo b >> ../restart] RUN[echo c >> ../restart]')
    await rig.until('the turn runs', 90_000, () => ran(W1, 'restart') === 1)
    await rig.restart(W1)
    await rig.until('its thread ends', 180_000, async () => ran(W1, 'restart') >= 2 && (await rig.thread(W1, id))?.status === 'idle')
    const s = await waitFor(id)
    check('the thread carried on after the restart and the box has its end', s.status === 'idle' && !s.linkDown, JSON.stringify(s))
    check('its last step ran once', readFileSync(join(W1.work, 'restart'), 'utf8').split('\n').filter((l) => l === 'c').length === 1, readFileSync(join(W1.work, 'restart'), 'utf8').replaceAll('\n', ' '))
    check('it is one thread, on that worker alone', (await rig.threads(W1)).filter((t) => t.id === bare(id)).length === 1 && !(await rig.thread(W2, id)) && !(await rig.thread(X, id)))
  })

  await rig.stage('6. the box restarts while a worker runs', async () => {
    const id = await startOn(W2, 'RUN[echo a >> ../boxdown; sleep 20; echo b >> ../boxdown]')
    await rig.until('the turn runs', 90_000, () => ran(W2, 'boxdown') === 1)
    await rig.stop(X)
    await sleep(3_000)
    check('the turn goes on with the box down', (await rig.thread(W2, id))?.status === 'running')
    await rig.until('the turn ends with the box down', 60_000, async () => (await rig.thread(W2, id))?.status === 'idle')
    await rig.start(X)
    await rig.until('the worker is linked again', 90_000, async () => (await waitFor(id)).linkDown !== true)
    const s = await waitFor(id)
    check('the box has the answer after its restart', s.status === 'idle' && !s.linkDown, JSON.stringify(s))
    check('the command ran once', ran(W2, 'boxdown') === 2)
  })

  await rig.stage('7. a worker loses its power and comes back', async () => {
    const id = await startOn(W2, 'RUN[echo a >> ../power; sleep 12; echo b >> ../power] RUN[echo c >> ../power]')
    await rig.until('the turn runs', 90_000, () => ran(W2, 'power') === 1)
    await rig.stop(W2, 'kill')
    await rig.until('the box sees it gone', 90_000, async () => /linkDown|does not answer|not connected|offline/i.test(await rig.rpc<string>(X, 'app.checkAgent', { sessionId: caller.id, agentId: id }).catch((e: Error) => e.message)))
    const word = await rig.refused(startOn(W2, 'hello'))
    check('a start there says it cannot, in words', word.length > 0, word)
    await rig.start(W2)
    await rig.until('its thread ends', 180_000, async () => (await rig.thread(W2, id))?.status === 'idle' && ran(W2, 'power') >= 2)
    const s = await waitFor(id)
    check('the thread carried on, on the same worker', s.status === 'idle' && !s.linkDown && readFileSync(join(W2.work, 'power'), 'utf8').trim().endsWith('c'), readFileSync(join(W2.work, 'power'), 'utf8').replaceAll('\n', ' '))
  })
} catch (err) {
  check('the proof ran to its end', false, (err as Error).stack ?? String(err))
}
await rig.end()
