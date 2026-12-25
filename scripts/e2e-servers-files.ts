/**
 * The files screen as he uses it, in a real browser over real SSH (docs/agents/servers.md "8. Files screen"):
 *
 *   bun scripts/e2e-servers-files.ts [--shots <dir>] [--only walk,copy,edit,log,long,many]
 *
 * Two test sshds stand for two servers and a folder of this machine for his computer. The app's own screen runs in
 * headless Chrome and is worked with real keys, presses and drags; every copy is checked by the hashes of what landed.
 * It prints each step and exits 1 when one fails.
 */
import { fork, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { build as bundle } from 'esbuild'
import { build } from 'vite'
import type { ServersState, ServerTransfer } from '../src/shared/contract-servers'
import { directIconImports } from './lib/iconImports'
import { openPageBrowser } from './lib/pageShots'
import { SERVICE_EXTERNAL } from './lib/serversServiceBuild'
import { delayProxy, startTestSshd } from './lib/testSshd'

const { values } = parseArgs({ options: { shots: { type: 'string' }, only: { type: 'string' } } })
const part = (name: string): boolean => !values.only || values.only.split(',').includes(name)
const root = resolve(import.meta.dirname, '..')
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'servers-files-')))
const alias = { '@renderer': join(root, 'src/renderer/src'), '@aliax': join(root, 'src/renderer/src/aliax'), '@server/shared': join(root, 'src/shared'), '@shared': join(root, 'src/shared') }
/** as the app is built (electron.vite.config.ts); the screen's own files alone, or the build takes 8 GB */
const COMPILER = ['babel-plugin-react-compiler', { target: '19', compilationMode: 'infer', panicThreshold: 'none' }]
const stops: (() => unknown)[] = []
const failed: string[] = []
const check = (what: string, ok: boolean, seen: unknown = ''): void => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(seen)}`}`)
  if (!ok) failed.push(what)
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const sha = (f: string): string => createHash('sha256').update(readFileSync(f)).digest('hex')
/** Everything under a folder: each file's hash and rights, each link's kind. */
const print = (at: string): string =>
  lstatSync(at).isDirectory()
    ? readdirSync(at, { recursive: true, encoding: 'utf8' })
        .sort()
        .map((f) => {
          const s = lstatSync(join(at, f))
          return `${f} ${s.isDirectory() ? 'folder' : s.isSymbolicLink() ? 'link' : `${(s.mode & 0o777).toString(8)} ${sha(join(at, f))}`}`
        })
        .join('\n')
    : sha(at)

// ── two servers and his computer ────────────────────────────────────────────
const [web, stage, mac] = ['web-1', 'staging', 'mac'].map((n) => join(dir, n))
const NOW = Date.now()
const put = (file: string, data: string | Uint8Array, ageHours = 1, mode = 0o644): void => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, data)
  chmodSync(file, mode)
  utimesSync(file, new Date(NOW - ageHours * 3_600_000), new Date(NOW - ageHours * 3_600_000))
}
const CONF = 'server {\n  listen 443 ssl http2;\n  server_name www.example.com;\n\n  location / {\n    proxy_pass http://127.0.0.1:3000;\n    proxy_set_header Host $host;\n  }\n}\n'
const logLine = (i: number): string => `203.0.113.${i % 250} - - "GET /api/items/${(i * 37) % 9000} HTTP/2.0" ${i % 41 ? 200 : 502} ${(i * 7919) % 40_000} "-" "Mozilla/5.0"\n`
function fill(): void {
  put(join(web, 'www/nginx.conf'), CONF, 30)
  put(join(web, 'www/docker-compose.yml'), 'services:\n  web:\n    image: node:22\n', 400)
  put(join(web, 'www/package.json'), '{\n  "name": "shop"\n}\n', 52)
  put(join(web, 'www/deploy.sh'), '#!/bin/sh\nset -e\n', 700, 0o755)
  put(join(web, 'www/.env'), 'PORT=3000\n', 700, 0o600)
  put(join(web, 'www/access.log'), Array.from({ length: 30_000 }, (_, i) => logLine(i)).join(''), 0)
  put(join(web, 'www/backup.tar.gz'), randomBytes(3_400_000), 26)
  for (let i = 0; i < 40; i++) put(join(web, `www/public/img/photo-${i}.jpg`), randomBytes(20_000 + i * 700), 90 + i)
  put(join(web, 'www/public/index.html'), '<!doctype html>\n<title>Shop</title>\n', 90)
  put(join(web, 'www/releases/2026-12-18/server.js'), 'console.log("up")\n', 170, 0o755)
  symlinkSync('releases/2026-12-18', join(web, 'www/current'))
  for (const n of ['www/public', 'www/releases']) utimesSync(join(web, n), new Date(NOW - 90 * 3_600_000), new Date(NOW - 90 * 3_600_000))
  mkdirSync(join(stage, 'www/uploads'), { recursive: true })
  put(join(stage, 'www/nginx.conf'), 'server {}\n', 200)
  put(join(stage, 'www/server.js'), 'console.log("staging")\n', 200)
  put(join(mac, 'Projects/shop/README.md'), '# Shop\n', 5)
  put(join(mac, 'Projects/shop/logo.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), 8)
  put(join(mac, 'Projects/shop/notes.txt'), 'Things to do\n', 2)
  mkdirSync(join(mac, 'Projects/shop/from the server'), { recursive: true })
  put(join(mac, 'Desktop/dropped.bin'), randomBytes(2_500_000), 1)
}

try {
  fill()
  await Promise.all([
    build({ configFile: false, logLevel: 'error', root: join(root, 'scripts/servers-files'), base: './', worker: { format: 'es' }, resolve: { alias }, plugins: [directIconImports(), react({ babel: (id) => (id.includes('/surfaces/servers/') ? { plugins: [COMPILER] } : {}) }), tailwindcss()], build: { outDir: join(dir, 'page'), emptyOutDir: true, minify: false } }),
    bundle({ absWorkingDir: root, entryPoints: ['scripts/servers-files/host.ts'], outfile: join(dir, 'host.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', alias: { '@shared': join(root, 'src/shared') }, external: [...SERVICE_EXTERNAL, 'fsevents'] })
  ])
  // the login is this machine's own user, with a home of the server's own (testSshd.ts); no pane opens on `~`
  const [one, two] = await Promise.all([startTestSshd(), startTestSshd()])
  // 20 ms away, and the second on a line that carries 12 MB a second
  const [near, slow] = [await delayProxy(one.port, 10), await delayProxy(two.port, 10, 12 * 1024 * 1024)]
  stops.push(() => one.stop(), () => two.stop(), () => near.stop(), () => slow.stop())
  const servers = [{ name: 'web-1', port: near.port, user: one.user, userKey: one.userKey, startIn: join(web, 'www') }, { name: 'staging', port: slow.port, user: two.user, userKey: two.userKey, startIn: join(stage, 'www') }]
  const host: ChildProcess = fork(join(dir, 'host.cjs'), [join(dir, 's.sock'), join(dir, 'page'), JSON.stringify(servers), dir], { execPath: 'node', execArgv: ['--no-warnings'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, HOME: mac } })
  stops.push(async () => {
    if (host.exitCode !== null) return
    const gone = new Promise((r) => host.once('exit', r))
    if (host.connected) host.disconnect()
    await Promise.race([gone, wait(3_000)])
    host.kill('SIGKILL')
  })
  const { port, ids } = await new Promise<{ port: number; ids: Record<string, string> }>((done, fail) => {
    host.once('exit', (code) => fail(new Error(`the host ended with ${code}`)))
    host.on('message', (m) => done(m as never))
  })

  const browser = await openPageBrowser()
  stops.push(() => browser.close())
  const page = <T>(code: string): Promise<T> => browser.eval<T>(code)
  const size = (width: number, height: number): Promise<unknown> => browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await size(1180, 720)
  await browser.send('Page.navigate', { url: `http://127.0.0.1:${port}/` })
  await wait(1_500)
  const q = JSON.stringify
  const until = async (what: string, ok: () => Promise<boolean> | boolean, within = 20_000): Promise<void> => {
    for (const end = Date.now() + within; !(await ok()); await wait(30))
      if (Date.now() > end) {
        await shot(`stuck-${what.replace(/\W+/g, '-')}`)
        throw new Error(`${what} never came`)
      }
  }
  const shot = async (name: string): Promise<void> => {
    if (!values.shots) return
    mkdirSync(values.shots, { recursive: true })
    for (const theme of ['light', 'dark']) {
      await page(`document.documentElement.className = ${q(theme === 'light' ? 'theme-light' : '')}`)
      await wait(180)
      const { data } = await browser.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(values.shots, `${name}-${theme}.png`), Buffer.from(data, 'base64'))
    }
    await page(`document.documentElement.className = 'theme-light'`)
  }
  const call = <T>(method: string, params: unknown): Promise<T> => page<T>(`proof.call(${q(method)}, ${q(params)})`)
  const copies = async (): Promise<ServerTransfer[]> => (await call<ServersState>('servers.state', {})).transfers
  /** a tab's two folders, as the app keeps them: each a whole path in the proof's own folder */
  const place = (seat: string, left: [string, string], right: [string, string]): Promise<void> => {
    const end = ([on, folder]: [string, string]): object => ({ end: on === 'mac' ? 'computer:local' : `server:${ids[on]}`, folder })
    return page(`localStorage.setItem(${q(`docket.servers.files.${seat}`)}, ${q(JSON.stringify({ two: true, left: end(left), right: end(right) }))})`)
  }
  const show = (seat: string, more: object = {}): Promise<void> => page(`proof.show(${q({ seat, serverId: ids['web-1'], ...more })})`)
  const shop: [string, string] = ['mac', join(mac, 'Projects/shop')]
  const www: [string, string] = ['web-1', join(web, 'www')]
  for (const seat of ['walk', 'copy', 'edit', 'log', 'many']) await place(seat, www, shop)
  await place('pair', www, ['staging', join(stage, 'www')])
  await place('long', ['web-1', join(web, 'big')], ['staging', join(stage, 'www/uploads')])
  check('a path outside the proof’s own folder is refused', await page<boolean>(`proof.call('servers.files.list', { serverId: ${q(ids['web-1'])}, folder: '~' }).then(() => false, (e) => /refused/.test(e.message))`))
  const names = (side = 'left'): Promise<string[]> => page(`proof.names(${q(side)})`)
  const has = (name: string, side = 'left') => async (): Promise<boolean> => (await names(side)).includes(name)
  type Mod = 'ctrl' | 'shift' | 'alt'
  const key = async (k: string, ...mods: Mod[]): Promise<void> => {
    const modifiers = (mods.includes('alt') ? 1 : 0) + (mods.includes('ctrl') ? 2 : 0) + (mods.includes('shift') ? 8 : 0)
    const code: Record<string, number> = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, F2: 113, F5: 116, Delete: 46, End: 35, Home: 36, PageDown: 34, Backspace: 8 }
    const letter = /^[a-z]$/i.test(k)
    const event = { key: k, modifiers, windowsVirtualKeyCode: code[k] ?? k.toUpperCase().charCodeAt(0), code: letter ? `Key${k.toUpperCase()}` : k === '.' ? 'Period' : k }
    const text = k === 'Enter' ? '\r' : k.length === 1 && !mods.includes('ctrl') ? k : undefined
    await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...event, ...(text ? { text } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
  }
  const type = (text: string): Promise<unknown> => browser.send('Input.insertText', { text })
  const at = async (side: string, name?: string): Promise<{ x: number; y: number }> => {
    const p = await page<{ x: number; y: number } | null>(`proof.at(${q(side)}, ${name === undefined ? 'undefined' : q(name)})`)
    if (!p) throw new Error(`no row “${name}” on the ${side}`)
    return p
  }
  const mouse = (kind: 'mousePressed' | 'mouseReleased' | 'mouseMoved', p: { x: number; y: number }, more: object = {}): Promise<unknown> => browser.send('Input.dispatchMouseEvent', { type: kind, ...p, ...(kind === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }), ...more })
  const click = async (p: { x: number; y: number }, more: object = {}): Promise<void> => {
    await mouse('mouseMoved', p)
    await mouse('mousePressed', p, more)
    await mouse('mouseReleased', p, more)
  }
  /** Drags as a hand does: what is held is what the page itself put on the drag. */
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }, over?: () => Promise<void>): Promise<void> => {
    await browser.send('Input.setInterceptDrags', { enabled: true })
    await mouse('mouseMoved', from)
    await mouse('mousePressed', from, { buttons: 1 })
    for (const step of [4, 12, 24]) await mouse('mouseMoved', { x: from.x + step, y: from.y + step / 2 }, { button: 'left', buttons: 1 })
    await wait(80)
    await dropAt(to, { items: [{ mimeType: 'text/plain', data: 'held' }], dragOperationsMask: 19 }, over)
    await mouse('mouseReleased', to)
    await browser.send('Input.setInterceptDrags', { enabled: false })
  }
  const dropAt = async (to: { x: number; y: number }, data: object, over?: () => Promise<void>): Promise<void> => {
    const send = (kind: string): Promise<unknown> => browser.send('Input.dispatchDragEvent', { type: kind, ...to, data: { items: [], ...data } })
    await send('dragEnter')
    await send('dragOver')
    await wait(60)
    await over?.()
    await send('dragOver')
    await send('drop')
  }
  const settled = async (count: number): Promise<ServerTransfer[]> => {
    let all: ServerTransfer[] = []
    await until(`copy ${count} to its end`, async () => ((all = await copies()), all.length >= count && all.every((t) => ['done', 'failed', 'stopped'].includes(t.state))), 90_000)
    return all
  }
  const clear = async (): Promise<void> => {
    for (const t of await copies()) await call('servers.transfers.act', { id: t.id, act: ['done', 'failed', 'stopped'].includes(t.state) ? 'clear' : 'stop' }).catch(() => null)
    for (const t of await copies()) await call('servers.transfers.act', { id: t.id, act: 'clear' }).catch(() => null)
  }
  const go = async (side: string, path: string): Promise<void> => {
    await page(`proof.focus(${q(side)})`)
    await key('l', 'ctrl')
    await wait(40)
    await key('a', 'ctrl')
    await type(path)
    await key('Enter')
    await until(`${path} on the ${side}`, async () => (await page<string>(`proof.folder(${q(side)})`))?.endsWith(`, ${path}`) && !(await page<boolean>(`proof.busy(${q(side)})`)))
  }

  // ── his way about ────────────────────────────────────────────────────────
  if (part('walk')) {
    console.log('\nhis way about')
    await show('walk')
    await until('both folders', async () => (await names('left')).length > 8 && (await names('right')).length > 0)
    check('a server beside this computer', (await names('left')).includes('nginx.conf') && (await names('right')).includes('notes.txt'), [await names('left'), await names('right')])
    await page(`proof.focus('left')`)
    await key('n')
    check('a letter goes to a name', q(await page('proof.picked("left")')) === '["nginx.conf"]', await page('proof.picked("left")'))
    await shot('files')
    await key('.', 'ctrl', 'shift')
    check('hidden files on their key', (await names()).includes('.env'), await names())
    await key('.', 'ctrl', 'shift')
    await key('Home')
    await key('Enter')
    await until('the folder a link leads to', has('server.js'))
    await key('ArrowLeft', 'alt')
    await until('back', has('nginx.conf'))
    await key('ArrowRight', 'alt')
    await until('forward', has('server.js'))
    // the link's own place: up goes from where it leads
    await key('ArrowUp', 'ctrl')
    await until('the folder above', has('2026-12-18'))
    await key('ArrowUp', 'ctrl')
    await until('and above that', has('nginx.conf'))
    check('up, back and forward on keys', true)

    await key('n', 'ctrl', 'shift')
    await until('its name field', () => page<boolean>(`document.activeElement?.tagName === 'INPUT'`))
    await key('a', 'ctrl')
    await type('new folder of his')
    await key('Enter')
    await until('the new folder', () => existsSync(join(web, 'www/new folder of his')))
    await until('its row', has('new folder of his'))
    check('a new folder, named as it is made', true)
    await page(`proof.focus('left')`)
    await key('z', 'ctrl')
    await until('the name before', () => !existsSync(join(web, 'www/new folder of his')))
    await wait(300)
    await key('z', 'ctrl')
    await wait(500)
    check('undo takes the name back, then the empty folder', !readdirSync(join(web, 'www')).some((n) => /folder/i.test(n)), readdirSync(join(web, 'www')))

    await click(await at('left', 'package.json'))
    await key('F2')
    await wait(60)
    await key('a', 'ctrl')
    await type('package.old.json')
    await key('Enter')
    await until('the new name', () => existsSync(join(web, 'www/package.old.json')))
    await until('its row', has('package.old.json'))
    await page(`proof.focus('left')`)
    await key('z', 'ctrl')
    await until('the old name', () => existsSync(join(web, 'www/package.json')))
    check('rename on F2, and undo', true)

    await until('its row', has('deploy.sh'))
    await click(await at('left', 'deploy.sh'), { button: 'right' })
    await until('the menu', () => page<boolean>(`!!document.querySelector('[role=menu]')`))
    await wait(200)
    await shot('menu')
    await page(`proof.press('Permissions…', '[role=menu]')`)
    await until('the dialog', () => page<boolean>(`!!document.querySelector('[role=dialog]')`))
    await wait(300)
    await shot('rights')
    await page(`proof.press('Everyone: run', '[role=dialog]')`)
    await page(`proof.press('Save', '[role=dialog]')`)
    await until('the new rights', () => (statSync(join(web, 'www/deploy.sh')).mode & 0o777) === 0o754)
    check('permissions set on the server', true)
    await until('the dialog gone', () => page<boolean>(`!document.querySelector('[role=dialog]')`))

    put(join(web, 'www/old/a/b.txt'), 'x')
    await page(`proof.focus('left')`)
    await key('F5')
    await until('its row', has('old'))
    await click(await at('left', 'old'))
    await key('Delete')
    await until('the ask', () => page<boolean>(`!!document.querySelector('[role=alertdialog], [role=dialog]')`))
    await wait(300)
    await shot('delete')
    check('nothing goes before his word', existsSync(join(web, 'www/old/a/b.txt')))
    await page(`proof.press('Delete', '[role=alertdialog], [role=dialog]')`).catch(() => page(`proof.press('Delete')`))
    await until('the folder gone', () => !existsSync(join(web, 'www/old')))
    check('delete, on his word, the folder whole', true)
  }

  // ── copies ───────────────────────────────────────────────────────────────
  if (part('copy')) {
    console.log('\nreal files, checked by their hashes')
    await clear()
    await show('copy')
    await until('both folders', async () => (await names('left')).length > 8 && (await names('right')).length > 0)
    await click(await at('left', 'public'))
    await click(await at('left', 'backup.tar.gz'), { modifiers: 2 })
    await drag(await at('left', 'public'), await at('right', 'from the server'), () => shot('drag'))
    await settled(1)
    for (const n of ['public', 'backup.tar.gz']) {
      const [a, b] = [join(web, 'www', n), join(mac, 'Projects/shop/from the server', n)]
      check(`dragged ${n} from web-1 to this computer: every hash is the same`, existsSync(b) && print(a) === print(b), existsSync(b) ? 'they differ' : 'not there')
    }
    // from Finder
    await page(`window.dropped['dropped.bin'] = ${q(join(mac, 'Desktop/dropped.bin'))}`)
    const floor = await at('left', 'public')
    await dropAt(floor, { files: [join(mac, 'Desktop/dropped.bin')], dragOperationsMask: 1 })
    await settled(2)
    check('a file dropped from the desktop lands in the folder under it', existsSync(join(web, 'www/public/dropped.bin')) && sha(join(web, 'www/public/dropped.bin')) === sha(join(mac, 'Desktop/dropped.bin')))
    // server to server, on the key
    await show('pair')
    await until('both servers', async () => (await names('left')).length > 8 && (await names('right')).includes('uploads'))
    await click(await at('left', 'releases'))
    await key('Enter', 'ctrl')
    await settled(3)
    check('server to server on Ctrl+Enter: every hash is the same', print(join(web, 'www/releases')) === print(join(stage, 'www/releases')))
    await until('its row', has('releases', 'right'))
    check('and the folder it landed in shows it', true)
    // copy and paste
    await click(await at('left', 'docker-compose.yml'))
    await page(`document.querySelector('[data-servers-pane=left] [role=listbox]').dispatchEvent(Object.assign(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: (window.board = new DataTransfer()) })))`)
    await page(`(proof.focus('right'), document.querySelector('[data-servers-pane=right] [role=listbox]').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: window.board })))`)
    await settled(4)
    check('copy here, paste there', existsSync(join(stage, 'www/docker-compose.yml')) && sha(join(stage, 'www/docker-compose.yml')) === sha(join(web, 'www/docker-compose.yml')))
    // a name that is taken
    await click(await at('left', 'nginx.conf'))
    await click(await at('left', 'docker-compose.yml'), { modifiers: 2 })
    await key('Enter', 'ctrl')
    await until('the question', () => page<boolean>(`!!document.querySelector('[role=dialog]')`))
    await wait(350)
    await shot('clash')
    check('a name that is taken is asked about, and nothing is written before', readFileSync(join(stage, 'www/nginx.conf'), 'utf8') === 'server {}\n')
    await page(`proof.press('Keep both', '[role=dialog]')`)
    await settled(5)
    const kept = readdirSync(join(stage, 'www')).filter((n) => n.startsWith('nginx'))
    check('Keep both: the old one is as it was, and the new one is beside it', kept.length === 2 && readFileSync(join(stage, 'www/nginx.conf'), 'utf8') === 'server {}\n' && kept.some((n) => sha(join(stage, 'www', n)) === sha(join(web, 'www/nginx.conf'))), kept)
  }

  // ── a file ───────────────────────────────────────────────────────────────
  if (part('edit')) {
    console.log('\na file, opened and saved where it lies')
    await clear()
    await show('edit')
    await until('the folder', has('nginx.conf'))
    await page(`proof.focus('left')`)
    await key('n')
    await key('Enter')
    await until('the editor', () => page<boolean>(`!!document.querySelector('.cm-content')`))
    await page(`document.querySelector('.cm-content').focus()`)
    await key('End', 'ctrl')
    await type('# his own line\n')
    await wait(150)
    await shot('edit')
    await key('s', 'ctrl')
    await until('it on the server', () => readFileSync(join(web, 'www/nginx.conf'), 'utf8').includes('his own line'))
    check('saved with Ctrl+S, every byte as he left it', readFileSync(join(web, 'www/nginx.conf'), 'utf8') === `${CONF}# his own line\n`, readFileSync(join(web, 'www/nginx.conf'), 'utf8'))
    await wait(1_100)
    writeFileSync(join(web, 'www/nginx.conf'), '# somebody else was here\n')
    await type('# and a second\n')
    await key('s', 'ctrl')
    await until('the question', () => page<boolean>(`!!document.querySelector('[role=alertdialog], [role=dialog]')`))
    await wait(350)
    await shot('changed')
    check('a file that changed there is not replaced unasked', readFileSync(join(web, 'www/nginx.conf'), 'utf8') === '# somebody else was here\n')
    await page(`proof.press('Replace')`)
    await until('his text', () => readFileSync(join(web, 'www/nginx.conf'), 'utf8').endsWith('# and a second\n'))
    check('Replace puts his in place of theirs', readFileSync(join(web, 'www/nginx.conf'), 'utf8') === `${CONF}# his own line\n# and a second\n`)
    // pictures: one with something on it, made by the browser itself
    const png = await page<string>(`(() => { const c = Object.assign(document.createElement('canvas'), { width: 960, height: 600 }); const g = c.getContext('2d'); const f = g.createLinearGradient(0, 0, 960, 600); f.addColorStop(0, '#2b5876'); f.addColorStop(1, '#e8b98a'); g.fillStyle = f; g.fillRect(0, 0, 960, 600); g.fillStyle = '#1b3345'; g.beginPath(); g.moveTo(0, 600); g.lineTo(300, 260); g.lineTo(520, 470); g.lineTo(700, 330); g.lineTo(960, 600); g.fill(); return c.toDataURL('image/png').split(',')[1] })()`)
    put(join(web, 'www/banner.png'), Buffer.from(png, 'base64'))
    await browser.send<{ data: string }>('Page.printToPDF', {}).then(({ data }) => put(join(web, 'www/invoice.pdf'), Buffer.from(data, 'base64')), () => undefined)
    await page(`proof.press('Back to the folder')`)
    await page(`proof.focus('left')`)
    await key('F5')
    await until('its row', has('banner.png'))
    for (const [name, what] of [['banner.png', 'img'], ...(existsSync(join(web, 'www/invoice.pdf')) ? [['invoice.pdf', 'canvas']] : [])] as const) {
      await click(await at('left', name), {})
      await key('Enter')
      await until(name, () => page<boolean>(`!!document.querySelector('[data-servers-file] ${what}')`))
      await wait(500)
      await shot(name.replace('.', '-'))
      check(`${name} is shown`, true)
      await key('Escape')
      await until('the folder', has('nginx.conf'))
    }
  }

  // ── a log ────────────────────────────────────────────────────────────────
  if (part('log')) {
    console.log('\na log that grows')
    await show('log')
    await until('the folder', has('access.log'))
    await click(await at('left', 'access.log'))
    await key('Enter')
    const text = (): Promise<string> => page(`document.querySelector('[role=log]')?.textContent ?? ''`)
    await until('its end', async () => (await text()).endsWith(logLine(29_999)))
    const foot = (): Promise<number> => page(`(() => { const e = document.querySelector('[role=log]'); return e.scrollHeight - e.scrollTop - e.clientHeight })()`)
    const log = join(web, 'www/access.log')
    const lag: number[] = []
    for (let i = 0; i < 8; i++) {
      const mark = `added-${i} ${randomBytes(4).toString('hex')}`
      const from = Date.now()
      appendFileSync(log, `${logLine(i)}${mark}\n`)
      await until(mark, async () => (await text()).includes(mark), 8_000)
      lag.push(Date.now() - from)
    }
    check(`lines added on the server come by themselves (${Math.round(lag.reduce((a, b) => a + b) / lag.length)} ms on average, ${Math.max(...lag)} at most)`, Math.max(...lag) < 2_500, lag)
    check('and the end stays in view', (await foot()) < 24, await foot())
    await shot('log')
    await page(`document.querySelector('[role=log]').scrollTop = 200`)
    await wait(200)
    const stood = await page<number>(`document.querySelector('[role=log]').scrollTop`)
    appendFileSync(log, 'while he reads above\n')
    await until('the line', async () => (await text()).includes('while he reads above'))
    check('and holds still while he reads above', Math.abs((await page<number>(`document.querySelector('[role=log]').scrollTop`)) - stood) < 2)
  }

  // ── a long one ───────────────────────────────────────────────────────────
  if (part('long')) {
    console.log('\na long copy')
    await clear()
    const files = ['database.dump', 'media.tar', 'older.dump']
    files.forEach((n, i) => put(join(web, 'big', n), randomBytes([190, 160, 40][i]! * 1024 * 1024), 3))
    await show('long')
    await until('both folders', has('older.dump'))
    for (const n of files) {
      await click(await at('left', n))
      await key('Enter', 'ctrl')
      await wait(150)
    }
    const first = async (): Promise<ServerTransfer> => (await copies()).find((t) => t.from[0]!.file.endsWith('database.dump'))!
    await until('its speed', async () => (await first()).bytes > 25e6 && !!(await first()).bytesPerSecond)
    await call('servers.transfers.act', { id: (await copies()).find((t) => t.from[0]!.file.endsWith('older.dump'))!.id, act: 'pause' })
    await wait(300)
    await shot('copies')
    const words = await page<string>(`document.querySelector('[aria-label=Copies]').textContent`)
    check('says how fast and how long still', /[KM]B\/s/.test(words) && /left/.test(words), words)
    await page(`proof.press('Pause database.dump')`)
    await until('it paused', async () => (await first()).state === 'paused')
    const held = (await first()).bytes
    await wait(1_200)
    check('Pause holds it', (await first()).bytes === held, [held, (await first()).bytes])
    await page(`proof.press('Go on with database.dump')`)
    await page(`proof.press('Go on with older.dump')`)
    await page(`proof.press('Stop media.tar')`)
    await until('it going on', async () => (await first()).state === 'running' && (await first()).bytes > held)
    check('and Go on goes on from there', (await first()).bytes > held)
    // the line drops in the middle
    slow.cut()
    await wait(700)
    slow.heal()
    // he leaves the page
    await show('long', { away: true })
    const all = await settled(3)
    await until('the word that it ended', () => page<boolean>(`document.body.textContent.includes('Copied “database.dump”')`), 12_000)
    await wait(400)
    await shot('ended')
    check('it went on while he was on another page, over a cut line, and said when it ended', true)
    check('and every hash is the same', ['database.dump', 'older.dump'].every((n) => sha(join(stage, 'www/uploads', n)) === sha(join(web, 'big', n))), all.map((t) => [t.state, t.error]))
    check('the one he stopped left nothing behind', !readdirSync(join(stage, 'www/uploads')).some((n) => n.includes('media')), readdirSync(join(stage, 'www/uploads')))
    await show('long')
    await until('the list', () => page<boolean>(`!!document.querySelector('[aria-label=Copies]')`))
    await page(`[...document.querySelectorAll('[data-copy=stopped] button')].find((b) => b.textContent === 'Retry').click()`)
    await until('it copied', async () => (await copies()).some((t) => t.from[0]!.file.endsWith('media.tar') && t.state === 'done'), 60_000)
    check('Retry copies it whole', sha(join(stage, 'www/uploads/media.tar')) === sha(join(web, 'big/media.tar')))
  }

  // ── ten thousand ─────────────────────────────────────────────────────────
  if (part('many')) {
    console.log('\nten thousand rows')
    const many = join(web, 'many')
    mkdirSync(many)
    for (let i = 0; i < 10_000; i++) writeFileSync(join(many, `order-${String((i * 7919) % 10_000).padStart(5, '0')}.json`), '{}')
    await show('many')
    await until('the folder', has('nginx.conf'))
    await page(`(() => { window.seen = { from: performance.now(), first: null, all: null }; const look = () => { const el = document.querySelector('[data-servers-pane=left] [role=listbox]'); const n = el?.querySelector('[data-files-name]')?.textContent ?? ''; if (n.startsWith('order') && window.seen.first === null) window.seen.first = performance.now() - window.seen.from; if (window.seen.first !== null && el.getAttribute('aria-busy') !== 'true') { window.seen.all = performance.now() - window.seen.from; return } requestAnimationFrame(look) }; look() })()`)
    await go('left', many)
    await until('all of it', () => page<boolean>('window.seen.all !== null'))
    const seen = await page<{ first: number; all: number }>('window.seen')
    console.log(`        first rows ${seen.first.toFixed(0)} ms after his Enter on the path, all of them ${seen.all.toFixed(0)} ms (20 ms away)`)
    check('rows show before the last has come', seen.first < seen.all || seen.all < 400, seen)
    await page(`proof.focus('left')`)
    await wait(300)
    const moved = await page<{ frames: number; worst: number; p95: number; rows: number; long: number }>(`(async () => {
      const box = document.querySelector('[data-servers-pane=left] [role=listbox] .overflow-y-auto')
      let long = 0
      const o = new PerformanceObserver((l) => (long += l.getEntries().length))
      o.observe({ entryTypes: ['longtask'] })
      const took = []
      let rows = 0
      let last = performance.now()
      for (let i = 0; i < 300; i++) {
        box.scrollTop += 420
        await new Promise(requestAnimationFrame)
        const now = performance.now()
        took.push(now - last)
        last = now
        rows = Math.max(rows, box.querySelectorAll('[role=option]').length)
      }
      o.disconnect()
      took.sort((a, b) => a - b)
      return { frames: took.length, worst: took.at(-1), p95: took[Math.floor(took.length * 0.95)], rows, long }
    })()`)
    console.log(`        ${moved.frames} frames of scrolling, 15 rows each: 95% within ${moved.p95.toFixed(1)} ms, the worst ${moved.worst.toFixed(1)} ms, ${moved.long} long tasks, ${moved.rows} rows in the page at most`)
    // drawn without a graphics card on a shared machine: two frames is the most one may take
    check('scrolling it holds no frame up, and draws only what is near', moved.p95 < 34 && moved.long === 0 && moved.rows < 120, moved)
    check('and the rows he scrolled to are there', (await names('left')).some((n) => n > 'order-04400'), (await names('left')).slice(0, 2))
    await key('End')
    await until('the last row', has('order-09999.json'))
    const keyed = await page<number>(`(async () => { const el = document.querySelector('[data-servers-pane=left] [role=listbox]'); const t = performance.now(); for (let i = 0; i < 50; i++) { el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); await new Promise(requestAnimationFrame) } return (performance.now() - t) / 50 })()`)
    check(`a key moves the cursor within a frame (${keyed.toFixed(1)} ms each)`, keyed < 25, keyed)
    await shot('many')
  }

  // ── narrow ───────────────────────────────────────────────────────────────
  if (part('walk')) {
    await size(480, 720)
    await show('walk')
    await wait(600)
    await shot('narrow')
  }
} catch (err) {
  console.error(err)
  failed.push(String(err))
} finally {
  for (const stop of stops.reverse()) await stop()
  rmSync(dir, { recursive: true, force: true })
}
console.log(failed.length ? `\n${failed.length} failed` : '\nall passed')
process.exit(failed.length ? 1 : 0)
