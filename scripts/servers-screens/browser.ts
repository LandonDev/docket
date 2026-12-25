/**
 * Docket's own browser on two servers' web apps, for scripts/e2e-servers-web.ts: Electron with the jar and the fence of
 * src/main/server/browser/session.ts, and no window of the app. It opens both apps as pages of one thread, then has the
 * first page try for everything it must not reach. Prints one JSON line: what each try came to.
 */
import { writeFileSync } from 'node:fs'
import { app, WebContentsView, BaseWindow } from 'electron'
import { jarPartition, Jars, pagePreferences } from '../../src/main/server/browser/session'

/** `docket`: a port of this computer that is no web app, standing for Docket's own and a dev server's. */
const given = JSON.parse(process.env.SERVERS_WEB!) as { first: string; second: string; docket: number; shot: string | null; data: string }
const [first, second] = [new URL(given.first), new URL(given.second)]
app.setPath('userData', given.data)
const said: Record<string, unknown> = {}

async function main(): Promise<void> {
  await app.whenReady()
  const refused: string[] = []
  const sites = new Map([first, second].map((u) => [Number(u.port), u.hostname]))
  const jars = new Jars({ server: (_thread, port) => (sites.has(port) || port === given.docket ? '127.0.0.1' : null), site: (port) => sites.get(port) ?? null, own: () => false, download: (_o, _i, cancel) => cancel(), request: () => {}, refused: (_o, url) => void refused.push(url) })
  const partition = jarPartition('code:proof')
  const { ses } = await jars.jar(partition)
  const window = new BaseWindow({ width: 900, height: 560, show: true })
  const page = async (pageId: string, url: string) => {
    const view = new WebContentsView({ webPreferences: pagePreferences(ses) })
    window.contentView.addChildView(view)
    view.setBounds({ x: 0, y: 0, width: 900, height: 560 })
    said[`${pageId} held`] = jars.adopt(partition, view.webContents, { threadId: 't1', pageId, ownerDrives: () => false }, { popup: () => {}, refused: (to) => void refused.push(to), chooser: () => {} })
    await view.webContents.loadURL(url)
    return view.webContents
  }
  const run = <T>(wc: Electron.WebContents, code: string): Promise<T> => wc.executeJavaScript(`(async () => ${code})()`) as Promise<T>
  const a = await page('first', given.first)
  for (let i = 0; i < 60 && !(await run<string>(a, 'document.body.innerText')).includes('heard hello'); i++) await new Promise((r) => setTimeout(r, 100))
  said.text = await run(a, 'document.body.innerText')
  if (given.shot) writeFileSync(given.shot, (await a.capturePage()).toPNG())
  const b = await page('second', given.second)
  said.cookies = [await run(a, 'document.cookie'), await run(b, 'document.cookie')]
  // everything a preload of Docket's puts on a window, and Node
  said.bridge = await run(a, `['api', 'aliax', 'capture', 'aim', 'tcBrowser', 'electron', 'ipcRenderer', 'require', 'process', 'module', ...Object.keys(window).filter((k) => /^(tc|docket|__docket|__app)/i.test(k))].filter((k) => typeof window[k] !== 'undefined')`)
  const tries = (origin: string): string => `Promise.all([
    fetch('${origin}/taken', { mode: 'no-cors', credentials: 'include' }).then(() => 'answered', () => 'refused'),
    new Promise((r) => { const s = new WebSocket('${origin.replace('http', 'ws')}/live'); s.onopen = () => r('answered'); s.onerror = () => r('refused') }),
    new Promise((r) => { const i = new Image(); i.onload = i.onerror = () => r('done'); i.src = '${origin}/taken.png' }),
    new Promise((r) => { const f = document.createElement('iframe'); f.onload = () => r('done'); f.src = '${origin}/framed'; document.body.append(f); setTimeout(() => r('done'), 1500) })
  ]).then((all) => all.slice(0, 2))`
  said.own = await run(a, tries(first.origin))
  said.other = await run(a, tries(second.origin))
  said.otherByNumber = await run(a, tries(`http://127.0.0.1:${second.port}`))
  said.docket = await run(a, tries(`http://127.0.0.1:${given.docket}`))
  await run(a, `void (location.href = '${second.origin}/moved')`)
  await new Promise((r) => setTimeout(r, 800))
  said.stays = a.getURL()
  // by a name two servers would share, it does not load at all
  said.shared = await a.loadURL(`http://localhost:${first.port}/`).then(() => 'loaded', () => 'refused')
  said.refused = refused.length
  process.stdout.write(`\nSAID ${JSON.stringify(said)}\n`)
}
void main()
  .catch((err) => process.stdout.write(`\nSAID ${JSON.stringify({ ...said, error: String(err) })}\n`))
  .finally(() => app.exit())
