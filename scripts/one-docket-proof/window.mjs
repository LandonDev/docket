import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'
import { ownedRun } from './owner.mjs'
import { get } from './bridge.mjs'
import { read, root, rpc, save } from './data.mjs'

async function until(check, stopped = () => false) {
  const end = Date.now() + 90000
  while (Date.now() < end && !stopped()) {
    const result = await check()
    if (result) return result
    await sleep(300)
  }
  throw Error('Window stopped or timed out')
}

async function page(dir, stopped) {
  const target = await until(async () => {
    try {
      return JSON.parse(await get(dir, '/json/list')).find(
        (t) => t.type === 'page' && t.url.includes('index.html')
      )
    } catch {
      return false
    }
  }, stopped)
  const ws = new WebSocket('ws+unix://' + dir + '/in.sock:/devtools/page/' + target.id, {
    handshakeTimeout: 5000
  })
  await once(ws, 'open')
  ws.on('error', () => ws.terminate())
  // Calls are serial. Never include a CDP expression (it can contain the code) in an error.
  let id = 0
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.terminate()
        reject(Error(method + ' timeout'))
      }, 30000)
      function disconnected() {
        clearTimeout(timer)
        reject(Error('Window disconnected'))
      }
      ws.once('close', disconnected)
      function receive(data) {
        const msg = JSON.parse(data)
        if (msg.id !== id) return
        clearTimeout(timer)
        ws.off('message', receive)
        ws.off('close', disconnected)
        if (msg.error || msg.result?.exceptionDetails) reject(Error(method + ' failed'))
        else resolve(msg.result)
      }
      ws.on('message', receive)
      ws.send(JSON.stringify({ id: ++id, method, params }))
    })
  }
  return {
    call,
    close: () => ws.terminate(),
    evaluate: async (expression) =>
      (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))
        .result.value
  }
}

// hostLabel() supplies the key name. The private UTS hostname is unique per launch.
// The pairing ID also covers a build that uses a different client name.
export function belongs(row, run) {
  return (
    row.createdAt >= run.started &&
    (!run.keyCreatedAt || row.createdAt === run.keyCreatedAt) &&
    row.audience === 'client' &&
    (row.name === run.client || (run.pairing && row.createdBy === 'pairing:' + run.pairing)) &&
    row.caps.length === 1 &&
    row.caps[0] === 'read'
  )
}

function mine(kind, run) {
  return rpc('remote.' + kind + '.list').filter((row) => belongs(row, run))
}

export function revoke(dir, run) {
  if (existsSync(dir + '/revoked.json')) return
  if (!/^od-[a-f0-9]{20}$/.test(run.client) || !Number.isSafeInteger(run.started))
    throw Error('Invalid run')
  const revoked = []
  for (const kind of ['pairings', 'keys']) {
    for (const row of mine(kind, run)) {
      rpc('remote.' + kind + '.revoke', { id: row.id })
      if (kind === 'keys') revoked.push(row.createdAt)
    }
    if (mine(kind, run).length) throw Error('Read credential remains. Repeat stop.')
  }
  save(dir + '/revoked.json', { revoked, remaining: 0 })
}

// A fresh window can offer setup while the saved-host list is still empty.
export function skipSetup() {
  const button = document.querySelector('[data-setup-skip]')
  if (button?.textContent.trim() === 'Skip') button.click()
  return !document.querySelector('[data-setup-field]')
}

export async function pair(dir, run, stopped) {
  const cdp = await page(dir, stopped)
  try {
    await until(() => cdp.evaluate('!!window.__docket?.registry.primary()?.connected'), stopped)
    if (/the grant is removed|deleted here/i.test(readFileSync(dir + '/app.log', 'utf8')))
      throw Error('Unexpected grant activity')
    const offer = rpc('remote.pairings.create', {
      name: run.client,
      audience: 'client',
      caps: ['read'],
      ttlMinutes: 2
    })
    run.pairing = offer.pairing.id
    save(dir + '/run.json', run)
    const input = JSON.stringify({ origin: 'http://127.0.0.1:7677', code: offer.code, name: 'Box' })
    const id = await cdp.evaluate(
      `__docket.registry.primary().request('remote.environments.pair',${input}).then(r=>r.id)`
    )
    const keys = mine('keys', run)
    if (keys.length !== 1) throw Error('Expected one read key for this run')
    run.keyCreatedAt = keys[0].createdAt
    save(dir + '/run.json', run)
    await cdp.evaluate('__docket.loadSavedEnvironments(__docket.registry.primary()).then(()=>true)')
    const link = '__docket.registry.linkOf(' + JSON.stringify(id) + ')'
    await until(() => cdp.evaluate('!!' + link + '?.connected'), stopped)
    const rows = await cdp.evaluate(`${link}.request('workspace.list',{}).then(list=>list.length)`)
    const lanes = await cdp.evaluate('__docket.registry.environments().filter(e=>e.via).length')
    if (lanes || !rows) throw Error('Unexpected relayed lane or empty workspace list')
    const status = await cdp.evaluate(
      `__docket.registry.statusOf(${JSON.stringify(id)}).lastHello?.caps`
    )
    if (status?.length !== 1 || status[0] !== 'read')
      throw Error('Expected only read in the box hello')
    await sleep(700)
    await until(() => cdp.evaluate(`(${skipSetup.toString()})()`), stopped)
    return { workspaces: rows, lanes, caps: status, createdAt: run.keyCreatedAt }
  } finally {
    cdp.close()
  }
}

if (process.argv[1] === import.meta.filename) {
  const [action, port, expression] = process.argv.slice(2)
  if (!/^[1-9]\d{3,4}$/.test(port)) throw Error('Expected window port')
  ownedRun('window-' + port)
  const dir = root + '/window-' + port
  if (read(dir + '/ready.json').port !== Number(port)) throw Error('Wrong window')
  const cdp = await page(dir)
  try {
    if (action === 'eval') console.log(JSON.stringify(await cdp.evaluate(expression)))
    else
      try {
        for (const width of [1440, 864, 390]) {
          await cdp.call('Emulation.setDeviceMetricsOverride', {
            width,
            height: 900,
            deviceScaleFactor: 1,
            mobile: false
          })
          await sleep(600)
          if ((await cdp.evaluate('innerWidth')) !== width) throw Error('Viewport did not resize')
          const shot = await cdp.call('Page.captureScreenshot', { format: 'png' })
          const path = dir + '/' + width + '.png'
          writeFileSync(path, Buffer.from(shot.data, 'base64'))
          console.log(path)
        }
      } finally {
        await cdp.call('Emulation.clearDeviceMetricsOverride')
      }
  } finally {
    cdp.close()
  }
}
