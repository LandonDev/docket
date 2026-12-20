// Tiny CDP driver: `bun cdp.ts page|main '<expression>'` evaluates in the window's page (9241) or in main (9242) and
// prints the JSON value. `bun cdp.ts shot <file>` saves the window page's own picture (no native view in it).
const [kind, arg] = process.argv.slice(2)
const port = kind === 'main' ? 9242 : 9241
const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[]
const target = kind === 'main' ? list[0] : list.find((t) => t.type === 'page' && /5191|tempcode-app/.test(t.url))
if (!target) throw new Error(`no target on ${port}: ${JSON.stringify(list.map((t) => [t.type, t.url]))}`)
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let id = 0
const send = (method: string, params: object = {}): Promise<any> =>
  new Promise((resolve) => {
    const mine = ++id
    const hear = (ev: MessageEvent): void => {
      const m = JSON.parse(String(ev.data))
      if (m.id !== mine) return
      ws.removeEventListener('message', hear)
      resolve(m.result ?? m.error)
    }
    ws.addEventListener('message', hear)
    ws.send(JSON.stringify({ id: mine, method, params }))
  })
if (kind === 'shot') {
  const r = await send('Page.captureScreenshot', { format: 'png' })
  await Bun.write(arg!, Buffer.from(r.data, 'base64'))
  console.log(`saved ${arg}`)
} else {
  const r = await send('Runtime.evaluate', { expression: arg, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true })
  console.log(JSON.stringify(r.exceptionDetails ? { error: r.exceptionDetails.exception?.description ?? r.exceptionDetails.text } : r.result?.value))
}
ws.close()
process.exit(0)
