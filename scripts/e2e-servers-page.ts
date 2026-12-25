/**
 * The Servers page as he uses it, in a real browser over real SSH (docs/agents/servers.md "6. Servers page"):
 *
 *   bun scripts/e2e-servers-page.ts [--shots <dir>] [--only look]
 *
 * Throwaway sshds, the real service in a process of its own, Docket's end with the window's sockets in another, and the
 * app's own page in headless Chrome, driven by real presses and keys. It prints each step and exits 1 when one fails.
 */
import { fork, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { build as bundle } from 'esbuild'
import { build } from 'vite'
import type { ServersState } from '../src/shared/contract-servers'
import { directIconImports } from './lib/iconImports'
import { openPageBrowser } from './lib/pageShots'
import { SERVICE_EXTERNAL } from './lib/serversServiceBuild'
import { delayProxy, freePort, startTestSshd } from './lib/testSshd'

const { values } = parseArgs({ options: { shots: { type: 'string' }, only: { type: 'string' } } })
const root = resolve(import.meta.dirname, '..')
const dir = mkdtempSync(join(tmpdir(), 'servers-page-'))
const alias = { '@renderer': join(root, 'src/renderer/src'), '@aliax': join(root, 'src/renderer/src/aliax'), '@server/shared': join(root, 'src/shared'), '@shared': join(root, 'src/shared') }
const stops: (() => unknown)[] = []
const failed: string[] = []
const check = (what: string, ok: boolean, seen: unknown = ''): void => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(seen)}`}`)
  if (!ok) failed.push(what)
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function run(args: string[]): Promise<{ child: ChildProcess; port: number; ids: Record<string, string> }> {
  const child = fork(join(dir, 'host.cjs'), args, { execPath: 'node', execArgv: ['--no-warnings'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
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

try {
  await Promise.all([
    build({ configFile: false, logLevel: 'error', root: join(root, 'scripts/servers-terminal'), base: './', worker: { format: 'es' }, resolve: { alias }, plugins: [directIconImports(), react(), tailwindcss()], build: { outDir: join(dir, 'page'), emptyOutDir: true, minify: false, rollupOptions: { input: join(root, 'scripts/servers-terminal/place.html') } } }),
    bundle({ absWorkingDir: root, entryPoints: ['scripts/servers-terminal/host.ts'], outfile: join(dir, 'host.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', alias: { '@shared': join(root, 'src/shared') }, external: SERVICE_EXTERNAL })
  ])
  const near = await startTestSshd()
  const other = await startTestSshd()
  const far = await delayProxy(near.port, 20)
  stops.push(() => near.stop(), () => other.stop(), () => far.stop())
  const at = (s: typeof near, port = s.port) => ({ port, user: s.user, userKey: s.userKey })
  const names = [
    ...['web-1', 'web-2', 'web-3', 'web-4', 'db-primary', 'cache-1'].map((name, i) => ({ name, group: 'Production', ...at(near, i % 2 ? far.port : near.port) })),
    ...['staging', 'build-linux-1'].map((name) => ({ name, group: 'Testing', ...at(near) })),
    { name: 'closed', group: 'Testing', ...at(near, await freePort()) },
    // the right server with a key it has never seen
    { name: 'locked-out', group: 'Testing', ...at(near), userKey: other.userKey },
    { name: 'nas', ...at(other) }
  ]
  const socket = join(dir, 's.sock')
  const service = await run(['service', socket, JSON.stringify(names)])
  const host = await run(['host', socket, join(dir, 'page')])
  const origin = `http://127.0.0.1:${host.port}`
  const browser = await openPageBrowser()
  stops.push(() => browser.close())
  const page = <T>(code: string): Promise<T> => browser.eval<T>(code)
  const size = (width: number, height: number): Promise<unknown> => browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  const until = async (what: string, code: string, within = 15_000): Promise<boolean> => {
    for (const end = Date.now() + within; Date.now() < end; await wait(60)) if (await page<boolean>(`!!(${code})`)) return true
    check(what, false, 'it never came')
    return false
  }
  const shot = async (name: string): Promise<void> => {
    if (!values.shots) return
    await wait(350)
    mkdirSync(values.shots, { recursive: true })
    const { data } = await browser.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(values.shots, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const where = (find: string): Promise<{ x: number; y: number } | null> =>
    page(`(() => { const el = ${find}; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  /** A real press on what a line of the page's own script finds. */
  const click = async (find: string, button: 'left' | 'right' = 'left'): Promise<void> => {
    const p = await where(find)
    if (!p) return check(`press ${find}`, false, 'not there')
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p })
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p, button, clickCount: 1 })
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p, button, clickCount: 1 })
  }
  const server = (name: string): string => `document.querySelector('[data-server="${service.ids[name]}"] [data-row-open]')`
  const named = (name: string, tag = 'button'): string => `[...document.querySelectorAll('${tag}, [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]')].find((e) => (e.getAttribute('aria-label') ?? e.textContent).trim() === ${JSON.stringify(name)})`
  const type = (text: string): Promise<unknown> => browser.send('Input.insertText', { text })
  const key = async (name: string, code = name, windowsVirtualKeyCode = 0, modifiers = 0): Promise<void> => {
    const text = name === 'Enter' ? '\r' : undefined
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode, modifiers, ...(text ? { text } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode, modifiers })
  }
  const enter = (): Promise<void> => key('Enter', 'Enter', 13)
  const state = (): Promise<ServersState> => fetch(`${origin}/call`, { method: 'POST', body: JSON.stringify({ method: 'servers.state', params: {} }) }).then(async (r) => ((await r.json()) as { result: ServersState }).result)
  const running = async (): Promise<number> => (await state()).terminals.filter((t) => t.state === 'open').length
  /** what a terminal shows, its wrapped lines joined */
  const words = (id: string): Promise<string> => fetch(`${origin}/call`, { method: 'POST', body: JSON.stringify({ method: 'servers.terminal.text', params: { terminalId: id } }) }).then(async (r) => ((await r.json()) as { result: { text: string } }).result.text.replaceAll('\n', ''))

  await size(1440, 900)
  await browser.send('Page.navigate', { url: `${origin}/place.html?slow=1` })
  await until('its bones', `document.querySelector('[data-servers-place] aside')`)
  await shot('01-loading')
  await until('the list', server('web-1'))
  await page('proof.slow(0)')
  await shot('02-nothing-open')

  await click(server('web-1'))
  await until('a terminal', `document.querySelector('.xterm-screen')`)
  await wait(700)
  await type('uname -sr && uptime')
  await enter()
  await wait(500)
  await shot('03-terminal')
  check('one press opened one shell', (await running()) === 1, await running())

  await click(server('closed'))
  await until('offline', `document.body.textContent.includes('closed is offline')`)
  await shot('04-offline')
  await click(server('locked-out'))
  await until('refused', `document.querySelector('[data-servers-place]').textContent.includes('did not accept')`)
  await shot('05-refused')

  await click(server('web-1'))
  await page(`proof.run('split_right')`)
  await wait(900)
  await page(`proof.run('split_down')`)
  await wait(900)
  await shot('06-split')
  check('two splits opened two more shells', (await running()) === 3, await running())

  await page(`proof.page.grid(${JSON.stringify(['web-1', 'web-2', 'web-3', 'web-4', 'db-primary', 'cache-1'].map((n) => service.ids[n]))}, 'Production')`)
  await wait(1_500)
  await page('proof.page.cast(true)')
  await wait(200)
  await type('hostname')
  await enter()
  await wait(700)
  await shot('07-grid-typing')
  const last = (await state()).terminals.slice(-6)
  const heard = await Promise.all(last.map((t) => words(t.id)))
  check('all six took what he typed', heard.every((t) => t.includes('hostname')), heard.map((t) => t.slice(0, 80)))
  await click(named('Stop'))
  await type('echo alone')
  await wait(400)
  check('one alone takes it after Stop', (await Promise.all(last.map((t) => words(t.id)))).filter((t) => t.includes('echo alone')).length === 1)

  await click(server('web-2'), 'right')
  await wait(300)
  await shot('08-menu')
  await key('Escape', 'Escape', 27)
  await wait(200)
  await click(named('Add…'))
  await until('the dialog', `document.querySelector('[role=dialog] textarea')`)
  await type(`ssh -p ${other.port} ${other.user}@127.0.0.1`)
  await wait(400)
  await shot('09-add')
  await key('Escape', 'Escape', 27)
  await wait(400)
  await page(`proof.page.ask({ is: 'settings', serverId: ${JSON.stringify(service.ids['web-1'])} })`)
  await wait(700)
  await shot('10-settings')
  await click(named('Test'))
  await until('a test', `document.querySelector('[role=dialog]').textContent.includes('Connected')`)
  await shot('11-tested')
  await key('Escape', 'Escape', 27)
  await wait(500)
  check('Escape closes the settings and leaves the page', await page(`!document.querySelector('[role=dialog]') && !!document.querySelector('[data-servers-place]')`))
  await size(1000, 700)
  await shot('12-narrow')
  await page(`(document.documentElement.classList.remove('theme-light'), window.dispatchEvent(new Event('docket:schemechange')))`)
  await size(1512, 944)
  await shot('13-dark')
} catch (err) {
  check('the run', false, err instanceof Error ? err.stack : String(err))
} finally {
  for (const stop of stops.reverse()) await Promise.resolve(stop()).catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}
console.log(failed.length ? `\n${failed.length} failed` : '\nall passed')
process.exit(failed.length ? 1 : 0)
