import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ServersMethod, ServersParams, ServersAnswer, ServersState } from '../src/shared/contract-servers'
import { attach, Run, skipSetupOffer, sleep, type Cdp } from './e2e-work-lib'
import { startTestSshd } from './lib/testSshd'

/**
 * The Servers page in the app itself (docs/agents/servers.md "6. Servers page"): one isolated instance of the built
 * tree under xvfb, in Classic and then in One Docket, its own Servers service, throwaway sshds and 200 servers.
 * It goes in by each layout's own door, finds one of the 200, pops a terminal out into a window of its own, types
 * there, puts it back, closes it, changes a server's host key, and reloads the page to the same shell. The harness's
 * session bus ends with the app and takes the service along, so what outlives the app itself is not shown here.
 *
 * Run from the repo root after `electron-vite build`:
 *   env -u ELECTRON_RUN_AS_NODE bun scripts/e2e-servers-window.ts --out <dir>
 */
const run = new Run('servers')
const LIST = 'nav[aria-label=Servers]'
const call = <M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<ServersAnswer<M>> => run.call(method, params)
const state = (): Promise<ServersState> => call('servers.state', {}) as Promise<ServersState>
const open = async (): Promise<ServersState['terminals']> => (await state()).terminals.filter((t) => t.state === 'open')
/** What a terminal shows, its wrapped lines joined. */
const words = async (terminalId: string): Promise<string> => (await call('servers.terminal.text', { terminalId })).text.replaceAll('\n', '')

const size = (width: number, height: number): Promise<unknown> => run.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
async function picture(name: string, on: Pick<Cdp, 'send'> = run): Promise<void> {
  await sleep(450)
  const { data } = (await on.send('Page.captureScreenshot', { format: 'png' })) as { data: string }
  writeFileSync(join(run.out, `${name}.png`), Buffer.from(data, 'base64'))
}
const scheme = (light: boolean): Promise<unknown> =>
  run.page(`(document.documentElement.classList.toggle('theme-light', ${light}), window.dispatchEvent(new Event('docket:schemechange')))`)
/** A real press on what a line of the page's own script finds, once it is there. */
async function press(find: string, on: Pick<Cdp, 'send' | 'eval'> = { send: (m, p) => run.send(m, p), eval: (e) => run.page(e) }): Promise<boolean> {
  await run.until(find, 10_000, () => on.eval<boolean>(`!!(${find})`))
  // a row out of sight is not built until the next frame: a press in the same one as the scroll lands behind it
  await on.eval(`(${find})?.scrollIntoView({ block: 'nearest' })`)
  await sleep(200)
  const at = await on.eval<{ x: number; y: number } | null>(`(() => { const el = ${find}; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  if (!at) return run.check(`press ${find}`, false, 'not there')
  await on.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
  for (const type of ['mousePressed', 'mouseReleased']) await on.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  return true
}
const button = (name: string): string => `[...document.querySelectorAll('button')].find((e) => (e.getAttribute('aria-label') ?? e.textContent).trim() === ${JSON.stringify(name)})`
const row = (id: string): string => `document.querySelector('[data-server="${id}"] [data-row-open]')`
const drawn = (expression: string, ms = 20_000): Promise<boolean> => run.until(expression, ms, () => run.page<boolean>(`!!(${expression})`))
/** The shell of the page's tab in front. */
const shownShell = (): Promise<string | null> =>
  run.page(`(() => { const l = JSON.parse(localStorage.getItem('docket.servers.layout') ?? '{}'); return l.tabs?.find((t) => t.id === l.active)?.columns?.[0]?.panes[0]?.terminalId ?? null })()`)
const child = (): Promise<Cdp> => attach(run.port, 15_000, undefined, (url) => url === 'about:blank')
const childGone = (): Promise<boolean> =>
  run.until('its window is gone', 10_000, async () => !((await (await fetch(`http://127.0.0.1:${run.port}/json/list`)).json()) as { url: string; type: string }[]).some((t) => t.type === 'page' && t.url === 'about:blank'))

/** The first-run setup dialog put away, and gone from the screen: a press under it as it closes does nothing. */
const settled = (): Promise<boolean> =>
  run.until('no dialog', 20_000, async () => {
    await run.page(skipSetupOffer)
    await sleep(400)
    return run.page<boolean>(`!document.querySelector('[role="dialog"]') && getComputedStyle(document.body).pointerEvents !== 'none'`)
  })

async function main(): Promise<void> {
  const near = await startTestSshd()
  const moved = await startTestSshd()
  run.later('stop the test servers', async () => (await near.stop(), await moved.stop()))
  // a Linux window has no Keychain, so the service keeps no key here: it signs in by an SSH agent of the run's own
  const agent = join(run.root, 'agent.sock')
  const agentProcess = spawn('ssh-agent', ['-D', '-a', agent], { stdio: 'ignore' })
  process.on('exit', () => agentProcess.kill())
  await run.until('the agent', 5_000, () => existsSync(agent))
  execFileSync('ssh-add', ['-q', near.userKeyFile], { env: { ...process.env, SSH_AUTH_SOCK: agent }, stdio: 'ignore' })
  const env = { TEMP_CODE_ONE_DOCKET_PROOF: '1', SSH_AUTH_SOCK: agent }
  await run.start({ work: false, env })
  await run.until('the page', 30_000, () => run.page<boolean>(`!!document.querySelector('button')`))
  await sleep(1500)
  await settled()
  await sleep(500)

  // Classic's own door, with nothing there yet
  await size(1440, 900)
  await scheme(true)
  await run.press('Servers', 'rail')
  run.check('Classic opens the page from its rail', await drawn(`document.querySelector('[data-servers-place]')`))
  await drawn(`document.body.textContent.includes('No servers yet')`)
  await picture('01-classic-empty')

  // the service outlives the app, so it is ended by hand once all is done
  await state()
  process.on('exit', () => {
    try {
      const pid = Number(readFileSync(join(run.data, 'servers', 'service.pid'), 'utf8'))
      // the number may be another program's by now: only a process of this run's own folder is ended
      if (pid > 1 && readFileSync(`/proc/${pid}/environ`, 'utf8').includes(run.root)) process.kill(pid)
    } catch {
      // it is gone
    }
  })
  moved.allow(near.userPublicKey)
  const groups = await Promise.all(['Production', 'Staging', 'Game', 'Databases', 'Office'].map((name) => call('servers.group.save', { name })))
  const ids: Record<string, string> = {}
  const save = async (name: string, port: number, user: string, i: number): Promise<void> => {
    ids[name] = (await call('servers.save', { patch: { name, host: '127.0.0.1', port, user, auth: { by: 'password' }, groupId: groups[i % groups.length]!.id, position: i } })).id
  }
  for (const [i, name] of ['web-1', 'web-2', 'db-primary'].entries()) await save(name, near.port, near.user, i * 5)
  await save('replaced', moved.port, moved.user, 1)
  const kinds = ['app', 'cache', 'queue', 'game', 'build']
  for (let i = 0; i < 196; i++) await save(`${kinds[i % 5]}-${String(i).padStart(3, '0')}`, 2200 + i, 'deploy', 20 + i)
  run.check('200 servers', (await state()).servers.length === 200)
  await drawn(row(ids['web-1']!))
  await picture('02-classic-200')

  const found = await run.page<{ ms: number; rows: number }>(`(async () => {
    const field = document.querySelector('[data-servers-place] input');
    field.focus();
    const from = performance.now();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'queue-137');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    while (document.querySelectorAll('[data-server]').length !== 1) { if (performance.now() - from > 3000) break; await new Promise((r) => requestAnimationFrame(r)) }
    return { ms: Math.round(performance.now() - from), rows: document.querySelectorAll('[data-server]').length }
  })()`)
  run.check('finds one of 200 at once', found.rows === 1 && found.ms < 200, JSON.stringify(found))
  await picture('03-find')
  await run.page(`(() => { const field = document.querySelector('[data-servers-place] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ''); field.dispatchEvent(new Event('input', { bubbles: true })) })()`)

  await press(row(ids['web-1']!))
  await drawn(`document.querySelector('.xterm-screen')`)
  await sleep(1200)
  run.check('one press, one shell', (await open()).length === 1)
  const [shell] = await open()
  await run.send('Input.insertText', { text: 'uptime' })
  await run.key('Enter', 'Enter', 13)
  await sleep(500)
  await picture('04-classic-terminal')

  // out into a window of its own, and back
  await press(button('Open in a new window'))
  const w = await child()
  run.check('a window of its own', await run.until('its terminal', 15_000, () => w.eval<boolean>(`!!document.querySelector('.xterm-screen')`)))
  await w.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await sleep(700)
  await press(`document.querySelector('.xterm-screen')`, w)
  await w.send('Input.insertText', { text: 'echo in-its-own-window' })
  await sleep(500)
  run.check('it takes his typing, on the same shell', (await words(shell!.id)).includes('in-its-own-window') && (await open()).length === 1)
  const look = await w.eval<{ title: string; font: string; bg: string }>(`({ title: document.title, font: getComputedStyle(document.querySelector('h1')).fontFamily, bg: getComputedStyle(document.body.firstElementChild).backgroundColor })`)
  run.check('it is named by its terminal and wears the app', look.title === 'web-1' && !/^(Times|serif)/.test(look.font), JSON.stringify(look))
  await picture('05-window', w)
  await run.page(`window.api.debug.menuClick('split_right')`)
  run.check("the app's split key splits the window he is in", await run.until('two panes', 10_000, () => w.eval<boolean>(`document.querySelectorAll('[data-pane]').length === 2`)))
  await sleep(900)
  await picture('06-window-split', w)
  await run.page(`window.api.debug.menuClick('find')`)
  run.check('Find opens in it', await run.until('its field', 5_000, () => w.eval<boolean>(`!!document.querySelector('input[aria-label="Find in the terminal"]')`)))
  await run.page(`window.api.debug.menuClick('close_tab')`)
  run.check('Close takes one pane', await run.until('one pane', 5_000, () => w.eval<boolean>(`document.querySelectorAll('[data-pane]').length === 1`)))
  // its window goes with the press, and its socket with it: `childGone` says whether it took
  await press(button('Put back'), w).catch(() => false)
  run.check('put back, its window goes', await childGone())
  await drawn(`document.querySelector('[data-servers-place] .xterm-screen')`)
  await sleep(700)
  run.check('and the shell is the same one', (await words(shell!.id)).includes('in-its-own-window') && (await open()).some((t) => t.id === shell!.id))
  await picture('07-put-back')

  await press(button('Open in a new window'))
  const again = await child()
  await run.until('its terminal', 15_000, () => again.eval<boolean>(`!!document.querySelector('.xterm-screen')`))
  await again.eval('setTimeout(() => window.close(), 0)').catch(() => null)
  run.check('closed by him, its window goes', await childGone())
  await sleep(500)
  run.check('and the shell runs on', (await open()).some((t) => t.id === shell!.id))

  // a server that shows another key than it did, with a shell of his open on it
  const place = (text: string): string => `document.querySelector('[data-servers-place]').textContent.includes(${JSON.stringify(text)})`
  const theirs = async (): Promise<ServersState['terminals']> => (await state()).terminals.filter((t) => t.serverId === ids.replaced)
  await press(row(ids.replaced!))
  run.check('a shell is open under its first key', await run.until('its shell', 20_000, async () => (await theirs()).some((t) => t.state === 'open') && run.page<boolean>(`!!document.querySelector('[data-servers-place] .xterm-screen')`)))
  const first = moved.hostFingerprint
  const second = await moved.newHostKey()
  run.check('the open shell is told its connection is cut, by the service and on its screen', (await run.until('its end', 20_000, async () => { const all = await theirs(); return all.length === 1 && all[0]!.state === 'ended' && /dropped/.test(all[0]!.ended?.why ?? '') })) && (await drawn(place('dropped'))))
  await picture('08-cut')
  await run.page(`window.api.debug.menuClick('close_tab')`)
  await press(row(ids.replaced!))
  run.check('the tab asks about the changed key', await drawn(`document.querySelector('[data-servers-place] [role=alert]') && ${place('answered with a different key')}`))
  const now = await state()
  const kept = now.hostKeys.find((k) => k.serverId === ids.replaced)
  const live = now.live.find((l) => l.serverId === ids.replaced)
  run.check('the new connection is refused, and the first key alone is trusted', live?.state === 'failed' && live.error?.code === 'host-key-changed' && first !== second && kept?.trusted.fingerprint === first && kept.changed?.fingerprint === second, JSON.stringify({ live, kept }))
  run.check('and no shell of it lives, in the service or on the page', !(await theirs()).some((t) => t.state === 'open') && (await run.page<boolean>(`!document.querySelector('[data-servers-place] .xterm-screen')`)))
  await picture('08-changed-key')

  await press(row(ids['web-1']!))
  await sleep(700)
  await scheme(false)
  await picture('09-classic-dark')
  // the pane closed in the window runs on too: two shells, and the press opens neither a third nor the wrong one
  const back = async (): Promise<boolean> => (await drawn(`document.querySelector('[data-servers-place] .xterm-screen')`)) && (await shownShell()) === shell!.id && (await open()).filter((t) => t.serverId === ids['web-1']).length === 2
  run.check('a press on a server he left running shows that shell again', await back())
  await run.page('setTimeout(() => location.reload(), 0)')
  await sleep(2500)
  await settled()
  // Classic opens on its chats, whatever was open before
  await run.press('Servers', 'rail')
  run.check('a reload keeps his tabs, on the same shell', await back())

  // One Docket, after a restart
  await run.page(`localStorage.setItem('docket.oneDocket.enabled.v2', 'true')`)
  await run.quit()
  await run.start({ work: false, env })
  await run.until('the page', 30_000, () => run.page<boolean>(`!!document.querySelector('button')`))
  await sleep(1500)
  await settled()
  await size(1512, 944)
  await scheme(true)
  await sleep(1500)
  await picture('10-one-docket')
  await run.page(`window.api.debug.menuClick('open_servers')`)
  run.check("One Docket opens the page by the app's own menu", await drawn(`document.querySelector('[data-servers-place] ${LIST}')`))
  await press(row(ids['web-1']!))
  run.check('one press opens a shell there', await run.until('its shell', 20_000, async () => (await open()).length === 1 && run.page<boolean>(`!!document.querySelector('[data-servers-place] .xterm-screen')`)))
  await run.page(`window.api.debug.menuClick('split_right')`)
  await run.until('two shells', 20_000, async () => (await open()).length === 2)
  await sleep(1200)
  await picture('11-one-docket-page')
  await size(1920, 1080)
  await picture('12-one-docket-wide')
  await size(1024, 768)
  await picture('13-one-docket-small')
  await size(1440, 900)
  await scheme(false)
  await picture('14-one-docket-dark')
  await press(button('Open in a new window'))
  const last = await child()
  run.check('One Docket pops the pane he is in out, and the other stays', (await run.until('its shell', 15_000, () => last.eval<boolean>(`!!document.querySelector('.xterm-screen')`))) && (await run.page<boolean>(`document.querySelectorAll('[data-servers-place] .xterm-screen').length === 1`)))
  await sleep(700)
  await picture('15-one-docket-window-dark', last)
  await press(button('Put back'), last).catch(() => false)
  run.check('and back', (await childGone()) && (await open()).length === 2)
}

main().then(
  () => run.finish(),
  (err: unknown) => run.finish(err)
)
