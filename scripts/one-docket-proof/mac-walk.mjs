// Run with Bun. Use its WebSocket directly. SQLite checks stay in the Node
// launcher and complete before this process can ask the renderer to act.
import { execFileSync } from 'node:child_process'
import {
  constants,
  copyFileSync,
  mkdtempSync,
  rmSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { base, login, remote, transfer } from './mac-access.mjs'
import { debugPort, listeners } from './mac-ports.mjs'
import { checkMarked, checkWatcher, libSystem } from './mac-check.mjs'
import { wall, inside, payload, tree } from './mac-wall.mjs'
import { appOrigin } from './mac-storage.mjs'
import { compareMirror, summary, tabEvidence, expectedTabs, readRow } from './mac-compare.mjs'

const profile = join(userInfo().homedir, 'Library/Application Support/temp-code-od-proof')
const state = join(profile, '.od-proof')
const out = join(state, 'walk')
const widths = [1440, 864, 390]
const stages = ['old', 'one', 'restored']
const files = [
  'report.json',
  'enable.png',
  'disable.png',
  ...stages.flatMap((s) => widths.map((w) => s + '-' + w + '.png'))
]
const load = (name) => JSON.parse(readFileSync(join(state, name + '.json'), 'utf8'))
const log = () => readFileSync(join(state, 'app.log'), 'utf8')
function safeLog() {
  const text = log()
  if (/the grant is removed|deleted here/i.test(text)) throw Error('Grant activity during walk')
  return text.length
}

function checked(previous) {
  const run = load('run'),
    proof = load('evidence')
  if (
    !run.pid ||
    !run.tunnel ||
    !run.marker ||
    proof.marker !== run.marker ||
    proof.pid !== run.pid ||
    proof.debug !== run.debug ||
    proof.commit !== run.commit ||
    Date.now() - proof.checkedAt > 10000 ||
    (previous &&
      (previous.pid === run.pid ||
        previous.marker !== run.marker ||
        previous.debug !== run.debug ||
        previous.commit !== run.commit ||
        previous.identity !== run.identity))
  )
    throw Error('Mac check did not match the current run')
  safeLog()
  return { run, proof }
}

export function target(pages, port) {
  const matches = pages.filter(
    (p) => p.type === 'page' && p.url.split(/[?#]/, 1)[0] === appOrigin + '/index.html'
  )
  const url = matches[0]?.webSocketDebuggerUrl
  if (
    matches.length !== 1 ||
    pages.filter((p) => p.type === 'page').length !== 1 ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    !url?.startsWith('ws://127.0.0.1:' + port + '/devtools/page/') ||
    !/^[A-Za-z0-9-]+$/.test(url.slice(('ws://127.0.0.1:' + port + '/devtools/page/').length))
  )
    throw Error('Expected one scratch renderer')
  return url
}

async function page(run, check) {
  const guard = () => {
    checkWatcher(run)
    if (run.debug !== debugPort) throw Error('Wrong CDP port')
    listeners(run, checkMarked(run, check))
  }
  guard()
  const port = run.debug
  const res = await fetch('http://127.0.0.1:' + port + '/json/list', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000)
  })
  const ws = new WebSocket(target(await res.json(), port))
  let seq = 0
  function request(method, params = {}) {
    guard()
    safeLog()
    return new Promise((resolve, reject) => {
      const id = ++seq
      const timer = setTimeout(() => reject(Error('CDP timed out: ' + method)), 15000)
      function done(error, value) {
        clearTimeout(timer)
        if (error) reject(Error('CDP failed: ' + method))
        else resolve(value)
      }
      ws.onerror = ws.onclose = () => done(true)
      ws.onmessage = ({ data }) => {
        const msg = JSON.parse(data)
        if (msg.id === id) done(msg.error || msg.result?.exceptionDetails, msg.result)
      }
      const send = () => ws.send(JSON.stringify({ id, method, params }))
      if (ws.readyState === WebSocket.OPEN) send()
      else if (ws.readyState === WebSocket.CONNECTING) ws.onopen = send
      else done(true)
    })
  }
  const evaluate = async (expression) =>
    (await request('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))
      .result.value
  async function wait(expression, what, ms = 15000) {
    const until = Date.now() + ms
    while (Date.now() < until) {
      const result = await evaluate(expression)
      if (result && Date.now() < until) return result
      await sleep(200)
    }
    throw Error('Timed out waiting for ' + what)
  }
  async function resize(width) {
    await request('Emulation.setDeviceMetricsOverride', {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    })
    await sleep(600)
    await wait('innerWidth===' + width, 'window width')
  }
  async function shot(name, width) {
    const { data } = await request('Page.captureScreenshot', { format: 'png', fromSurface: true })
    const bytes = Buffer.from(data, 'base64')
    if (bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== 900)
      throw Error('Unexpected image dimensions')
    writeFileSync(join(out, name + '.png'), bytes, { flag: 'wx', mode: 0o600 })
  }
  return { request, evaluate, wait, resize, shot, close: () => ws.close() }
}

// Runs in the renderer. Only the Window setting and its own Restart qualify.
export function setting(action, on) {
  const row = document.querySelector('[data-setting="general.oneDocket"]')
  const toggle = row?.querySelector('button[role="switch"][aria-label="One Docket"]')
  const section = row?.closest('section')?.querySelector('h2')?.textContent.trim()
  if (
    !toggle ||
    toggle.closest('a,[href],[role=link]') ||
    toggle.disabled ||
    section !== 'Window' ||
    toggle.getAttribute('aria-checked') !== String(on)
  )
    return false
  const pending = row.textContent.includes('Restart to apply')
  const restart = Array.from(row.querySelectorAll('button')).find(
    (b) => b.textContent.trim() === 'Restart'
  )
  if (action === 'flip') {
    if (pending || restart) return false
    toggle.scrollIntoView({ block: 'center' })
    toggle.click()
    return true
  }
  if (!pending || !restart || restart.disabled || restart.closest('a,[href],[role=link]'))
    return false
  if (action === 'restart') setTimeout(() => restart.click(), 75)
  return true
}

async function switchLayout(cdp, one) {
  await cdp.resize(1440)
  for (const type of ['keyDown', 'keyUp'])
    await cdp.request('Input.dispatchKeyEvent', {
      type,
      modifiers: 4,
      key: ',',
      code: 'Comma',
      windowsVirtualKeyCode: 188,
      nativeVirtualKeyCode: 43
    })
  await cdp.wait(
    `(()=>{
    const buttons=[...document.querySelectorAll('[aria-label="Settings"] button[data-nav]')]
    const general=buttons.find(b=>b.textContent.trim()==='General'||b.getAttribute('aria-label')==='General')
    if(!general || general.closest('a,[href],[role=link]'))return false
    general.click()
    return true
  })()`,
    'Settings and General'
  )
  const expression = (action, on) => '(' + setting.toString() + ')("' + action + '",' + on + ')'
  await cdp.wait(expression('flip', one), 'Window layout switch')
  await cdp.wait(expression('pending', !one), 'Restart to apply')
  const stillRunning = one
    ? '!!document.querySelector(".one-window") && !document.querySelector("[data-native-navigation]")'
    : '!document.querySelector(".one-window")'
  if (!(await cdp.evaluate(stillRunning))) throw Error('Layout changed before Restart')
  await sleep(400)
  await cdp.shot(one ? 'disable' : 'enable', 1440)
  const offset = safeLog()
  if (!(await cdp.evaluate(expression('restart', !one)))) throw Error('Missing app Restart')
  return offset
}

async function stageWalk({ previous, stage, catalog, prior }, check) {
  const { run, proof } = checked(previous)
  if (stages[prior?.stages.length ?? 0] !== stage) throw Error('Unexpected walk stage')
  const expected = expectedTabs(catalog, run.sourceId)
  if (!expected.length) throw Error('Empty private catalog')
  if (stage === 'old') mkdirSync(out, { mode: 0o700 })
  const report = prior ?? {
    commit: run.commit,
    marker: run.marker,
    catalogAt: catalog.takenAt,
    expected: summary(expected),
    stages: []
  }
  if (report.marker !== run.marker || report.commit !== run.commit) throw Error('Walk run changed')
  const one = stage === 'one'
  const mirror = compareMirror(catalog, run, proof)
  const cdp = await page(run, check)
  let offset
  const current = { stage, pid: run.pid, checkedAt: proof.checkedAt, mirror, shots: [] }
  try {
    const root = one
      ? '!!document.querySelector(".one-window") && !document.querySelector("[data-native-navigation]")'
      : '!!document.querySelector("[data-native-navigation]") && !document.querySelector(".one-window")'
    await cdp.wait(root, stage + ' root', 30000)
    const link = 'window.__docket.registry.linkOf(' + JSON.stringify(proof.box) + ')'
    await cdp.wait(link + '?.connected', 'copy connection', 30000)
    current.boxWorkspaces = await cdp.evaluate(
      link + ".request('workspace.list',{}).then(rows=>rows.length)"
    )
    if (!current.boxWorkspaces) throw Error('Empty workspace list on the copy')
    await sleep(1000)
    for (const width of widths) {
      await cdp.resize(width)
      if (!(await cdp.evaluate(root))) throw Error('Wrong navigation root')
      const row = one
        ? await cdp.wait('(' + readRow.toString() + ')()', 'workspace row')
        : undefined
      await cdp.shot(stage + '-' + width, width)
      current.shots.push({
        width,
        native: !one,
        row: one ? tabEvidence(expected, row) : undefined
      })
    }
    report.stages.push(current)
    if (stage !== 'restored') offset = await switchLayout(cdp, one)
    else await cdp.request('Emulation.clearDeviceMetricsOverride')
  } finally {
    cdp.close()
  }
  if (offset)
    return {
      offset,
      previous: {
        pid: run.pid,
        debug: run.debug,
        marker: run.marker,
        identity: run.identity,
        commit: run.commit
      },
      prior: report
    }
  safeLog()
  const passed = report.stages[1].shots.every(({ row }) => row.match)
  writeFileSync(join(out, 'report.json'), JSON.stringify({ ...report, passed }, null, 2), {
    flag: 'wx',
    mode: 0o600
  })
  if (!passed) throw Error('Tab mismatch. Stop and report. Preserve the private evidence.')
  return { passed, expected: expected.length }
}

function stageUpload(dest) {
  const run = load('run'),
    report = load('walk/report')
  if (
    run.pid ||
    run.tunnel ||
    run.watcher ||
    lstatSync(join(profile, 'SingletonLock'), { throwIfNoEntry: false }) ||
    realpathSync(out) !== out ||
    run.marker !== report.marker ||
    run.commit !== report.commit
  )
    throw Error('Stop this proof before uploading its evidence')
  if (realpathSync(dest) !== dest || !dest.startsWith(join(tree, '.git/od-upload-')))
    throw Error('Unexpected staging directory')
  for (const file of files) {
    const source = join(out, file)
    if (!lstatSync(source).isFile() || lstatSync(source).nlink !== 1)
      throw Error('Unexpected evidence file')
    copyFileSync(source, join(dest, file), constants.COPYFILE_EXCL)
  }
  return { identity: run.identity, marker: run.marker }
}

function command(...args) {
  execFileSync('node', [join(import.meta.dirname, 'mac.mjs'), ...args], {
    timeout: args[0] === 'restarted' ? 250000 : 305000,
    stdio: ['ignore', 'inherit', 'inherit']
  })
}

async function main(action) {
  if (process.platform !== 'darwin' || !process.versions.bun) throw Error('Run with Bun on a Mac')
  process.umask(0o077)
  if (action === '--inside') {
    const check = await libSystem()
    check([process.pid])
    if (realpathSync(state) !== state) throw Error('Unexpected scratch directory')
    const input = payload()
    if (input.identityOnly) {
      process.stdout.write(JSON.stringify(load('run').identity))
      return
    }
    const result = input.dest ? stageUpload(input.dest) : await stageWalk(input, check)
    process.stdout.write(JSON.stringify(result))
    return
  }
  const policy = wall()
  const stage = (input) =>
    inside(
      policy,
      process.execPath,
      ['--no-env-file', import.meta.filename, '--inside'],
      input,
      180000
    )
  if (action === 'upload') {
    const dest = mkdtempSync(join(tree, '.git/od-upload-'))
    try {
      const { identity, marker } = stage({ dest })
      login(identity)
      console.log(
        'Evidence owned by agents at',
        transfer(
          identity,
          marker,
          files.map((name) => join(dest, name))
        )
      )
    } finally {
      rmSync(dest, { recursive: true })
    }
    return
  }
  if (action !== 'walk') throw Error('Use walk or upload')
  try {
    const identity = login(stage({ identityOnly: true }))
    const catalog = JSON.parse(remote(identity, 'cat ' + base + '/catalog.json'))
    command('check')
    let result = {}
    for (const name of stages) {
      result = stage({ stage: name, catalog, ...result })
      if (result.offset) command('restarted', String(result.previous.pid), String(result.offset))
    }
    if (!result.passed) throw Error('Incomplete proof walk')
    console.log(
      'Returned to old layout. Expected tabs',
      result.expected,
      'Matched all widths',
      result.passed
    )
  } catch (e) {
    command('stop')
    throw e
  }
}

if (process.argv[1] === import.meta.filename) await main(process.argv[2])
