import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import type { ServersAnswer, ServersMethod, ServersParams, ServersState } from '../src/shared/contract-servers'
import { Run, skipSetupOffer, sleep } from './e2e-work-lib'
import { startTestSshd, type TestSshd } from './lib/testSshd'

/**
 * An ssh config taken in, and servers only the system's ssh can reach, in the app itself (docs/agents/servers.md "13.
 * OpenSSH fallback and import"): one isolated instance of the built tree under xvfb, its own Servers service, and
 * throwaway sshds. The instance's $HOME is the run's own, and with it its `~/.ssh`: the real one is never read, and
 * the run ends if the instance could.
 *
 * He imports a config with an Include, a jump, a certificate, a key with a passphrase and lines Docket leaves out; opens
 * a terminal on each; types the passphrase on the card, says no once; and imports again with one host more.
 *
 * Run from the repo root after `electron-vite build`:
 *   env -u ELECTRON_RUN_AS_NODE bun scripts/e2e-servers-openssh.ts --out <dir>
 */
const run = new Run('openssh')
if (run.home === userInfo().homedir || !run.home.startsWith('/tmp/')) throw new Error('the instance would have the real home')
const call = <M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<ServersAnswer<M>> => run.call(method, params)
const state = (): Promise<ServersState> => call('servers.state', {}) as Promise<ServersState>
const size = (width: number, height: number): Promise<unknown> => run.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
const scheme = (light: boolean): Promise<unknown> => run.page(`(document.documentElement.classList.toggle('theme-light', ${light}), window.dispatchEvent(new Event('docket:schemechange')))`)
async function picture(name: string): Promise<void> {
  for (const light of [true, false]) {
    await scheme(light)
    await sleep(450)
    const { data } = (await run.send('Page.captureScreenshot', { format: 'png' })) as { data: string }
    writeFileSync(join(run.out, `${name}${light ? '' : '-dark'}.png`), Buffer.from(data, 'base64'))
  }
  await scheme(true)
}
const drawn = (expression: string, ms = 20_000): Promise<boolean> => run.until(expression, ms, () => run.page<boolean>(`!!(${expression})`))
const text = (): Promise<string> => run.page<string>('document.body.innerText')
const says = (words: string, ms?: number): Promise<boolean> => drawn(`document.body.innerText.includes(${JSON.stringify(words)})`, ms)
/** A real press on what a line of the page's own script finds, once it is there. */
async function press(find: string): Promise<void> {
  await drawn(find, 10_000)
  const at = await run.page<{ x: number; y: number } | null>(`(() => { const el = ${find}; if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  if (!at) return void run.check(`press ${find}`, false, 'not there')
  await sleep(200)
  await run.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
  for (const type of ['mousePressed', 'mouseReleased']) await run.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await sleep(300)
}
const button = (name: string): string => `[...document.querySelectorAll('button')].filter((e) => e.checkVisibility()).find((e) => (e.getAttribute('aria-label') ?? e.textContent).trim() === ${JSON.stringify(name)})`
const row = (id: string): string => `document.querySelector('[data-server="${id}"] [data-row-open]')`
const CARD = `document.querySelector('[data-slot="server-sign-in"]')`
const ticked = (name: string): Promise<boolean> => run.page<boolean>(`document.querySelector('[role=dialog] [aria-label=${JSON.stringify(name)}]')?.getAttribute('aria-checked') === 'true'`)
/** The `ssh` processes of this run's service, by the folder it was given. */
const masters = (): number =>
  execFileSync('ps', ['-u', String(userInfo().uid), '-ww', '-o', 'args='], { encoding: 'utf8' }).split('\n').filter((l) => /^(\/usr\/bin\/)?ssh[ :]/.test(l) && l.includes(run.root)).length

const keygen = (...args: string[]): void => void execFileSync('ssh-keygen', ['-q', ...args], { stdio: 'pipe' })

async function main(): Promise<void> {
  const ssh = join(run.home, '.ssh')
  mkdirSync(join(ssh, 'conf.d'), { recursive: true, mode: 0o700 })
  const key = (name: string, passphrase = ''): string => {
    keygen('-t', 'ed25519', '-N', passphrase, '-C', name, '-f', join(ssh, name))
    return readFileSync(join(ssh, `${name}.pub`), 'utf8')
  }
  const work = key('work')
  const locked = key('locked', 'open sesame')
  key('ca')
  key('signed')
  const names = ['web', 'inner', 'vault', 'cert', 'late'] as const
  const sshds = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await startTestSshd(n === 'cert' ? { config: [`TrustedUserCAKeys ${join(ssh, 'ca.pub')}`] } : {})] as const))) as Record<(typeof names)[number], TestSshd>
  run.later('stop the test servers', () => Promise.all(names.map((n) => sshds[n].stop())))
  keygen('-s', join(ssh, 'ca'), '-I', 'proof', '-n', sshds.cert.user, join(ssh, 'signed.pub'))
  for (const n of ['web', 'inner', 'late'] as const) sshds[n].allow(work)
  sshds.vault.setAllowed([locked.trim()])
  sshds.cert.setAllowed([])
  const host = (n: (typeof names)[number], ...more: string[]): string => [`Host ${n}`, '  HostName 127.0.0.1', `  Port ${sshds[n].port}`, `  User ${sshds[n].user}`, ...more.map((l) => `  ${l}`), ''].join('\n')
  writeFileSync(join(ssh, 'conf.d/work.conf'), host('web', 'IdentityFile ~/.ssh/work', 'LocalForward 8080 localhost:80', 'RemoteCommand tmux attach') + host('inner', 'IdentityFile ~/.ssh/work', 'ProxyJump web'), { mode: 0o600 })
  writeFileSync(join(ssh, 'config'), `Include conf.d/*.conf\nInclude ~/.ssh/gone\n${host('vault', 'IdentityFile ~/.ssh/locked')}${host('cert', 'IdentityFile ~/.ssh/signed')}Host github.com\n  User git\n`, { mode: 0o600 })
  writeFileSync(join(ssh, 'known_hosts'), execFileSync('ssh-keyscan', ['-p', String(sshds.web.port), '127.0.0.1'], { stdio: ['ignore', 'pipe', 'ignore'] }), { mode: 0o600 })

  await run.start({ work: false, env: { TEMP_CODE_ONE_DOCKET_PROOF: '1', SSH_AUTH_SOCK: '' } })
  await run.until('the page', 30_000, () => run.page<boolean>(`!!document.querySelector('button')`))
  await sleep(1500)
  await run.until('no dialog', 20_000, async () => {
    await run.page(skipSetupOffer)
    await sleep(400)
    return run.page<boolean>(`!document.querySelector('[role="dialog"]') && getComputedStyle(document.body).pointerEvents !== 'none'`)
  })
  await size(1440, 900)
  await scheme(true)
  await run.press('Servers', 'rail')
  await says('No servers yet')
  await state()
  // the service outlives the app, so it is ended by hand once all is done
  process.on('exit', () => {
    try {
      const pid = Number(readFileSync(join(run.data, 'servers', 'service.pid'), 'utf8'))
      if (pid > 1 && readFileSync(`/proc/${pid}/environ`, 'utf8').includes(run.root)) process.kill(pid)
    } catch {
      // it is gone
    }
  })
  await picture('01-empty')

  // ── the import ──────────────────────────────────────────────────────────
  const openImport = async (): Promise<void> => {
    await press(button((await state()).servers.length ? 'Add servers' : 'Add servers…'))
    await press(button('From SSH config…'))
    await drawn(`document.querySelector('[role=dialog]')`)
  }
  await openImport()
  run.check('it lists the hosts of the config and of the file it includes', (await says('vault')) && (await run.page<string[]>(`[...document.querySelectorAll('[role=dialog] [role=checkbox]')].map((e) => e.getAttribute('aria-label')).filter(Boolean)`)).join() === 'web,inner,vault,cert,github.com', await text())
  run.check('all are ticked but the forge', (await Promise.all(['web', 'inner', 'vault', 'cert'].map(ticked))).every(Boolean) && !(await ticked('github.com')))
  run.check('nothing came in by looking', (await state()).servers.length === 0 && (await state()).keys.length === 0)
  await press(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.includes('left out'))`)
  const left = await text()
  run.check('it names the lines it leaves out, with why', ['LocalForward 8080 localhost:80', 'RemoteCommand tmux attach', 'Include ~/.ssh/gone', 'That file is not there', 'work.conf:'].every((w) => left.includes(w)), left.slice(-900))
  await picture('02-import')
  await press(button('Add 4'))
  await run.until('the servers', 20_000, async () => (await state()).servers.length === 4)
  await drawn(`!document.querySelector('[role=dialog]')`)
  const first = await state()
  const id = (n: string): string => first.servers.find((s) => s.name === n)!.id
  run.check('they sign in by his own setup, and one goes through another', first.servers.every((s) => s.auth.by === 'openssh') && first.servers.find((s) => s.name === 'inner')!.via === id('web'), JSON.stringify(first.servers.map((s) => [s.name, s.auth, s.via])))
  run.check('no key was copied', first.keys.length === 0)
  run.check('the identity he had accepted is the one trusted', first.hostKeys.some((k) => k.serverId === id('web') && k.trusted.fingerprint === sshds.web.hostFingerprint), JSON.stringify(first.hostKeys))
  await sleep(600)
  await picture('03-imported')

  // ── a terminal on each ──────────────────────────────────────────────────
  const shellOf = async (serverId: string): Promise<string> => {
    await run.until('its shell', 30_000, async () => (await state()).terminals.some((t) => t.serverId === serverId && t.state === 'open'))
    return (await state()).terminals.find((t) => t.serverId === serverId && t.state === 'open')?.id ?? ''
  }
  const types = async (serverId: string, port: number): Promise<boolean> => {
    const terminalId = await shellOf(serverId)
    await sleep(900)
    await run.send('Input.insertText', { text: 'echo "on ${SSH_CONNECTION##* }"' })
    await run.key('Enter', 'Enter', 13)
    return run.until(`the answer of ${port}`, 15_000, async () => (await call('servers.terminal.text', { terminalId })).text.replaceAll('\n', '').includes(`on ${port}`))
  }
  for (const n of ['web', 'inner', 'cert'] as const) {
    await press(row(id(n)))
    run.check(`a terminal on ${n}`, await types(id(n), sshds[n].port), JSON.stringify((await state()).live))
  }
  run.check('one ssh for each server', masters() === 3, String(masters()))
  await picture('04-terminal')

  // ── what only he can answer ─────────────────────────────────────────────
  await press(row(id('vault')))
  run.check('the key with a passphrase asks him, by its file and with the time left', (await drawn(CARD)) && /locked/.test(await run.page<string>(`${CARD}.innerText`)) && /\d+ s left/.test(await run.page<string>(`${CARD}.innerText`)), await text())
  await picture('05-passphrase')
  await press(`[...${CARD}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel')`)
  run.check('Cancel ends it, and the page says so', (await drawn(`!${CARD}`)) && (await run.until('the reason', 10_000, async () => (await state()).live.find((l) => l.serverId === id('vault'))?.error?.code === 'not-answered')))
  await sleep(500)
  await picture('06-cancelled')
  await press(button('Try again')).catch(() => null)
  if (!(await run.page<boolean>(`!!${CARD}`))) await press(row(id('vault')))
  await drawn(CARD)
  await press(`${CARD}.querySelector('input')`)
  await run.send('Input.insertText', { text: 'open sesame' })
  await run.key('Enter', 'Enter', 13)
  await drawn(`!${CARD}`)
  run.check('typed on the card, the terminal opens', await types(id('vault'), sshds.vault.port), JSON.stringify((await state()).live))
  await picture('07-signed-in')
  const kept = JSON.stringify(await state()) + JSON.stringify(await call('servers.record', {}))
  run.check('no list and no record holds the passphrase', !kept.includes('open sesame'))

  // ── once more ───────────────────────────────────────────────────────────
  appendFileSync(join(ssh, 'config'), host('late', 'IdentityFile ~/.ssh/work'))
  await openImport()
  await says('4 here already')
  await picture('08-again')
  await press(button('Add 1'))
  await run.until('the new one', 20_000, async () => (await state()).servers.length === 5)
  run.check('taken again, only what is new comes in', (await state()).servers.map((s) => s.name).sort().join() === 'cert,inner,late,vault,web')
  const log = readFileSync(join(run.root, 'instance.log'), 'utf8')
  run.check('the log holds no passphrase and no path of the real ssh folder', !log.includes('open sesame') && !log.includes(join(userInfo().homedir, '.ssh')))
}

main().then(
  () => run.finish(),
  (err: unknown) => run.finish(err)
)
