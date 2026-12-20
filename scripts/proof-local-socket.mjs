// Proof of plan slice A1 (the local socket presses only once it proves him) on an isolated real instance, its window up
// with CDP: node 22, from the checkout root. Usage: node scripts/proof-local-socket.mjs <dir> <debugPort> <remotePort> <label>
// <dir> holds data/ and owner.key (the copy launched with TEMP_CODE_OWNER_KEY=$(cat owner.key)); prints one
// line per check and writes <dir>/proof-<label>.json. Never run it against his own data.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const [dir, debugPort, remotePort, label] = process.argv.slice(2)
const ownerKey = readFileSync(dir + '/owner.key', 'utf8').trim()
const NOT_HIS = "is the owner's own press"
const rows = []
const say = (who, what, result) => {
  rows.push({ who, what, result })
  console.log(`${who.padEnd(11)} ${what.padEnd(26)} ${result}`)
}
const verdict = (f) => (f.timeout ? 'past the door (no answer in 8 s)' : f.ok ? 'answered' : String(f.error).includes(NOT_HIS) ? 'REFUSED AT THE DOOR' : 'past the door: ' + String(f.error).slice(0, 90))
const refusal = (f) => (f.ok ? 'ANSWERED' : String(f.error).includes(NOT_HIS) ? 'refused at the door' : f.timeout ? 'NO ANSWER' : 'refused: ' + String(f.error).slice(0, 90))

function socket(url, first) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    let n = 0
    const pending = new Map()
    ws.onerror = () => reject(Error('socket error ' + url.replace(/ticket=.*/, 'ticket=…')))
    ws.onmessage = (e) => {
      const f = JSON.parse(String(e.data))
      if (f.push === 'hello') {
        if (first) ws.send(first)
        resolve({ ask, close: () => ws.close() })
      } else if (f.id && pending.has(f.id)) {
        pending.get(f.id)(f)
        pending.delete(f.id)
      }
    }
    function ask(method, params = {}) {
      const id = 'p' + ++n
      return new Promise((res) => {
        pending.set(id, res)
        ws.send(JSON.stringify({ id, method, params }))
        setTimeout(() => {
          if (pending.delete(id)) res({ timeout: true })
        }, 8000)
      })
    }
  })
}

// The window, over CDP: its own link (`__docket.registry.primary()`), which said the secret it got over IPC.
const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()
// The main window's page: never the capture window's or a devtools page.
const page = targets.find((t) => t.type === 'page' && /^(tempcode-app|http):/.test(t.url) && /\/index\.html/.test(t.url))
const cdp = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => (cdp.onopen = r))
let cid = 0
const evaluate = (expression) =>
  new Promise((resolve) => {
    const id = ++cid
    cdp.addEventListener('message', function on(e) {
      const f = JSON.parse(String(e.data))
      if (f.id !== id) return
      cdp.removeEventListener('message', on)
      resolve(f.result?.result?.value ?? f.result?.exceptionDetails?.exception?.description)
    })
    cdp.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  })
// The local socket's port: a headless host publishes it in server.json; a host with a window gives it to the window alone.
const port = existsSync(dir + '/data/server.json') ? JSON.parse(readFileSync(dir + '/data/server.json', 'utf8')).port : await evaluate('window.api.getServerPort()')
const windowAsk = async (method, params) =>
  JSON.parse(
    await evaluate(
      `__docket.registry.primary().request(${JSON.stringify(method)}, ${JSON.stringify(params)}).then(r => JSON.stringify({ ok: true, result: r }), e => JSON.stringify({ ok: false, error: String(e && e.message || e) }))`
    )
  )

const root = await evaluate("(JSON.parse(localStorage.getItem('docket.layout.launch') || 'null')?.current) ? 'One Docket' : 'Classic'")
say('window', 'root', root)
say('window', 'getWindowSecret() over IPC', await evaluate("window.api.getWindowSecret().then(s => typeof s === 'string' && s.length > 20 ? 'a string of ' + s.length : String(s))"))

// His presses from the window: a thread made and a message sent (stamped his), an approval, Away, Outbox decide, settings.
const proj = dir + '/proj'
const made = await windowAsk('session.create', { cwd: proj, title: 'Proof thread ' + label })
say('window', 'session.create', made.ok ? 'answered' : verdict(made))
const sid = made.result?.id
if (sid) {
  say('window', 'session.send', verdict(await windowAsk('session.send', { sessionId: sid, text: 'A message from his window' })))
  await new Promise((r) => setTimeout(r, 1500))
  const events = await windowAsk('session.events', { sessionId: sid, afterSeq: 0 })
  const mine = (events.result?.rows ?? events.result ?? []).find?.((row) => row.event?.type === 'user-text' && row.event.text === 'A message from his window')
  say('window', 'its message stamped', mine ? JSON.stringify(mine.event.by) : 'NOT FOUND ' + JSON.stringify(events).slice(0, 120))
  say('window', 'session.approve', verdict(await windowAsk('session.approve', { sessionId: sid, requestId: 'no-card', allow: true })))
  say('window', 'session.answer', verdict(await windowAsk('session.answer', { sessionId: sid, requestId: 'no-card', answers: [['yes']] })))
  say('window', 'session.setThreadRules', verdict(await windowAsk('session.setThreadRules', { sessionId: sid, threadRules: null })))
}
say('window', 'away.set', verdict(await windowAsk('away.set', { enabled: false })))
say('window', 'work.set (settings)', verdict(await windowAsk('work.set', { enabled: true })))
say('window', 'work.outbox.decide', verdict(await windowAsk('work.outbox.decide', { items: [{ ref: { at: 'host', id: 'no-such-item' }, do: 'discard' }] })))
say('window', 'userServers.set', verdict(await windowAsk('userServers.set', { name: 'no-such-server', rule: [] })))

// A phone key, made by his window as Settings does, pressing through the remote listener.
const key = await windowAsk('remote.keys.create', { name: 'Proof phone', audience: 'client', caps: ['read', 'operate', 'approve'], client: 'phone' })
say('window', 'remote.keys.create (phone)', key.ok ? 'answered' : verdict(key))
if (key.ok) {
  const t = await (await fetch(`http://127.0.0.1:${remotePort}/api/ticket`, { method: 'POST', headers: { authorization: `Bearer ${key.result.token}` } })).json()
  const phone = await socket(`ws://127.0.0.1:${remotePort}/ws?ticket=${t.ticket}`)
  if (sid) say('phone key', 'session.answer', verdict(await phone.ask('session.answer', { sessionId: sid, requestId: 'no-card', answers: [['yes']] })))
  say('phone key', 'away.set', verdict(await phone.ask('away.set', { enabled: false })))
  say('phone key', 'work.outbox.decide', verdict(await phone.ask('work.outbox.decide', { items: [{ ref: { at: 'host', id: 'no-such-item' }, do: 'discard' }] })))
  phone.close()
}

// A script on the bare local socket: every press refused; reads answer.
const bare = await socket(`ws://127.0.0.1:${port}/`)
for (const [m, p] of [
  ['away.set', { enabled: false }],
  ['session.answer', { sessionId: sid ?? 's', requestId: 'r', answers: [['just go']] }],
  ['session.approve', { sessionId: sid ?? 's', requestId: 'r', allow: true }],
  ['work.outbox.decide', { items: [{ ref: { at: 'host', id: 'no-such-item' }, do: 'discard' }] }],
  ['work.links.set', { workspaceId: 'w', links: [] }],
  ['batch.setRules', { masterId: sid ?? 'm', rules: {} }],
  ['userServers.set', { name: 'x', rule: 'off' }],
  ['remote.keys.create', { name: 'shell', audience: 'client', caps: ['read', 'operate', 'approve'] }]
])
  say('bare', m, refusal(await bare.ask(m, p)))
say('bare', 'session.list (a read)', (await bare.ask('session.list')).ok ? 'answered' : 'REFUSED')
// A read-only key the bare socket may make presses nothing.
const reader = await bare.ask('remote.keys.create', { name: 'shell-reader', audience: 'client', caps: ['read'] })
if (reader.ok) {
  const t = await (await fetch(`http://127.0.0.1:${remotePort}/api/ticket`, { method: 'POST', headers: { authorization: `Bearer ${reader.result.token}` } })).json()
  const r = await socket(`ws://127.0.0.1:${remotePort}/ws?ticket=${t.ticket}`)
  say("bare's key", 'away.set', refusal(await r.ask('away.set', { enabled: false })))
  if (sid) say("bare's key", 'session.answer', refusal(await r.ask('session.answer', { sessionId: sid, requestId: 'r', answers: [['go']] })))
  r.close()
}
const wrong = await socket(`ws://127.0.0.1:${port}/`, '#owner not-the-key-000000000000')
say('wrong key', 'away.set', refusal(await wrong.ask('away.set', { enabled: false })))

// The copy's owner key, and the proof kit's own client, which says it.
const owner = await socket(`ws://127.0.0.1:${port}/`, '#owner ' + ownerKey)
say('owner key', 'away.set', verdict(await owner.ask('away.set', { enabled: false })))
say('owner key', 'work.outbox.decide', verdict(await owner.ask('work.outbox.decide', { items: [{ ref: { at: 'host', id: 'no-such-item' }, do: 'discard' }] })))
// The proof kit's own client reads the copy's server.json: a headless copy's (the box) alone.
if (existsSync(dir + '/data/server.json')) {
  const { client } = await import(process.cwd() + '/scripts/one-docket-proof/pair.mjs')
  const kit = client(dir)
  try {
    await kit('away.set', { enabled: false })
    say('kit client', 'away.set', 'answered')
  } catch (e) {
    say('kit client', 'away.set', e.message.includes(NOT_HIS) ? 'REFUSED AT THE DOOR' : 'past the door: ' + e.message.slice(0, 90))
  }
} else say('kit client', 'away.set', 'not run: no server.json (a window host); the kit runs on the box')
say('doctor', 'operatorDoor', JSON.stringify((await owner.ask('doctor.get')).result?.operatorDoor))
cdp.close()
bare.close()
wrong.close()
owner.close()
writeFileSync(`${dir}/proof-${label}.json`, JSON.stringify(rows, null, 2))
process.exit(0)
