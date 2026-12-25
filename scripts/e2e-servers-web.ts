/**
 * A server's web apps as he opens them, in a real browser on real SSH (docs/agents/servers.md "12. Web apps through a
 * server"):
 *
 *   bun scripts/e2e-servers-web.ts [--shots <dir>] [--page <dir>]
 *
 * Two throwaway sshds, a small web app with a websocket beside each, the Servers service in a process of its own, the
 * listener he has on 127.0.0.1, and the app's own screens in headless Chrome. One press opens a page; its websocket
 * answers; the other server's app cannot read its cookie; in Docket's own browser (Electron) the page reaches nothing but
 * its own server (not on a Mac, where a bare Electron asks for his Keychain); the link drops and the page comes back;
 * Close shuts the port.
 * With `--shots` it writes the pictures. `--page` keeps the built screens there for the next run, since their build is
 * most of the time and takes gigabytes. Exits 1 when a step fails.
 */
import { execFile, fork, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { build as bundle } from 'esbuild'
import { build } from 'vite'
import type { ServersState } from '../src/shared/contract-servers'
import { directIconImports } from './lib/iconImports'
import { openPageBrowser, type PageBrowser } from './lib/pageShots'
import { SERVICE_EXTERNAL } from './lib/serversServiceBuild'
import { delayProxy, startTestSshd } from './lib/testSshd'

const { values } = parseArgs({ options: { shots: { type: 'string' }, page: { type: 'string' } } })
const root = resolve(import.meta.dirname, '..')
const dir = mkdtempSync(join(tmpdir(), 'servers-web-'))
const built = values.page ? resolve(values.page) : join(dir, 'page')
const alias = { '@renderer': join(root, 'src/renderer/src'), '@aliax': join(root, 'src/renderer/src/aliax'), '@server/shared': join(root, 'src/shared'), '@shared': join(root, 'src/shared') }
const stops: (() => unknown)[] = []
const failed: string[] = []
const check = (what: string, ok: boolean, seen: unknown = ''): void => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(seen)}`}`)
  if (!ok) failed.push(what)
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function run(args: string[]): Promise<{ port: number; ids: Record<string, string>; asked(): Promise<{ cookie: string | null }[]> }> {
  const child: ChildProcess = fork(join(dir, 'host.cjs'), args, { execPath: 'node', execArgv: ['--no-warnings'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
  stops.push(async () => {
    if (child.exitCode !== null) return
    const gone = new Promise((r) => child.once('exit', r))
    if (child.connected) child.disconnect()
    await Promise.race([gone, wait(3_000)])
    child.kill('SIGKILL')
  })
  /** what a web app was asked, its cookies with it */
  const asked = (): Promise<{ cookie: string | null }[]> =>
    new Promise((done) => {
      child.on('message', (m: { asked?: { cookie: string | null }[] }) => m.asked && done(m.asked))
      child.send('asked')
    })
  return new Promise((done, fail) => {
    child.once('exit', (code) => fail(new Error(`${args[0]} ended with ${code}`)))
    child.on('message', (m: { ready?: boolean; port?: number; ids?: Record<string, string> }) => m.ready && done({ port: m.port ?? 0, ids: m.ids ?? {}, asked }))
  })
}
/** Whether something takes a connection there. */
const answers = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const s = connect(port, '127.0.0.1', () => (s.destroy(), done(true)))
    s.on('error', () => done(false))
  })

try {
  await Promise.all([
    existsSync(join(built, 'index.html')) || build({ configFile: false, logLevel: 'error', root: join(root, 'scripts/servers-screens'), base: './', worker: { format: 'es' }, resolve: { alias }, plugins: [directIconImports(), react(), tailwindcss()], build: { outDir: built, emptyOutDir: true, minify: false } }),
    bundle({ absWorkingDir: root, entryPoints: ['scripts/servers-terminal/host.ts'], outfile: join(dir, 'host.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', alias: { '@shared': join(root, 'src/shared') }, external: SERVICE_EXTERNAL }),
    bundle({ absWorkingDir: root, entryPoints: ['scripts/servers-screens/browser.ts'], outfile: join(dir, 'browser.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', alias: { '@shared': join(root, 'src/shared') }, external: ['electron'] })
  ])
  const [shop, garden] = [await startTestSshd(), await startTestSshd()]
  stops.push(() => shop.stop(), () => garden.stop())
  // the link that drops later
  const link = await delayProxy(shop.port, 0)
  stops.push(() => link.stop())
  const [orders, plants] = await Promise.all([run(['app', 'Orders']), run(['app', 'Plants'])])
  const socket = join(dir, 's.sock')
  const { ids } = await run(['service', socket, JSON.stringify([{ name: 'web-1', port: link.port, user: shop.user, userKey: shop.userKey }, { name: 'web-2', port: garden.port, user: garden.user, userKey: garden.userKey }])])
  const { port } = await run(['host', socket, built, JSON.stringify([orders.port, plants.port])])

  const browser = await openPageBrowser()
  // the page he opens, in a browser of his own
  const his = await openPageBrowser()
  stops.push(() => browser.close(), () => his.close())
  const size = (width: number, height = 720, at: PageBrowser = browser): Promise<unknown> => at.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await size(1000)
  await size(900, 560, his)
  await browser.send('Page.navigate', { url: `http://127.0.0.1:${port}/` })
  await wait(1_500)
  const page = <T = unknown>(code: string): Promise<T> => browser.eval<T>(`(async () => ${code})()`)
  const call = <T>(method: string, params: unknown): Promise<T> =>
    fetch(`http://127.0.0.1:${port}/call`, { method: 'POST', body: JSON.stringify({ method, params }) }).then(async (r) => {
      const said = (await r.json()) as { result: T; error?: string }
      if (said.error) throw new Error(said.error)
      return said.result
    })
  const state = (): Promise<ServersState> => call('servers.state', {})
  const text = (): Promise<string> => page('proof.text()')
  const until = async (what: string, ok: () => Promise<boolean>, within = 30_000): Promise<void> => {
    for (const end = Date.now() + within; !(await ok().catch(() => false)); await wait(50)) if (Date.now() > end) {
      const opened = await his.eval<string>('`${location.href} ${document.readyState}: ${document.body.innerText}`').catch(String)
      throw new Error(`${what} never came; the page says: ${(await text()).slice(0, 600)}\nthe opened page: ${opened.slice(0, 300)}\nthe list: ${JSON.stringify((await state()).web)}`)
    }
  }
  const says = (words: string): Promise<void> => until(words, async () => (await text()).includes(words))
  const press = async (name: string): Promise<void> => {
    await page(`proof.press(${JSON.stringify(name)})`)
    await wait(250)
  }
  const shot = async (name: string, at: PageBrowser = browser): Promise<void> => {
    if (!values.shots) return
    await wait(350)
    mkdirSync(values.shots, { recursive: true })
    const { data } = await at.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(values.shots, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const both = async (name: string): Promise<void> => {
    await shot(name)
    await size(400)
    await wait(350)
    const wide = await page<string[]>('proof.wide()')
    check(`${name}: nothing runs past a 400px window`, wide.length === 0, wide.slice(0, 5))
    await shot(`${name}.narrow`)
    await size(1000)
    await wait(200)
  }
  const visit = async (url: string): Promise<void> => {
    await his.send('Page.navigate', { url })
    await until(url, () => his.eval<boolean>(`document.readyState === 'complete' && location.href === ${JSON.stringify(url)}`))
  }
  const cookie = (): Promise<string> => his.eval('document.cookie')

  // ── one press ───────────────────────────────────────────────────────────
  await page(`proof.show(${JSON.stringify({ what: 'server', id: ids['web-1'] })})`)
  await says('None opened yet')
  await press('Open a port…')
  await until('the ports', async () => (await text()).includes(`Port ${orders.port}`))
  await both('ports')
  const name = await page<string>(`[...document.querySelectorAll('[data-slot=page-row]')].find((x) => x.textContent.includes('Port ${orders.port}')).querySelector('button').getAttribute('aria-label')`)
  const pressed = Date.now()
  await press(name)
  await until('the page', async () => (await page<string[]>('proof.opened()')).length === 1)
  const [first] = await page<string[]>('proof.opened()')
  console.log(`       ${name}: ${Date.now() - pressed} ms to ${first}`)
  check('its page has a name of its server’s own on this computer', new RegExp(`^http://web-1-\\w+\\.localhost:\\d+/$`).test(first), first)
  await visit(first)
  await until('the websocket', async () => (await his.eval<string>('document.body.innerText')).includes('Orders heard hello'))
  check('the page draws and its websocket answers', true)
  await shot('page', his)
  check('the dialog closed as the page opened', !(await text()).includes('Another port'))
  await call('servers.web.save', { id: (await state()).web[0].id, name: 'Orders' })
  await says('Orders')
  await both('settings')

  // ── another server's app ────────────────────────────────────────────────
  await page(`proof.show(${JSON.stringify({ what: 'server', id: ids['web-2'] })})`)
  await press('Open a port…')
  await until('the ports', async () => (await text()).includes(`Port ${plants.port}`))
  await page(`proof.fill('Port', '${plants.port}')`)
  await page(`proof.fill('Machine', '127.0.0.1')`)
  await wait(100)
  await press('Open')
  await until('the second page', async () => (await page<string[]>('proof.opened()')).length === 2)
  const second = (await page<string[]>('proof.opened()'))[1]
  await visit(second)
  check('each app reads its own cookie alone', (await cookie()) === 'who=Plants' && (await plants.asked()).every((a) => !a.cookie?.includes('Orders')), [await cookie(), await plants.asked()])
  await visit(first)
  check('and the first still has its own', (await cookie()) === 'who=Orders', await cookie())

  // ── in Docket's own browser ─────────────────────────────────────────────
  // not on a Mac: a bare Electron there asks for an item in his login Keychain
  if (process.platform === 'darwin') console.log("      Docket's browser: left out on a Mac, where a bare Electron asks for his Keychain")
  else {
    let reached = 0
    const docket = createServer((_req, res) => (reached++, res.end('Docket')))
    await new Promise<void>((done) => docket.listen(0, '127.0.0.1', done))
    stops.push(() => docket.close())
    const asks = (await plants.asked()).length
    const electron = join(root, 'node_modules/electron/dist/electron')
    const line = [electron, '--no-sandbox', join(dir, 'browser.cjs')]
    const [program, ...args] = process.platform === 'linux' ? ['xvfb-run', '-a', '-s', '-screen 0 1280x800x24', ...line] : line
    const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env
    const out = await new Promise<string>((done) => execFile(program, args, { timeout: 90_000, env: { ...env, SERVERS_WEB: JSON.stringify({ first, second, docket: (docket.address() as AddressInfo).port, shot: values.shots ? join(resolve(values.shots), 'docket-browser.png') : null, data: join(dir, 'electron') }) } }, (_err, stdout, stderr) => done(`${stdout}\n${stderr}`)))
    const said = JSON.parse(/^SAID (.*)$/m.exec(out)?.[1] ?? JSON.stringify({ error: out.slice(-2_000) })) as Record<string, unknown>
    const is = (what: string, key: string, want: unknown): void => check(`Docket's browser: ${what}`, JSON.stringify(said[key]) === JSON.stringify(want), said.error ?? said[key])
    check("Docket's browser: the page draws and its websocket answers", String(said.text).includes('Orders heard hello'), said)
    is('each app has its own cookie alone', 'cookies', ['who=Orders', 'who=Plants'])
    is('the page has no bridge of Docket and no Node', 'bridge', [])
    is('it reaches its own server', 'own', ['answered', 'answered'])
    is('not another server by its name', 'other', ['refused', 'refused'])
    is('nor by number', 'otherByNumber', ['refused', 'refused'])
    is('nor another port of this computer', 'docket', ['refused', 'refused'])
    is('it cannot take its page there', 'stays', first)
    is('under localhost it does not load', 'shared', 'refused')
    // its own load, its websocket and its icon are all the second app was asked
    const more = (await plants.asked()).slice(asks) as { path?: string }[]
    check("Docket's browser: nothing the first page tried came to the others", reached === 0 && more.every((a) => !/taken|framed|moved/.test(a.path ?? '')), [reached, more])
  }

  // ── a dropped link ──────────────────────────────────────────────────────
  link.cut()
  await wait(500)
  link.heal()
  await until('the page after a drop', async () => {
    await his.send('Page.navigate', { url: first })
    await wait(400)
    return (await his.eval<string>('document.body.innerText')).includes('Orders heard hello')
  })
  check('after a dropped link the same address answers', true)

  // ── closed ──────────────────────────────────────────────────────────────
  const at = Number(new URL(first).port)
  check('it listens while it is open', await answers(at))
  await page(`proof.show(${JSON.stringify({ what: 'server', id: ids['web-1'] })})`)
  await press(`More for Orders, Port ${orders.port}`)
  await wait(400)
  await shot('menu')
  await press('Close')
  await until('the port to shut', async () => !(await answers(at)))
  check('closed, nothing listens and it stays in his list', (await state()).web.some((w) => w.name === 'Orders' && !w.open))
  await press(`Open Orders, Port ${orders.port}`)
  await until('it to open again', async () => (await page<string[]>('proof.opened()')).length === 3)
  check('one press opens it again at the same address', (await page<string[]>('proof.opened()'))[2] === first)
} catch (err) {
  failed.push(String(err))
  console.error(err)
} finally {
  for (const stop of stops.reverse()) await Promise.resolve(stop()).catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}
console.log(failed.length ? `\n${failed.length} failed` : '\nall steps passed')
process.exit(failed.length ? 1 : 0)
