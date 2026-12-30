/**
 * A page and a file of a thread on another computer, opened on a computer that has no link to it (docs/agents/
 * several-computers.md "A window sees every computer"): three isolated headless instances of the BUILT tree, "box",
 * "laptop" and "pc", the last two linked to box alone, as his are. laptop's own asset handler (what a window's
 * `tempcode-asset://…?host=<id>` asks, here through its `/asset` mirror) must answer with pc's bytes.
 *
 *  1. a page pc's thread showed loads on laptop, by laptop's lane through box; again from laptop's copy
 *  2. a file of pc's streams whole and by range
 *  3. a page pc never had is not found
 *  4. a file link's calls (renderer lib/links) cross box on the window's own lane: found, read, saved, a folder listed,
 *     its bytes taken; a key file is refused there, and a delete never crosses
 *  5. pc quits: a new page says which computer is offline and asks again by itself; the page seen before still opens
 *  6. pc comes back: the new page loads
 *
 * Run: env -u ELECTRON_RUN_AS_NODE bun scripts/e2e-far-pages.ts   (electron-vite build first; Linux)
 * Nothing here touches the installed app, a real HOME or the box's service.
 */
import './lib/asOwner'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { freePort, proofRpc } from './e2e-work-lib'

const REPO = resolve(import.meta.dir, '..')
let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
if (!existsSync(join(REPO, 'out', 'main', 'index.js'))) {
  console.error('out/main is missing: run electron-vite build first')
  process.exit(2)
}

const root = mkdtempSync(join(tmpdir(), 'tc-far-pages-e2e-'))
type Inst = { name: string; home: string; data: string; tmp: string; work: string; remote: number; log: string; proc?: ChildProcess }
const mk = async (name: string): Promise<Inst> => {
  const home = join(root, `${name}-home`)
  const inst: Inst = { name, home, data: join(root, `${name}-data`), tmp: join(root, `${name}-tmp`), work: join(home, 'work'), remote: await freePort(), log: join(root, `${name}.log`) }
  for (const d of [inst.home, inst.data, inst.tmp, inst.work]) mkdirSync(d, { recursive: true })
  return inst
}
const box = await mk('box')
const laptop = await mk('laptop')
const pc = await mk('pc')
const all = [box, laptop, pc]

function launch(inst: Inst): void {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    HOME: inst.home,
    TMPDIR: inst.tmp,
    WINVM_DIR: `${inst.data}/no-vm`,
    TEMP_CODE_USER_DATA: inst.data,
    TEMP_CODE_HARDWARE_ID: `far-pages-${inst.name}`,
    TEMP_CODE_HEADLESS: '1',
    TEMP_CODE_REMOTE_PORT: String(inst.remote),
    TEMP_CODE_ALIAX_DATA_DIR: join(inst.data, 'aliax'),
    TEMP_CODE_CLAIM_SHIM: '0',
    TEMP_CODE_FAKE_PROVIDERS: 'http://127.0.0.1:9',
    TEMP_CODE_WORK_ROOT: inst.work,
    AGENT_CLI_CREDENTIAL_STORE: 'file',
    NODE_ENV: 'production',
    SHELL: '/bin/bash'
  }
  for (const key of Object.keys(env)) if (/^TEMP_CODE_(HUB|APNS|DEBUG)_/.test(key)) delete env[key]
  delete env.ELECTRON_RUN_AS_NODE
  rmSync(join(inst.data, 'server.json'), { force: true })
  const argv = ['xvfb-run', '-a', '-s', '-screen 0 1280x800x24 -nolisten tcp', 'dbus-run-session', '--', join(REPO, 'node_modules', '.bin', 'electron'), '.']
  const proc = spawn(argv[0]!, argv.slice(1), { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  proc.stdout?.on('data', (c: Buffer) => appendFileSync(inst.log, c))
  proc.stderr?.on('data', (c: Buffer) => appendFileSync(inst.log, c))
  inst.proc = proc
}
function stop(inst: Inst): void {
  try {
    if (inst.proc?.pid) process.kill(-inst.proc.pid, 'SIGKILL')
  } catch {
    // gone already
  }
  inst.proc = undefined
}
async function until(label: string, ms: number, test: () => Promise<boolean> | boolean): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await Promise.resolve().then(test).catch(() => false)) return true
    await sleep(250)
  }
  console.log(`      gave up waiting: ${label}`)
  return false
}
const rpc = <T = unknown>(inst: Inst, method: string, params: unknown = {}): Promise<T> =>
  proofRpc<T>((JSON.parse(readFileSync(join(inst.data, 'server.json'), 'utf8')) as { port: number }).port, method, params, 30_000)
const up = (inst: Inst): Promise<boolean> => until(`${inst.name} up`, 120_000, async () => !!(await rpc(inst, 'remote.status')))
const idOf = async (inst: Inst): Promise<string> => (await rpc<{ environmentId: string }>(inst, 'remote.status')).environmentId
const pcListed = (link: 'up' | 'down'): Promise<boolean> =>
  until(`box lists pc ${link}`, 90_000, async () => (await rpc<{ hosts: { environmentId: string; link: string }[] }>(box, 'hosts.facts')).hosts.some((h) => h.environmentId === pcId && h.link === link))

let pcId = ''
process.on('SIGINT', () => {
  all.forEach(stop)
  process.exit(130)
})
try {
  all.forEach(launch)
  if (!check('three instances up', (await Promise.all(all.map(up))).every(Boolean))) throw new Error(`logs under ${root}`)
  pcId = await idOf(pc)
  let laptopKey = ''
  for (const inst of [laptop, pc]) {
    const key = await rpc<{ token: string }>(box, 'remote.keys.create', { name: `${inst.name} (e2e)`, audience: 'client', caps: ['read', 'operate', 'approve', 'admin'] })
    if (inst === laptop) laptopKey = key.token
    await rpc(inst, 'remote.environments.add', { url: `http://127.0.0.1:${box.remote}`, key: key.token, name: 'box' })
  }
  if (!check('pc is linked to box', await pcListed('up'))) throw new Error('no link')
  check('laptop saved box alone', (await rpc<{ id: string }[]>(laptop, 'remote.environments.list')).length === 1)

  const page = (id: string, words: string): void => {
    mkdirSync(join(pc.data, 'html-renders', 'thread-1'), { recursive: true })
    writeFileSync(join(pc.data, 'html-renders', 'thread-1', `${id}.html`), `<p>${words}</p>`)
  }
  const reader = await rpc<{ token: string }>(laptop, 'remote.keys.create', { name: 'window (e2e)', audience: 'client', caps: ['read'] })
  const asset = (path: string, headers: Record<string, string> = {}): Promise<Response> =>
    fetch(`http://127.0.0.1:${laptop.remote}/asset/${path}${path.includes('?') ? '&' : '?'}host=${pcId}`, { headers: { Authorization: `Bearer ${reader.token}`, ...headers } })

  // 1. a page
  page('first', 'made on the pc')
  const first = await asset('page/thread-1/first.html')
  const firstBody = await first.text()
  check("pc's page loads on laptop", first.status === 200 && firstBody.includes('made on the pc'), `${first.status} ${firstBody}`)
  check('laptop keeps a copy', existsSync(join(laptop.data, 'html-renders-remote', pcId, 'thread-1', 'first.html')))

  // 2. a file, larger than one read
  const bytes = randomBytes(5 * 1024 * 1024 + 7)
  const film = join(pc.work, 'film.mp4')
  writeFileSync(film, bytes)
  const project = await rpc<{ id: string }>(pc, 'workspace.create', { kind: 'code', path: pc.work, name: 'e2e' }).catch(() => null)
  const media = await rpc<{ url: string } | null>(pc, 'fs.media', { path: film })
  if (check('pc serves the file', !!media, `workspace ${JSON.stringify(project)}`)) {
    const path = new URL(media!.url).pathname.slice(1)
    const whole = await asset(`file/${path}`)
    check('the whole file streams to laptop', whole.status === 200 && Buffer.from(await whole.arrayBuffer()).equals(bytes), String(whole.status))
    const part = await asset(`file/${path}`, { Range: 'bytes=3000000-3000999' })
    check('a range of it too', part.status === 206 && Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(3_000_000, 3_001_000)), String(part.status))
  }

  // 3. no such page
  check('a page pc never had is not found', (await asset('page/thread-1/none.html')).status === 404)

  // 4. a file link, on the lane a window opens to a computer it has no link to
  {
    const auth = { Authorization: `Bearer ${laptopKey}` }
    const { ticket } = (await (await fetch(`http://127.0.0.1:${box.remote}/api/ticket`, { method: 'POST', headers: auth })).json()) as { ticket: string }
    const ws = new WebSocket(`ws://127.0.0.1:${box.remote}/ws?ticket=${encodeURIComponent(ticket)}&host=${pcId}`)
    const waits = new Map<string, (m: { ok: boolean; result?: unknown; error?: string }) => void>()
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: string; ok: boolean }
      if (m.id) waits.get(m.id)?.(m)
    }
    await new Promise((r, no) => ((ws.onopen = r), (ws.onerror = no)))
    const ask = (method: string, params: unknown): Promise<{ ok: boolean; result?: any; error?: string }> =>
      new Promise((r) => {
        const id = randomBytes(6).toString('hex')
        waits.set(id, r)
        setTimeout(() => r({ ok: false, error: 'no answer in 20 s' }), 20_000)
        ws.send(JSON.stringify({ id, method, params }))
      })
    // outside every project, as a proof's picture is
    const dir = join(root, 'pc-loose')
    mkdirSync(join(dir, 'in'), { recursive: true })
    const quick = join(dir, 'quick.png')
    writeFileSync(quick, bytes.subarray(0, 4000))
    writeFileSync(join(dir, 'in', 'note.txt'), 'one')
    const seen = await ask('fs.inspectPaths', { paths: [quick] })
    check('a link finds the file on pc', seen.ok && seen.result?.[0]?.size === 4000, JSON.stringify(seen))
    const none = await ask('fs.inspectPaths', { paths: [join(dir, 'gone.png')] })
    check('a file that is not there is no error', none.ok && none.result.length === 0, JSON.stringify(none))
    const part = await ask('fs.readPart', { path: quick, offset: 0, length: 4000 })
    check('its bytes come whole', part.ok && Buffer.from(part.result.dataBase64, 'base64').equals(bytes.subarray(0, 4000)), part.error)
    const tree = await ask('fs.tree', { path: dir, files: 5000, bytes: 2 * 1024 ** 3 })
    check('a folder lists what it holds', tree.ok && JSON.stringify(tree.result).includes('note.txt'), JSON.stringify(tree).slice(0, 300))
    const note = join(dir, 'in', 'note.txt')
    const text = await ask('fs.readText', { path: note })
    check('text opens in the editor', text.ok && text.result === 'one', JSON.stringify(text))
    const saved = await ask('fs.writeText', { path: note, content: 'two' })
    check('an edit reaches the file itself', saved.ok && readFileSync(note, 'utf8') === 'two', saved.error)
    mkdirSync(join(pc.home, '.ssh'), { recursive: true })
    writeFileSync(join(pc.home, '.ssh', 'id_rsa'), 'secret')
    const key = await ask('fs.readText', { path: join(pc.home, '.ssh', 'id_rsa') })
    check('a key file is refused there', !key.ok && /^forbidden:/.test(key.error ?? ''), JSON.stringify(key))
    const cut = await ask('fs.deletePath', { path: note })
    check('a delete never crosses', !cut.ok && /does not relay/.test(cut.error ?? '') && existsSync(note), JSON.stringify(cut))
    ws.close()
  }

  // 5. pc goes
  page('second', 'also made on the pc')
  stop(pc)
  await pcListed('down')
  await sleep(1000)
  const gone = await asset('page/thread-1/second.html')
  const words = await gone.text()
  check('with pc off a new page says it is offline, and asks again by itself', gone.status === 503 && / is offline/.test(words) && words.includes('http-equiv="refresh"'), `${gone.status} ${words}`)
  check('the page seen before still opens', (await asset('page/thread-1/first.html')).status === 200)

  // 6. and comes back
  launch(pc)
  await up(pc)
  await pcListed('up')
  check('with pc back the page loads', await until('second page', 20_000, async () => (await (await asset('page/thread-1/second.html')).text()).includes('also made on the pc')))
} catch (err) {
  check('the run reached its end', false, err instanceof Error ? err.message : String(err))
} finally {
  all.forEach(stop)
  await sleep(1000)
  if (failures === 0) rmSync(root, { recursive: true, force: true })
  else console.log(`      left for inspection: ${root}`)
  console.log(failures ? `${failures} failed` : 'all passed')
  process.exit(failures ? 1 : 0)
}
