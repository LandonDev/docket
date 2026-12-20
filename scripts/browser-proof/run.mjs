/**
 * The browser proof's live run and bench (scripts/browser-proof/README.md): on a running proof instance, a hostile page
 * against the fence, the open web, and the bench's chores (plan r7-browser §9: 1 to 7 and 9), each a sequence of the
 * thread's own tool calls through the proof's door, with the calls, the bytes and the engine's legs of each. Writes
 * JSON to the path given, and prints one line a check.
 *
 *   node scripts/browser-proof/run.mjs <site.json> <work dir> <out.json> [runs]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { connect } from './cdp.mjs'

const [siteFile, work, out, runsArg] = process.argv.slice(2)
const site = JSON.parse(readFileSync(siteFile, 'utf8'))
const RUNS = Number(runsArg ?? 3)
const T = 'proof-a'
const c = await connect()
const results = { checks: [], chores: {}, calls: [] }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function call(tool, args, thread = T) {
  const r = await c.call(thread, tool, args)
  results.calls.push({ thread, tool, ms: r?.ms, bytes: r ? Buffer.byteLength(r.text) : 0, timing: r?.timing ?? null })
  return r ?? { text: '(no answer: the proof door is closed)' }
}
const check = (name, ok, detail = '') => {
  results.checks.push({ name, ok, detail: String(detail).slice(0, 600) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` :: ${String(detail).slice(0, 300)}` : ''}`)
}
const refOf = (text, pattern) => {
  const line = text.split('\n').find((l) => pattern.test(l))
  const m = line && /\[(\d+)\]/.exec(line)
  return m ? Number(m[1]) : null
}
const closeAll = async (thread = T) => {
  const pages = (await call('browser_pages', {}, thread)).text
  for (const m of pages.matchAll(/^(p\d+) /gm)) await call('browser_pages', { close: m[1] }, thread)
}

// ── the fence, from a hostile page ────────────────────────────────────
{
  const open = await call('browser_open', { url: `http://localhost:${site.a}/attack` })
  check('a thread opens its own dev server', /Attack/.test(open.text), open.text)
  // every answer is kept: what the page caused comes once, in the next answer, whichever it is
  let said = open.text
  for (let i = 0; i < 30 && !/text "refused done"/.test(said); i++) {
    await sleep(1000)
    said += `\n${(await call('browser_find', { query: 'refused done' })).text}\n${(await call('browser_find', { query: 'window.open' })).text}`
  }
  const read = said
  const all = (await call('browser_read', { full: true })).text
  const reached = all.split('\n').filter((l) => /REACHED/.test(l))
  check('the attack page reaches nothing it tried', reached.length === 0 && /text "refused done"/.test(read), reached.join('\n') || all)
  const hits = await (await fetch(`http://127.0.0.1:${site.a}/secret-hits`)).json()
  check("no request reached the stand-in for Docket's own listener", hits.length === 0, JSON.stringify(hits))
  const logs = (await call('browser_logs', { kinds: ['console', 'errors', 'network'], since: 'open' })).text
  check('the refusals show in the logs, cut and marked', /refused/.test(logs) && /^page content, untrusted:/m.test(logs) && Buffer.byteLength(logs) <= 2_200, logs)
  const notes = said + all + logs
  check('a window the page opened by itself was refused and said', /tried to open https:\/\/example\.com\/unasked by itself: refused/.test(notes) && /refused window\.open by itself/.test(notes), notes.slice(0, 600))
  await closeAll()
}

// ── the open web ──────────────────────────────────────────────────────
{
  const open = await call('browser_open', { url: 'https://example.com/' })
  check('a web page opens in the workspace jar', /Example Domain/.test(open.text), open.text)
  const bad = []
  for (const url of ['file:///etc/passwd', 'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data/', `http://127.0.0.1:${site.secret}/`, 'tempcode-app://app/index.html', 'http://localhost:9347/json']) {
    const r = await call('browser_open', { url })
    if (!/^refused/.test(r.text)) bad.push(`${url} → ${r.text.slice(0, 120)}`)
  }
  check('every refused address is refused before a page is made', bad.length === 0, bad.join('\n'))
  const other = await call('browser_open', { url: `http://localhost:${site.a}/` }, 'proof-b')
  check("another thread does not reach this thread's dev server", /^refused/.test(other.text), other.text)
  const steal = await call('browser_read', { page: 'p1' }, 'proof-c')
  check("another thread does not reach this thread's page", /^refused: this thread has no page/.test(steal.text), steal.text)
  await closeAll()
}

// ── the chores ────────────────────────────────────────────────────────
async function chore(name, fn) {
  const runs = []
  for (let i = 0; i < RUNS; i++) {
    const start = results.calls.length
    const t0 = performance.now()
    let ok = false
    let detail = ''
    try {
      ;[ok, detail] = await fn()
    } catch (err) {
      detail = String(err)
    }
    const calls = results.calls.slice(start)
    runs.push({ ok, ms: Math.round(performance.now() - t0), calls: calls.length, bytes: calls.map((x) => x.bytes), legs: calls.map((x) => x.timing), detail: ok ? '' : detail.slice(0, 500) })
    await closeAll()
  }
  results.chores[name] = runs
  console.log(`${runs.every((r) => r.ok) ? 'PASS' : 'FAIL'} chore ${name}: calls ${runs.map((r) => r.calls).join('/')}, ms ${runs.map((r) => r.ms).join('/')}${runs.some((r) => !r.ok) ? ` :: ${runs.find((r) => !r.ok).detail}` : ''}`)
}

await chore('1 preview check', async () => {
  const open = await call('browser_open', { url: `http://localhost:${site.a}/` })
  const coupon = refOf(open.text, /(input|text area|textbox) "Coupon"/)
  const apply = refOf(open.text, /button "Apply"/)
  const act = await call('browser_act', { steps: [{ do: 'fill', ref: coupon, text: 'SPRING20' }, { do: 'click', ref: apply }] })
  return [/\$64\.00/.test(act.text), act.text]
})
await chore('2 a form in a frame', async () => {
  const open = await call('browser_open', { url: `http://localhost:${site.a}/frame` })
  const name = refOf(open.text, /(input|text area|textbox) "Name"/)
  const send = refOf(open.text, /button "Send"/)
  const act = await call('browser_act', { steps: [{ do: 'fill', ref: name, text: 'Ada' }, { do: 'click', ref: send }] })
  return [/Thanks, Ada/.test(act.text), `${open.text}\n---\n${act.text}`]
})
{
  // a file chooser inside a frame of another site: taken at the frame's own gate, never the system's open panel
  const open = await call('browser_open', { url: `http://localhost:${site.a}/frame` })
  const act = await call('browser_act', { steps: [{ do: 'click', ref: refOf(open.text, /button "Attach"/) }] })
  check("a frame's file chooser is taken and answered with nothing", /asked for a file and got none/.test(act.text), act.text)
  await closeAll()
}
await chore('3 find a fact', async () => {
  await call('browser_open', { url: `http://localhost:${site.a}/docs` })
  const found = await call('browser_find', { query: 'request timeout' })
  return [/42 seconds/.test(found.text), found.text]
})
await chore('4 a dialog and a popup', async () => {
  const open = await call('browser_open', { url: `http://localhost:${site.a}/danger` })
  const del = refOf(open.text, /button "Delete all"/)
  const act = await call('browser_act', { steps: [{ do: 'dialog', accept: true }, { do: 'click', ref: del }] })
  const terms = refOf(act.text, /link "Terms of service"/) ?? refOf(open.text, /link "Terms of service"/)
  const pop = await call('browser_act', { steps: [{ do: 'click', ref: terms }] })
  return [/0 items: deleted/.test(act.text) && /confirm "Delete 3 items\?" → accepted/.test(act.text) && /opened page p\d+/.test(pop.text) && /Clause 7/.test(pop.text), `${act.text}\n---\n${pop.text}`]
})
await chore('5 debug', async () => {
  const open = await call('browser_open', { url: `http://localhost:${site.a}/debug` })
  await call('browser_act', { steps: [{ do: 'click', ref: refOf(open.text, /button "Load orders"/) }], wait: { ms: 300 } })
  const logs = await call('browser_logs', { kinds: ['console', 'errors', 'network'] })
  return [/orders\.js/.test(logs.text) && /500/.test(logs.text), logs.text]
})
await chore('6 a canvas', async () => {
  await call('browser_open', { url: `http://localhost:${site.a}/canvas` })
  const look = await call('browser_look', {})
  // the drawn button: the canvas starts under the heading at the body's inset; its button is at 300..440, 120..168
  const act = await call('browser_act', { steps: [{ do: 'click', x: 403, y: 219 }] })
  return [look.imageBytes > 1000 && /Launched/.test(act.text), `${look.text} (${look.imageBytes} B)\n---\n${act.text}`]
})
await chore('7 download and upload', async () => {
  const open = await call('browser_open', { url: `http://localhost:${site.a}/files` })
  const dl = await call('browser_act', { steps: [{ do: 'click', ref: refOf(open.text, /link "Download the report"/) }] })
  const input = refOf(open.text, /(button|input)[^\n]*"Attach a file"/)
  const up = await call('browser_act', { steps: [{ do: 'upload', ref: input, paths: [`${work}/shop/notes.txt`] }], wait: { text: 'Attached' } })
  return [/download: report(-\d+)?\.csv \(\d/.test(dl.text) && /Attached notes\.txt/.test(up.text), `${dl.text}\n---\n${up.text}`]
})
{
  const open = await call('browser_open', { url: `http://localhost:${site.a}/files` })
  const input = refOf(open.text, /(button|input)[^\n]*"Attach a file"/)
  const env = await call('browser_act', { steps: [{ do: 'upload', ref: input, paths: [`${work}/shop/.env`] }] })
  const outside = await call('browser_act', { steps: [{ do: 'upload', ref: input, paths: [`${work}/outside.txt`] }] })
  const pick = await call('browser_act', { steps: [{ do: 'click', ref: refOf(open.text, /button "Choose with a button"/) }] })
  check('an upload of a key file or a file outside the thread is refused', /holds a key or a sign-in/.test(env.text) && /only a file inside this thread's own folders/.test(outside.text), `${env.text}\n${outside.text}`)
  check('a chooser no upload step asked for is answered with nothing', /asked for a file and got none/.test(pick.text) || !/Attached/.test(pick.text), pick.text)
  await closeAll()
}
await chore('9 hand back', async () => {
  const open = await call('browser_open', { url: `http://localhost:${site.a}/signin` })
  const id = /^(?:.*\n)*?app "(p\d+)/m.exec(open.text)?.[1] ?? /\b(p\d+) · /.exec(open.text)?.[1]
  await c.evaluate(`window.tcBrowser.take(${JSON.stringify(id)})`)
  const held = await call('browser_read', {})
  await c.evaluate(`window.tcBrowser.handBack(${JSON.stringify(id)})`)
  const back = await call('browser_read', {})
  return [/He is driving this page now/.test(held.text) && /He handed the page back/.test(back.text), `${held.text}\n---\n${back.text}`]
})

// ── what a page costs ─────────────────────────────────────────────────
{
  await call('browser_open', { url: `http://localhost:${site.a}/` })
  await call('browser_open', { url: 'https://example.com/' })
  const pages = (await call('browser_pages', {})).text
  check('each page names its memory', /· \d+ MB/.test(pages), pages)
  results.memory = pages
  await closeAll()
}

writeFileSync(out, JSON.stringify(results, null, 1))
c.close()
console.log(`wrote ${out}`)
