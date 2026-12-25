/**
 * A server's terminal as he uses it, in a real browser over real SSH (docs/agents/servers.md "4. Terminal stream"):
 *
 *   bun scripts/e2e-servers-terminal.ts [--shots <dir>] [--keys 60] [--only keys|screen|agent|thirty]
 *
 * A test sshd, the terminals part in a process of its own, Docket's end with the window's sockets in another, and the
 * app's own ServerTerminal in headless Chrome. It types with real key events and times each from the press to its echo's
 * arrival in the window and to the row that holds it, on loopback and with the server 40 ms away, alone and beside ten
 * terminals that print without end; it measures thirty open terminals; and it cuts the link, covers the window and takes
 * the keyboard from an agent. It prints a table and exits 1 when a step fails.
 */
import { fork, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { Client, type ClientChannel } from 'ssh2'
import { build as bundle } from 'esbuild'
import { build } from 'vite'
import type { ServerTerminal, StreamOpenAnswer } from '../src/shared/contract-servers'
import { decodeFrame, encodeFrame, SERVER_STREAM_PATH, SERVER_STREAM_PROTOCOL } from '../src/shared/servers/wire'
import { directIconImports } from './lib/iconImports'
import { openPageBrowser } from './lib/pageShots'

import { SERVICE_EXTERNAL } from './lib/serversServiceBuild'
import { delayProxy, startTestSshd } from './lib/testSshd'

const { values } = parseArgs({ options: { shots: { type: 'string' }, keys: { type: 'string', default: '60' }, only: { type: 'string' } } })
const KEYS = Number(values.keys)
const part = (name: string): boolean => !values.only || values.only === name
const root = resolve(import.meta.dirname, '..')
const dir = mkdtempSync(join(tmpdir(), 'servers-terminal-'))
const alias = { '@renderer': join(root, 'src/renderer/src'), '@aliax': join(root, 'src/renderer/src/aliax'), '@server/shared': join(root, 'src/shared'), '@shared': join(root, 'src/shared') }
const stops: (() => unknown)[] = []
const failed: string[] = []
const check = (what: string, ok: boolean, seen: unknown = ''): void => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(seen)}`}`)
  if (!ok) failed.push(what)
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const at = (all: number[], p: number): number => [...all].sort((a, b) => a - b)[Math.min(all.length - 1, Math.floor(all.length * p))] ?? NaN
const ms = (n: number): string => n.toFixed(1)

function run(args: string[]): Promise<{ child: ChildProcess; port: number; ids: Record<string, string> }> {
  const child = fork(join(dir, 'host.cjs'), args, { execPath: 'node', execArgv: ['--expose-gc', '--no-warnings'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
  stops.push(async () => {
    if (child.exitCode !== null) return
    const gone = new Promise((r) => child.once('exit', r))
    if (child.connected) child.disconnect()
    await Promise.race([gone, wait(3_000)])
    child.kill('SIGKILL')
  })
  return new Promise((done, fail) => {
    child.once('exit', (code) => fail(new Error(`${args[0]} ended with ${code}`)))
    child.on('message', (m: { ready?: boolean; port?: number; ids?: Record<string, string> }) => m.ready && done({ child, port: m.port ?? 0, ids: m.ids ?? {} }))
  })
}
type Memory = { held: number; given: number }
const memory = (child: ChildProcess): Promise<Memory> =>
  new Promise((done) => {
    child.on('message', function got(m: { memory?: Memory }) {
      if (!m.memory) return
      child.off('message', got)
      done({ held: m.memory.held / 1024 / 1024, given: m.memory.given / 1024 / 1024 })
    })
    child.send('memory')
  })

try {
  await Promise.all([
    build({ configFile: false, logLevel: 'error', root: join(root, 'scripts/servers-terminal'), base: './', worker: { format: 'es' }, resolve: { alias }, plugins: [directIconImports(), react(), tailwindcss()], build: { outDir: join(dir, 'page'), emptyOutDir: true, minify: false } }),
    bundle({ absWorkingDir: root, entryPoints: ['scripts/servers-terminal/host.ts'], outfile: join(dir, 'host.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', alias: { '@shared': join(root, 'src/shared') }, external: SERVICE_EXTERNAL })
  ])

  const near = await startTestSshd()
  const loud = await startTestSshd()
  const proxy = await delayProxy(near.port, 20)
  stops.push(() => near.stop(), () => loud.stop(), () => proxy.stop())
  const login = (s: typeof near) => ({ user: s.user, userKey: s.userKey })
  const socket = join(dir, 's.sock')
  const service = await run(['service', socket, JSON.stringify([{ name: 'near', port: near.port, ...login(near) }, { name: 'far', port: proxy.port, ...login(near) }, { name: 'loud', port: loud.port, ...login(loud) }])])
  const host = await run(['host', socket, join(dir, 'page')])

  const started = { service: await memory(service.child), host: await memory(host.child) }

  const browser = await openPageBrowser()
  stops.push(() => browser.close())
  const page = <T>(code: string): Promise<T> => browser.eval<T>(code)
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 640, deviceScaleFactor: 2, mobile: false })
  await browser.send('Page.navigate', { url: `http://127.0.0.1:${host.port}/` })
  await wait(1_500)
  const call = <T>(method: string, params: unknown, by?: unknown): Promise<T> =>
    fetch(`http://127.0.0.1:${host.port}/call`, { method: 'POST', body: JSON.stringify({ method, params, by }) }).then(async (r) => {
      const said = (await r.json()) as { result: T; error?: string }
      if (said.error) throw new Error(said.error)
      return said.result
    })
  const open = (serverId: string, by?: unknown, cols = 120, rows = 30): Promise<ServerTerminal> => call('servers.terminal.open', { serverId: service.ids[serverId], cols, rows }, by)
  const until = async (what: string, ok: () => Promise<boolean>, within = 15_000): Promise<void> => {
    for (const end = Date.now() + within; !(await ok()); await wait(50)) if (Date.now() > end) throw new Error(`${what} never came`)
  }
  const show = (panes: { id: string; shown?: boolean; drive?: boolean; agent?: boolean; width?: number; height?: number }[]): Promise<void> => page(`proof.show(${JSON.stringify(panes.map((p) => ({ shown: true, drive: true, ...p })))})`)
  const text = (id: string): Promise<string> => page(`proof.text(${JSON.stringify(id)})`)
  const press = async (key: string): Promise<void> => {
    // with no code of its own a key goes another way through xterm than a real one does
    const at = key === '\r' ? { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 } : { key, code: key === ' ' ? 'Space' : /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : `Digit${key}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) }
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', text: key, ...at })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', ...at })
  }
  const line = async (words: string): Promise<void> => {
    await browser.send('Input.insertText', { text: words })
    await press('\r')
  }
  const shot = async (name: string): Promise<void> => {
    if (!values.shots) return
    mkdirSync(values.shots, { recursive: true })
    const { data } = await browser.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(values.shots, `${name}.png`), Buffer.from(data, 'base64'))
  }

  // ── a key's way ─────────────────────────────────────────────────────────
  const table: string[] = []
  /** `cat` echoes nothing of its own: what comes back is the far side's terminal, a round trip and no program. */
  const keys = async (what: string, id: string, network: number): Promise<number> => {
    if (id !== 'bare') await line("PS1=; stty -icanon; printf '\\xc2\\xa7'; cat >/dev/null")
    await wait(400)
    await page(`proof.time(${JSON.stringify(id)})`)
    const letters = 'abcdefghijklmnopqrstuvwxyz0123456789'
    for (let i = 0; i < KEYS; i++) {
      await press(letters[i % letters.length])
      await wait(35 + (i % 7) * 6)
    }
    await wait(500)
    const got = await page<{ at: number; left: number | null; heard: number | null; drawn: number | null }[]>('proof.keys')
    const drawn = got.flatMap((k) => (k.drawn === null ? [] : [k.drawn - k.at]))
    const out = got.flatMap((k) => (k.left === null ? [] : [k.left - k.at]))
    check(`${what}: every key was drawn`, got.length === KEYS && drawn.length === KEYS, [got.length, drawn.length])
    table.push(`${what.padEnd(44)} ${(id === 'bare' ? '' : `out of the window ${ms(at(out, 0.5))} / ${ms(at(out, 0.95))}`).padEnd(30)} drawn ${ms(at(drawn, 0.5) - network)} / ${ms(at(drawn, 0.95) - network)}`)
    return at(drawn, 0.5) - network
  }
  /** The same keys with no browser: a socket of this script's own on a second window's stream, then the bare SSH channel. */
  const path = async (what: string, serverId: string, port: number, network: number): Promise<number> => {
    const t = await open(serverId)
    const a = await call<StreamOpenAnswer>('servers.terminal.attach', { terminalId: t.id, drive: true })
    const ws = new WebSocket(`ws://127.0.0.1:${host.port}${SERVER_STREAM_PATH}${a.stream}?ticket=${a.ticket}`, [SERVER_STREAM_PROTOCOL])
    ws.binaryType = 'arraybuffer'
    let heard: (() => void) | null = null
    let quiet = 0
    ws.onmessage = (e) => {
      const f = decodeFrame(new Uint8Array(e.data as ArrayBuffer))
      if (f?.type !== 'output') return
      quiet = performance.now()
      heard?.()
      ws.send(encodeFrame({ type: 'ack', upTo: f.seq + f.bytes.length }))
    }
    await new Promise((r) => (ws.onopen = r))
    const send = (words: string): void => ws.send(encodeFrame({ type: 'input', bytes: new TextEncoder().encode(words) }))
    send("PS1=; stty -icanon; cat >/dev/null\r")
    await until('its quiet', async () => quiet > 0 && performance.now() - quiet > 400)
    const through = await each((done) => ((heard = done), send('a')))
    ws.close()
    await call('servers.terminal.close', { terminalId: t.id })
    const bare = await bareEcho(port)
    table.push(`${what.padEnd(44)} through Docket ${ms(at(through, 0.5) - network)} / ${ms(at(through, 0.95) - network)}   SSH alone ${ms(at(bare, 0.5) - network)} / ${ms(at(bare, 0.95) - network)}`)
    return at(through, 0.5) - at(bare, 0.5)
  }
  const each = async (one: (done: () => void) => void): Promise<number[]> => {
    const all: number[] = []
    for (let i = 0; i < KEYS * 2; i++) {
      const t0 = performance.now()
      await new Promise<void>((done) => one(done))
      all.push(performance.now() - t0)
      await wait(10 + (i % 5) * 4)
    }
    return all
  }
  const bareEcho = async (port: number): Promise<number[]> => {
    const sock = connect(port, '127.0.0.1')
    sock.setNoDelay(true)
    const client = new Client()
    await new Promise((r, no) => client.once('ready', r).once('error', no).connect({ sock, username: near.user, privateKey: near.userKey }))
    const ch = await new Promise<ClientChannel>((r, no) => client.exec('stty -icanon; echo ready; cat >/dev/null', { pty: true }, (err, c) => (err ? no(err) : r(c))))
    let heard: (() => void) | null = null
    let ready = false
    ch.on('data', () => ((ready = true), heard?.()))
    await until('the bare channel', async () => ready)
    await wait(200)
    const all = await each((done) => ((heard = done), ch.write('a')))
    client.destroy()
    return all
  }
  const typed = async (what: string, serverId: string, network: number, others: { id: string; shown?: boolean; drive?: boolean }[] = []): Promise<number> => {
    const t = await open(serverId)
    await show([{ id: t.id }, ...others])
    await until('the prompt', async () => (await text(t.id)).length > 0)
    await wait(300)
    const median = await keys(what, t.id, network)
    await call('servers.terminal.close', { terminalId: t.id })
    return median
  }
  const flood = async (serverId: string, n: number): Promise<string[]> => {
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      const t = await open(serverId)
      ids.push(t.id)
      await call('servers.terminal.type', { terminalId: t.id, text: `yes "$(seq 1 30 | tr '\\n' ' ')"\r` })
    }
    return ids
  }

  if (part('keys')) {
  const adds = await path('alone, loopback', 'near', near.port, 0)
  const addsFar = await path('alone, the server 40 ms away', 'far', proxy.port, 40)
  check('Docket adds under 10 ms to a key at the median', adds < 10 && addsFar < 10, [adds, addsFar])
  await show([])
  await page('proof.bare(true)')
  const bare = await keys('  a bare xterm that echoes itself', 'bare', 0)
  await page('proof.bare(false)')
  const near1 = await typed('  in the window, loopback', 'near', 0)
  const far1 = await typed('  in the window, 40 ms away', 'far', 40)
  // Chrome holds back what a socket brings until the frame after a key: one frame, whatever Docket does
  check('and with a frame of the browser’s own to what a bare xterm takes to draw it', near1 - bare < 26.7 && far1 - bare < 26.7, [near1 - bare, far1 - bare])
  const loudOnes = await flood('loud', 10)
  await wait(500)
  await path('ten others flood', 'near', near.port, 0)
  await typed('  in the window, the ten hidden', 'near', 0, loudOnes.map((id) => ({ id, shown: false })))
  await typed('  in the window, all eleven on screen', 'near', 0, loudOnes.map((id) => ({ id, drive: false })))
  await shot('floods')
  for (const id of loudOnes) await call('servers.terminal.close', { terminalId: id })
  // ten that print and end while he types: nothing of theirs is held back for good, lost or out of its order
  const counts = await Promise.all(Array.from({ length: 10 }, () => open('loud')))
  for (const c of counts) await call('servers.terminal.type', { terminalId: c.id, text: 'clear; for i in $(seq 0 299); do seq -f "n%06g" $((i*100+1)) $((i*100+100)); sleep 0.01; done\r' })
  await typed('  in the window, ten counting beside it', 'near', 0, counts.map(({ id }) => ({ id, drive: false })))
  await show(counts.map(({ id }) => ({ id, drive: false })))
  const typedLast = Date.now()
  const seen = async (id: string): Promise<number[]> => (await page<string[]>(`proof.lines('${id}')`)).flatMap((l) => (/^n\d{6}$/.test(l) ? Number(l.slice(1)) : []))
  for (const { id } of counts) await until('its last line', async () => (await seen(id)).at(-1) === 30_000, 30_000)
  const took = Date.now() - typedLast
  const all = await Promise.all(counts.map(({ id }) => seen(id)))
  check(`ten that counted while he typed hold every line in its order, ${Math.min(...all.map((n) => n.length))} of them and more (${took} ms after his last key)`, all.every((ns) => ns.length > 1000 && ns.every((n, i) => !i || n === ns[i - 1] + 1)), all.map((ns) => [ns.length, ns.findIndex((n, i) => i > 0 && n !== ns[i - 1] + 1)]))
  for (const { id } of counts) await call('servers.terminal.close', { terminalId: id })
  const same = await flood('near', 10)
  await path('ten flood on the same connection', 'near', near.port, 0)
  await typed('  in the window, the ten hidden', 'near', 0, same.map((id) => ({ id, shown: false })))
  for (const id of same) await call('servers.terminal.close', { terminalId: id })

  }

  // ── a screen that comes back ────────────────────────────────────────────
  if (part('screen')) {
  const t = await open('near')
  await show([{ id: t.id }])
  await until('the prompt', async () => (await text(t.id)).length > 0)
  await wait(300)
  await line("PS1='$ '; clear")
  await line('for i in $(seq 1 12); do printf "\\033[3$((i%8))mrow $i\\033[0m caf\\303\\251 \\342\\200\\224 ok\\n"; done; echo https://example.com/a?b=1')
  await until('the rows', async () => (await text(t.id)).includes('row 12'))
  await wait(300)
  await shot('shell')
  const before = await text(t.id)
  await page('proof.sockets.at(-1).close()')
  await wait(1_000)
  check('after a drop the very same screen is there', (await text(t.id)) === before, [before, await text(t.id)])
  const opening = await page<number>(`(async () => { const t0 = performance.now(); proof.show([]); await new Promise((r) => setTimeout(r, 1600)); const t1 = performance.now(); proof.show([{ id: ${JSON.stringify(t.id)}, shown: true, drive: true }]); while (!proof.text(${JSON.stringify(t.id)}).includes('row 12')) await new Promise((r) => requestAnimationFrame(r)); return performance.now() - t1 })()`)
  table.push(`${'an open terminal, press to its screen'.padEnd(44)} ${ms(opening)}`)
  check('and the same one in a window that comes later', (await text(t.id)) === before, await text(t.id))
  check('its size is the window’s', (await call<{ cols: number }>('servers.terminal.text', { terminalId: t.id })).cols !== 120)

  await page('proof.offline(true)')
  await wait(1_600)
  await shot('reconnecting')
  await page('proof.offline(false)')
  await until('the line to go', async () => !(await page<boolean>(`!!document.querySelector('[role=status]')`)))
  check('and after the computer’s own link was gone', (await text(t.id)) === before, await text(t.id))
  await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'F', code: 'KeyF', modifiers: 10, windowsVirtualKeyCode: 70 })
  await wait(200)
  await browser.send('Input.insertText', { text: 'row 1' })
  await wait(300)
  await shot('find')
  await page(`document.querySelector('[aria-label="Close Find"]').click()`)
  await press(' ')
  await line('exit 3')
  await wait(500)
  await shot('ended')

  }

  // ── an agent's terminal ─────────────────────────────────────────────────
  if (part('agent')) {
  const agent = { who: 'agent', sessionId: 'thread_1' }
  const a = await open('near', agent, 140, 40)
  await call('servers.terminal.type', { terminalId: a.id, text: 'PS1="web-1$ "; clear; echo reading the log; seq 1 34\r' }, agent)
  await show([{ id: a.id, drive: false, agent: true, width: 520, height: 360 }])
  await until('the agent’s screen', async () => (await text(a.id)).includes('\n34'))
  await wait(300)
  await shot('watching')
  await page(`document.querySelector('[data-pane] textarea').focus()`)
  await line('whoami-by-a-watcher')
  await wait(200)
  check('a watcher’s keys do nothing', !(await text(a.id)).includes('watcher'), await text(a.id))
  const size = (): Promise<{ cols: number; rows: number }> => call('servers.terminal.text', { terminalId: a.id })
  check('and his smaller window leaves the size alone', (await size()).cols === 140 && (await size()).rows === 40, await size())
  await page(`document.querySelector('[data-terminal-verb]').click()`)
  await until('his size', async () => (await size()).cols < 80)
  await line('echo mine-$((1+1))')
  await until('his words', async () => (await text(a.id)).includes('mine-2'))
  check('Take over: he types where he pressed, at his size', true)
  await shot('driving')
  const refused = await call('servers.terminal.type', { terminalId: a.id, text: 'x' }, agent).then(() => '', (e: Error) => e.message)
  check('and the agent is refused at once', refused.startsWith('servers/someone-drives'), refused)
  // a paste that tries to end itself and run the rest
  await page(`(() => { const d = new DataTransfer(); d.setData('text/plain', 'echo one\\necho \\u001b[201~two\\n'); document.querySelector('[data-pane] textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) })()`)
  await wait(400)
  check('a paste of lines waits for his Enter', !/\none\s*\n/.test(await text(a.id)), await text(a.id))
  await press('\r')
  await until('the pasted lines', async () => /\none\s*\n/.test(await text(a.id)))
  // what a server prints reaches nothing of his
  const title = await page<string>('document.title')
  await line(`printf '\\033]0;owned\\007\\033]52;c;b3duZWQ=\\007\\033]8;;javascript:alert(1)\\033\\\\click\\033]8;;\\033\\\\\\033[c\\033[6n done\\n'`)
  await until('the codes', async () => / done/.test(await text(a.id)))
  await wait(200)
  check('codes it prints set no title and answer nothing twice', (await page<string>('document.title')) === title && !/\d+;\d+R|\?1;2c.*\?1;2c/.test((await text(a.id)).split(' done').at(-1)!), await text(a.id))
  await page(`document.querySelector('[data-terminal-verb]').click()`)
  await wait(300)
  await call('servers.terminal.type', { terminalId: a.id, text: 'echo back\r' }, agent)
  check('Hand back: the agent types again', true)

  }

  // ── thirty open ─────────────────────────────────────────────────────────
  if (part('thirty')) {
  await show([])
  await wait(1_700)
  const heap = async (): Promise<number> => {
    await browser.send('HeapProfiler.collectGarbage')
    await browser.send('HeapProfiler.collectGarbage')
    const m = await browser.send<{ usedSize: number; backingStorageSize?: number; embedderHeapUsedSize?: number }>('Runtime.getHeapUsage')
    return (m.usedSize + (m.backingStorageSize ?? 0) + (m.embedderHeapUsedSize ?? 0)) / 1024 / 1024
  }
  const base = { page: await heap(), service: await memory(service.child), host: await memory(host.child) }
  const many: string[] = []
  for (let i = 0; i < 30; i++) {
    const m = await open(i % 2 ? 'loud' : 'near')
    many.push(m.id)
    await call('servers.terminal.type', { terminalId: m.id, text: 'seq -f "%05g the quick brown fox jumps over the lazy dog and runs on for a while" 1 6000\r' })
  }
  await wait(4_000)
  const held = { service: await memory(service.child), host: await memory(host.child) }
  await show(many.map((id, i) => ({ id, shown: i === 0 })))
  await wait(4_000)
  const hidden = await heap()
  for (let i = 0; i < 30; i++) {
    await show(many.map((id, j) => ({ id, shown: i === j })))
    await until('its screen', async () => (await text(many[i])).includes('06000'))
  }
  const looked = await heap()
  await wait(62_000)
  const parked = await heap()
  check('one looked at a minute ago has let its xterm go', (await page<number>(`document.querySelectorAll('.xterm').length`)) <= 2, await page(`document.querySelectorAll('.xterm').length`))
  const mb = (n: number): string => `${n.toFixed(0)} MB`
  table.push(
    `${'thirty open, 5,000 lines each: the service'.padEnd(44)} holds ${mb(started.service.held)} at the start, ${mb(base.service.held)} after the floods, ${mb(held.service.held)} (${((held.service.held - base.service.held) / 30).toFixed(1)} MB each); the system gave it ${mb(started.service.given)}, ${mb(base.service.given)}, ${mb(held.service.given)}`,
    `${'  Docket’s host'.padEnd(44)} holds ${mb(started.host.held)}, ${mb(held.host.held)}; given ${mb(started.host.given)}, ${mb(held.host.given)}`,
    `${'  the window, one shown'.padEnd(44)} ${mb(base.page)} with none, ${mb(hidden)}; ${mb(looked)} just after all were looked at; ${mb(parked)} a minute later`
  )
  const busy = await page<number>(`(async () => { const t0 = performance.now(); let n = 0; const o = new PerformanceObserver((l) => (n += l.getEntries().length)); o.observe({ entryTypes: ['longtask'] }); await new Promise((r) => setTimeout(r, 3000)); return n })()`)
  check('hidden terminals leave the window idle', busy === 0, busy)
  }
  console.log(`\nms, median / 95th, less the network's own\n${table.join('\n')}`)
} catch (err) {
  console.error(err)
  failed.push(String(err))
} finally {
  for (const stop of stops.reverse()) await stop()
  rmSync(dir, { recursive: true, force: true })
}
console.log(failed.length ? `\n${failed.length} failed` : '\nall passed')
process.exit(failed.length ? 1 : 0)
