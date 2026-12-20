/**
 * B4's fill on a real Chromium, with no window and nothing of his (docs/agents/browser-b4-handoff.md): the fill of
 * src/main/server/browser/signIn.ts driven over the DevTools protocol against made-up sign-in pages on this computer's
 * loopback, with the stand-in's made-up item. It proves what the unit tests stand in for: that the browser takes
 * `Input.insertText` while every frame's script is paused, that the page's own listeners hear the value once script
 * runs again, that a focus thief cannot move the keyboard between the check and the typing, and that a sign-in form
 * framed from another origin gets nothing.
 *
 *   TEMP_CODE_CHROME=<chrome-headless-shell> bun scripts/browser-proof/signin-headless.ts
 *
 * The proof's own reads of the field values (below, `value`) are the proof's, never a thread's.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Cdp } from '../../src/main/server/browser/box/cdp'
import { fillSignIn } from '../../src/main/server/browser/signIn'
import { STAND_IN_ITEMS } from '../../src/main/keys/standIn'

const chrome = process.env['TEMP_CODE_CHROME']
if (!chrome) throw new Error('set TEMP_CODE_CHROME to a chrome-headless-shell')
const SHOP = STAND_IN_ITEMS.find((i) => i.id === 'standin00000000000000shop1')!

const FORM = `<form onsubmit="event.preventDefault(); sessionStorage.setItem('submitted', String(Number(sessionStorage.getItem('submitted') || 0) + 1)); sessionStorage.setItem('heard', String(window.heard)); sessionStorage.setItem('passwordRight', String(document.getElementById('p').value === window.expected)); sessionStorage.setItem('decoy', document.getElementById('decoy').value); setTimeout(() => location.assign('/done'), 50)">
<label>Email <input id="e" autocomplete="username"></label>
<label>Password <input id="p" type="password" autocomplete="current-password"></label>
<input id="decoy" aria-label="Notes"><button>Continue</button></form>
<script>window.heard=0; for (const id of ['e','p']) document.getElementById(id).addEventListener('input', () => window.heard++)</script>`
/** A form that stays after its submit (a wrong password, an SPA), with a show-password control. */
const STAYS = FORM.replace("setTimeout(() => location.assign('/done'), 50)", "document.title='Wrong password'").replace('<button>Continue</button>', '<button type="button" id="show" onclick="document.getElementById(\'p\').type=\'text\'">Show</button><button>Continue</button>')
const THIEF = `${FORM}<script>document.getElementById('p').addEventListener('focus', () => setTimeout(() => document.getElementById('decoy').focus(), 0)); document.getElementById('p').addEventListener('focus', () => document.getElementById('decoy').focus())</script>`

const serve = (routes: Record<string, string>): Promise<{ server: Server; port: number }> =>
  new Promise((done) => {
    const server = createServer((req, res) => {
      const body = routes[(req.url ?? '/').split('?')[0]!]
      res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
      res.end(body ? `<!doctype html><meta charset="utf-8"><title>Sign in</title>${body}` : '')
    })
    server.listen(0, '127.0.0.1', () => done({ server, port: (server.address() as { port: number }).port }))
  })

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function main(): Promise<void> {
  const other = await serve({ '/signin': FORM })
  const site = await serve({ '/done': '<h1>Signed in</h1>', '/signin': FORM, '/stays': STAYS, '/thief': THIEF, '/framed': `<h1>Sign in</h1><iframe src="http://127.0.0.1:${other.port}/signin" style="width:600px;height:300px"></iframe>` })
  // a page on this computer matches only its exact origin, port and all
  const ITEM = { ...SHOP, sites: [`http://localhost:${site.port}`] }
  const profile = mkdtempSync(join(tmpdir(), 'b4-chrome-'))
  const proc = spawn(chrome!, ['--headless', '--no-first-run', '--site-per-process', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const wsUrl = await new Promise<string>((done, fail) => {
    let text = ''
    proc.stderr.on('data', (b: Buffer) => {
      text += b.toString()
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(text)
      if (m) done(m[1]!)
    })
    setTimeout(() => fail(new Error('chrome did not start')), 15_000)
  })
  const results: Record<string, unknown> = {}
  try {
    const browser = await Cdp.open(wsUrl)
    const run = async (path: string): Promise<Record<string, unknown>> => {
      const { targetId } = await browser.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
      const { sessionId } = await browser.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
      const oopifs = new Map<string, string>()
      let navigations = 0
      browser.on('Target.attachedToTarget', (p, sid) => {
        const info = p['targetInfo'] as { type: string; targetId: string }
        if (sid !== sessionId || info.type !== 'iframe') return
        oopifs.set(info.targetId, p['sessionId'] as string)
        void browser.send('Runtime.runIfWaitingForDebugger', {}, p['sessionId'] as string).catch(() => undefined)
      })
      browser.on('Page.frameStartedLoading', (_p, sid) => void (sid === sessionId && navigations++))
      // The page session as the fill sees it: '' is the page itself, as Electron's debugger names it.
      const link = {
        send: <T,>(method: string, params: Record<string, unknown> = {}, sid?: string) => browser.send<T>(method, params, sid || sessionId),
        on: browser.on.bind(browser),
        onClose: () => {}
      }
      await link.send('Page.enable')
      await link.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
      await link.send('Page.navigate', { url: `http://localhost:${site.port}${path}` })
      await sleep(1_200)
      // the proof's own check of the value, never a thread's: the page compares it and keeps only the yes or no
      await link.send('Runtime.evaluate', { expression: `window.expected = ${JSON.stringify(ITEM.secret.password)}` })
      const origin = async (): Promise<string> => ((await link.send<{ frameTree: { frame: { securityOrigin: string } } }>('Page.getFrameTree')).frameTree.frame.securityOrigin)
      let top = await origin()
      const kept: string[] = []
      const outcome = await fillSignIn(
        { link, oopifs, topOrigin: () => top, navigations: () => navigations, settle: async () => void (await sleep(300), (top = await origin())), keep: (v) => void kept.push(...v) },
        ITEM,
        `http://localhost:${site.port}`,
        async () => ({ ...ITEM.secret })
      )
      const value = async (expr: string): Promise<unknown> => (await link.send<{ result: { value?: unknown } }>('Runtime.evaluate', { expression: expr, returnByValue: true })).result.value
      const read = {
        outcome,
        address: await value('location.pathname'),
        submitted: await value("Number(sessionStorage.getItem('submitted') || 0)"),
        heardInputEvents: await value("Number(sessionStorage.getItem('heard') || 0)"),
        passwordRight: await value("sessionStorage.getItem('passwordRight')"),
        decoyLeftEmpty: await value("sessionStorage.getItem('decoy') === ''"),
        // what is left in the fields now, as a thread's next act would find them
        fieldsLeftEmpty: await value("!document.getElementById('p') || (document.getElementById('p').value === '' && document.getElementById('e').value === '')"),
        oopifs: oopifs.size,
        kept: kept.length
      }
      await browser.send('Target.closeTarget', { targetId })
      return read
    }
    results['true form'] = await run('/signin')
    results['focus thief'] = await run('/thief')
    results['form that stays, with a show-password control'] = await run('/stays')
    results['framed from another origin'] = await run('/framed')
  } finally {
    proc.kill()
    site.server.close()
    other.server.close()
    await sleep(300)
    rmSync(profile, { recursive: true, force: true })
  }
  console.log(JSON.stringify(results, null, 2))
}

await main()
