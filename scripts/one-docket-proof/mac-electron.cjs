// Scratch-only Electron entry. Never let a native relaunch bypass the
// controller. The app still decides whether to restart and persists its UI.
'use strict'
const { app, shell } = require('electron')
const { join, resolve } = require('node:path')
const { writeFileSync, readFileSync } = require('node:fs')
const tree = resolve(__dirname, '../..')
const marker = process.env.OD_APP_MARKER
const state = join(process.env.TEMP_CODE_USER_DATA, '.od-proof')
if (
  !/^[a-f0-9]{24}$/.test(marker) ||
  !process.argv.includes('--one-docket-proof-run=' + marker) ||
  process.env.TEMP_CODE_ONE_DOCKET_PROOF !== '1'
)
  throw Error('Not a proof launch')
// No product code runs until the independent Bun watcher has called
// sandbox_check on this PID. This applies on every restart.
const started = Date.now()
const gate = new Int32Array(new SharedArrayBuffer(4))
for (;;) {
  const beat = JSON.parse(readFileSync(join(state, 'watch.json'), 'utf8'))
  if (beat.marker === marker && beat.at >= started && beat.pids.includes(process.pid)) break
  if (Date.now() - started > 6000) throw Error('No sandbox attestation')
  Atomics.wait(gate, 0, 0, 50)
}
function refuse() {
  writeFileSync(
    join(state, 'violation.json'),
    JSON.stringify({ reason: 'External launch or unexpected window' }),
    { mode: 0o600 }
  )
  app.exit(1)
  throw Error('External launch or unexpected window')
}
// Keep the app fail-closed even if the watcher itself dies between batches.
setInterval(() => {
  try {
    const beat = JSON.parse(readFileSync(join(state, 'watch.json'), 'utf8'))
    if (beat.marker !== marker || Date.now() - beat.at > 4500 || !beat.pids.includes(process.pid))
      refuse()
  } catch {
    app.exit(1)
  }
}, 1000).unref()
shell.openExternal = refuse
shell.openPath = refuse
app.on('open-url', refuse)
let windows = 0
app.on('browser-window-created', () => {
  if (++windows > 1) refuse()
})
app.on('web-contents-created', (_, contents) => {
  contents.setWindowOpenHandler(refuse)
  // windows.ts installs a handler later. Keep all window opens blocked.
  Object.defineProperty(contents, 'setWindowOpenHandler', { value: () => {}, writable: false })
  contents.on('will-navigate', (event, url) => {
    if (url.split(/[?#]/, 1)[0] !== 'tempcode-app://renderer/index.html') {
      event.preventDefault()
      refuse()
    }
  })
})
app.relaunch = ({ args, execPath } = {}) => {
  if (execPath || !Array.isArray(args) || !args.includes('--one-docket-proof-run=' + marker))
    refuse()
  writeFileSync(join(state, 'restart.json'), JSON.stringify({ marker, pid: process.pid }), {
    flag: 'wx',
    mode: 0o600
  })
}
app.setAppPath(tree)
app.setName(require(join(tree, 'package.json')).name)
require(join(tree, 'out/main/boot.js'))
