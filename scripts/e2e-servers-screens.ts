/**
 * The key, access, ask, record and changed-key screens as he uses them, in a real browser on real SSH
 * (docs/agents/servers.md "7. Keys, access and links screens"):
 *
 *   bun scripts/e2e-servers-screens.ts [--shots <dir>]
 *
 * Four throwaway sshds, the Servers service in a process of its own, and the app's own screens in headless Chrome. It
 * makes a key and puts it on three servers with one out of reach, replaces it the same way, tries to delete a last way
 * in, answers an agent's asks, meets a changed host key and finds all of it in the record. Each act is checked on the
 * server itself. With `--shots` it writes a picture of each, wide and narrow, light and dark. Exits 1 when a step fails.
 */
import { fork, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
import { delayProxy, startTestSshd } from './lib/testSshd'

const { values } = parseArgs({ options: { shots: { type: 'string' } } })
const root = resolve(import.meta.dirname, '..')
const dir = mkdtempSync(join(tmpdir(), 'servers-screens-'))
const alias = { '@renderer': join(root, 'src/renderer/src'), '@aliax': join(root, 'src/renderer/src/aliax'), '@server/shared': join(root, 'src/shared'), '@shared': join(root, 'src/shared') }
const stops: (() => unknown)[] = []
const failed: string[] = []
const check = (what: string, ok: boolean, seen: unknown = ''): void => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(seen)}`}`)
  if (!ok) failed.push(what)
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function run(args: string[]): Promise<{ port: number; ids: Record<string, string> }> {
  const child: ChildProcess = fork(join(dir, 'host.cjs'), args, { execPath: 'node', execArgv: ['--no-warnings'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
  stops.push(async () => {
    if (child.exitCode !== null) return
    const gone = new Promise((r) => child.once('exit', r))
    if (child.connected) child.disconnect()
    await Promise.race([gone, wait(3_000)])
    child.kill('SIGKILL')
  })
  return new Promise((done, fail) => {
    child.once('exit', (code) => fail(new Error(`${args[0]} ended with ${code}`)))
    child.on('message', (m: { ready?: boolean; port?: number; ids?: Record<string, string> }) => m.ready && done({ port: m.port ?? 0, ids: m.ids ?? {} }))
  })
}

try {
  await Promise.all([
    build({ configFile: false, logLevel: 'error', root: join(root, 'scripts/servers-screens'), base: './', worker: { format: 'es' }, resolve: { alias }, plugins: [directIconImports(), react(), tailwindcss()], build: { outDir: join(dir, 'page'), emptyOutDir: true, minify: false } }),
    bundle({ absWorkingDir: root, entryPoints: ['scripts/servers-terminal/host.ts'], outfile: join(dir, 'host.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', alias: { '@shared': join(root, 'src/shared') }, external: SERVICE_EXTERNAL })
  ])

  const names = ['web-1', 'web-2', 'db-1', 'nas'] as const
  const sshds = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await startTestSshd()] as const)))
  stops.push(...names.map((name) => () => sshds[name].stop()))
  const proxy = await delayProxy(sshds['db-1'].port, 0)
  stops.push(() => proxy.stop())
  const socket = join(dir, 's.sock')
  const { ids } = await run(['service', socket, JSON.stringify(names.map((name) => ({ name, port: name === 'db-1' ? proxy.port : sshds[name].port, user: sshds[name].user, userKey: sshds[name].userKey })))])
  const { port } = await run(['host', socket, join(dir, 'page')])

  const browser = await openPageBrowser()
  stops.push(() => browser.close())
  const size = (width: number, height = 720): Promise<unknown> => browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await size(1000)
  await browser.send('Page.navigate', { url: `http://127.0.0.1:${port}/` })
  await wait(1_500)
  const page = <T = unknown>(code: string): Promise<T> => browser.eval<T>(`(async () => ${code})()`)
  const call = <T>(method: string, params: unknown, by?: unknown): Promise<T> =>
    fetch(`http://127.0.0.1:${port}/call`, { method: 'POST', body: JSON.stringify({ method, params, by }) }).then(async (r) => {
      const said = (await r.json()) as { result: T; error?: string }
      if (said.error) throw new Error(said.error)
      return said.result
    })
  const state = (): Promise<ServersState> => call('servers.state', {})
  const text = (): Promise<string> => page('proof.text()')
  const until = async (what: string, ok: () => Promise<boolean>, within = 30_000): Promise<void> => {
    for (const end = Date.now() + within; !(await ok()); await wait(50)) if (Date.now() > end) throw new Error(`${what} never came; the page says: ${(await text()).slice(0, 600)}`)
  }
  const says = (words: string): Promise<void> => until(words, async () => (await text()).includes(words))
  const show = async (what: string, id?: string): Promise<void> => {
    await page(`proof.show(${JSON.stringify({ what, id })})`)
    await wait(350)
  }
  const press = async (name: string): Promise<void> => {
    await page(`proof.press(${JSON.stringify(name)})`)
    await wait(250)
  }
  const shot = async (name: string, { narrow = true, dark = true } = {}): Promise<void> => {
    await wait(350)
    const take = async (as: string): Promise<void> => {
      if (!values.shots) return
      mkdirSync(values.shots, { recursive: true })
      const { data } = await browser.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(values.shots, `${as}.png`), Buffer.from(data, 'base64'))
    }
    await take(name)
    if (dark) {
      await page('proof.theme(false)')
      await wait(300)
      await take(`${name}.dark`)
      await page('proof.theme(true)')
    }
    if (narrow) {
      await size(400)
      await wait(350)
      await take(`${name}.narrow`)
      const wide = await page<string[]>('proof.wide()')
      check(`${name}: nothing runs past a 400px window`, wide.length === 0, wide.slice(0, 5))
      await size(1000)
      await wait(200)
    }
  }

  // ── what he has ─────────────────────────────────────────────────────────
  const made = await call<{ id: string }>('servers.group.save', { name: 'Production' })
  for (const name of ['web-1', 'web-2', 'db-1']) await call('servers.save', { id: ids[name], patch: { groupId: made.id } })
  for (const k of (await state()).keys) await call('servers.keys.rename', { id: k.id, name: k.name.replace('key of ', 'First key of ') })

  // ── a new key on three servers, one out of reach ────────────────────────
  proxy.cut()
  await show('keys')
  await shot('keys')
  await press('New key…')
  await page(`proof.fill('Name', 'Studio')`)
  await page(`proof.press('All of Production')`)
  await shot('new-key')
  await press('Make and install')
  await says('Studio is not on 1 server')
  const row = await text()
  check('the key is on two and says why not on the third', (row.match(/\nInstalled/g) ?? []).length === 2 && row.includes('Not installed'), row)
  await shot('install-results')
  const studio = (await state()).keys.find((k) => k.name === 'Studio')!
  check('the two servers hold the new line, and the third does not', ['web-1', 'web-2', 'db-1'].map((n) => sshds[n].allowed().some((l) => l.includes(studio.publicKey.split(' ')[1]!))).join() === 'true,true,false')
  proxy.heal()
  await press('Retry')
  await says('Studio is ready')
  check('Retry put it on the third', sshds['db-1'].allowed().some((l) => l.includes(studio.publicKey.split(' ')[1]!)))
  await press('Done')

  // ── replace it, one server out of reach ─────────────────────────────────
  await page(`proof.press('Studio')`)
  await shot('key', { narrow: false })
  proxy.cut()
  await press('Replace…')
  await press('Replace')
  await says('That server keeps the old key.')
  await shot('replace-results')
  proxy.heal()
  await press('Retry')
  await until('the old key to go', async () => (await state()).keys.every((k) => k.id !== studio.id))
  const next = (await state()).keys.find((k) => k.name === 'Studio')!
  check('all three hold the new key and none the old one', ['web-1', 'web-2', 'db-1'].every((n) => sshds[n].allowed().some((l) => l.includes(next.publicKey.split(' ')[1]!)) && !sshds[n].allowed().some((l) => l.includes(studio.publicKey.split(' ')[1]!))))
  await press('Done')

  // ── a last way in ───────────────────────────────────────────────────────
  await call('servers.run', { serverId: ids.nas, command: 'true' })
  await press('First key of nas')
  await press('Delete…')
  await press('Delete')
  await says('Give it another key or a password first.')
  await shot('delete-refused', { narrow: false })
  check('the key is still there', (await state()).keys.some((k) => k.name === 'First key of nas'))
  await press('Cancel')

  // ── access ──────────────────────────────────────────────────────────────
  await show('server', ids['web-1'])
  await page(`proof.pick('As Production')`)
  await until('the group to be followed', async () => (await state()).servers.find((s) => s.id === ids['web-1'])!.access === null)
  await shot('server-settings')
  await show('group', made.id)
  await shot('group-access')
  await press('Change…')
  await page(`proof.pick('Only these')`)
  await wait(200)
  await page(`proof.pick('Shop')`)
  await shot('group-jobs', { narrow: false })
  await press('Save')
  await until('the job', async () => (await state()).groups[0]!.jobs?.join() === 'shop')

  // ── an agent asks ───────────────────────────────────────────────────────
  const agent = (jobs: string[], sessionId = 't1') => ({ who: 'agent', sessionId, jobs })
  const mark = join(dir, 'ran')
  const ask = (command: string, by = agent(['shop'])): Promise<unknown> => call('servers.run', { serverId: ids['web-1'], command }, by)
  const other = await ask('uptime', agent(['garden'])).then(() => 'let in', (err: Error) => err.message)
  check('a thread of another job is told it is off', other.startsWith('servers/agents-off'), other)
  await ask(`cd /srv/shop && ./release.sh --to 4.12.0 \u202e--dry-run\u202c && systemctl restart shop-api\u200b && for host in web-1 web-2; do\n  curl -fsS "https://$host.example.test/health" || exit 1\ndone\necho ran >> ${mark}`)
  await until('the ask', async () => (await state()).waits.length === 1)
  await show('thread')
  await says('Allow for this thread')
  await shot('ask-thread')
  await show('board')
  await says('Allow for this thread')
  await shot('ask-board')
  await show('needs')
  await says('Needs you')
  await page(`[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.startsWith('Needs you')).click()`)
  await says('Allow for this thread')
  await shot('ask-needs')
  await show('waits')
  await shot('ask-servers', { narrow: false })
  check('nothing ran while it waited', !existsSync(mark))
  await press('Deny')
  await until('the deny', async () => (await state()).waits.length === 0)
  await wait(500)
  check('denied, it never ran', !existsSync(mark))
  await ask(`echo once >> ${mark}`)
  await until('the second ask', async () => (await state()).waits.length === 1)
  await wait(300)
  await press('Allow for this thread')
  await until('the act', async () => existsSync(mark))
  await ask(`echo again >> ${mark}`)
  await until('the next act, with no ask', async () => readFileSync(mark, 'utf8') === 'once\nagain\n')
  check('allowed for its thread, the next one asks no more', (await state()).waits.length === 0)
  await ask('uptime', agent(['shop'], 't2'))
  check('another thread still asks', (await state()).waits.length === 1)
  await call('servers.waits.decide', { waitId: (await state()).waits[0]!.id, allow: true })
  await show('server', ids['web-1'])
  await says('Threads that need not ask')
  await shot('passes', { narrow: false, dark: false })

  // ── what only he can answer ─────────────────────────────────────────────
  await call('servers.access.set', { of: { at: 'server', id: ids.nas }, access: 'ask' })
  await call('servers.access.set', { of: { at: 'server', id: ids.nas }, access: 'free' }, agent(['shop']))
  await call('servers.secret.ask', { of: { at: 'server', id: ids.nas } }, agent(['shop']))
  await until('both asks', async () => (await state()).waits.length === 2)
  for (const at of ['thread', 'board', 'needs']) {
    await show(at)
    if (at === 'needs') await page(`[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.startsWith('Needs you')).click()`)
    await says('Only you can allow this')
    await says('The password for nas')
    check(`${at}: his own act has no Allow for this thread`, !(await text()).includes('Allow for this thread'))
    await shot(`only-you-${at}`)
  }
  const passes = (await state()).passes.length
  await press('Allow')
  await until('the access', async () => (await state()).servers.find((s) => s.id === ids.nas)?.access === 'free')
  check('his yes did that act and left no pass', (await state()).passes.length === passes)
  await show('board')
  await says('The password for nas')
  await page(`proof.fill(${JSON.stringify((await state()).waits[0]!.exactly)}, 'typed-on-the-card')`)
  await press('Save')
  await until('the password', async () => (await state()).waits.length === 0)
  const after = await state()
  check('typed on the board, it is kept and the ask is answered', after.servers.find((s) => s.id === ids.nas)?.hasPassword === true)
  check('no list and no record holds what he typed', !(JSON.stringify(after) + JSON.stringify(await call('servers.record', {}))).includes('typed-on-the-card'))
  await call('servers.access.set', { of: { at: 'server', id: ids.nas }, access: 'ask' })

  // ── all of it in its page ───────────────────────────────────────────────
  await size(1280, 800)
  const inPlace = async (name: string, act: string, words: string): Promise<void> => {
    await page(`proof.place.${act}`)
    await says(words)
    await wait(300)
    await shot(name, { narrow: false })
  }
  await show('place')
  await inPlace('place-keys', 'keys()', 'First key of nas')
  await inPlace('place-record', 'record(null)', 'echo again')
  await ask('systemctl restart shop-api', agent(['shop'], 't2'))
  await until('the ask', async () => (await state()).waits.length === 1)
  await inPlace('place-ask', 'keys()', 'Allow for this thread')
  await call('servers.waits.decide', { waitId: (await state()).waits[0]!.id, allow: false })
  await inPlace('place-settings', `ask({ is: 'settings', serverId: ${JSON.stringify(ids['web-1'])} })`, 'Threads that need not ask')
  await page('proof.place.ask(null)')
  await size(1000)

  // ── another identity ────────────────────────────────────────────────────
  const shows = await sshds['web-2'].newHostKey()
  await call('servers.run', { serverId: ids['web-2'], command: 'true' }).catch(() => {})
  await until('the changed key', async () => !!(await state()).hostKeys.find((k) => k.serverId === ids['web-2'])?.changed)
  await show('changed', ids['web-2'])
  await says(shows)
  await shot('changed-key')
  await show('changed-dialog', ids['web-2'])
  await shot('changed-key-dialog', { narrow: false })
  await press('Trust the new key')
  await until('the trust', async () => (await state()).hostKeys.find((k) => k.serverId === ids['web-2'])!.trusted.fingerprint === shows)

  // ── the record ──────────────────────────────────────────────────────────
  await show('record')
  await says('echo again')
  await shot('record')
  await page(`proof.fill('Find in the record', 'release.sh')`)
  await until('the search', async () => !(await text()).includes('echo again'))
  const found = await text()
  check('the record finds a denied command by a word of it', found.includes('release.sh') && found.includes('Refused') && found.includes('Move the shop to the new release'), found.slice(0, 500))
  await shot('record-found', { narrow: false, dark: false })

  await show('setup')
  await shot('setup')
} catch (err) {
  failed.push(String(err))
  console.error(err)
} finally {
  for (const stop of stops.reverse()) await Promise.resolve(stop()).catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}
console.log(failed.length ? `\n${failed.length} failed` : '\nall steps passed')
process.exit(failed.length ? 1 : 0)
