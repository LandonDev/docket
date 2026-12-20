/**
 * The browser proof's hands (scripts/browser-proof/README.md): the proof instance's own window, driven over its
 * DevTools port. `evaluate` runs in the window's page; `call` asks the thread's side of the browser tools through the
 * proof's door (src/main/browserViews.ts, an isolated dev instance started with TEMP_CODE_BROWSER_PROOF=1); `shot`
 * takes the whole window, views and all, as the screen shows it.
 *
 *   node scripts/browser-proof/cdp.mjs eval '<js>' | main '<js in main>' | call <thread> <tool> '<json>' | shot <file.png> | targets
 */
import { writeFileSync } from 'node:fs'

const PORT = Number(process.env.PROOF_PORT ?? 9347)
const INSPECT = Number(process.env.PROOF_INSPECT_PORT ?? 9348)

export async function targets(port = PORT) {
  return (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
}

/** The window's own page, or with `main` the main process through its inspector. */
export async function connect(pick = (t) => t.type === 'page' && /localhost:\d+\/?$|tempcode-app:/.test(t.url), port = PORT) {
  const target = (await targets(port)).find(pick)
  if (!target) throw new Error('no such target on the proof instance')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((done, fail) => {
    ws.onopen = done
    ws.onerror = () => fail(new Error('the DevTools socket did not open'))
  })
  let next = 1
  const waiting = new Map()
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    const w = waiting.get(msg.id)
    if (!w) return
    waiting.delete(msg.id)
    if (msg.error) w.fail(new Error(msg.error.message))
    else w.done(msg.result)
  }
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = next++
      waiting.set(id, { done, fail })
      ws.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  return {
    send,
    evaluate,
    call: (thread, tool, args = {}) => evaluate(`window.electron.ipcRenderer.invoke('browser-view:proof', ${JSON.stringify(thread)}, ${JSON.stringify(tool)}, ${JSON.stringify(args)})`),
    close: () => ws.close()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, ...rest] = process.argv.slice(2)
  if (cmd === 'targets') {
    for (const t of await targets()) console.log(t.type, t.url.slice(0, 100), '|', t.title.slice(0, 60))
  } else {
    const c = cmd === 'main' ? await connect(() => true, INSPECT) : await connect()
    if (cmd === 'eval' || cmd === 'main') console.log(JSON.stringify(await c.evaluate(rest[0]), null, 1))
    else if (cmd === 'call') {
      const r = await c.call(rest[0], rest[1], JSON.parse(rest[2] ?? '{}'))
      console.log(r?.text ?? r)
      if (r) console.error(JSON.stringify({ ms: r.ms, timing: r.timing, imageBytes: r.imageBytes }))
    } else if (cmd === 'shot') {
      const r = await c.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(rest[0], Buffer.from(r.data, 'base64'))
      console.log(rest[0])
    }
    c.close()
  }
}
