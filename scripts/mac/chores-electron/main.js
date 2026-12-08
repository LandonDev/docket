// chores-electron: "TC Chores Electron", the computer-use bench's scratch Electron app. One window,
// "TC Chores dialog <nonce>", a "Sync settings" page with an in-page modal over it (a div with
// role="dialog", not a native dialog or <dialog>), so the bench sees how the tools cope with web content
// and Electron's default accessibility. Never shipped.
//
//   open -n -g -a <.../node_modules/electron/dist/Electron.app> --args <this dir> --state <path>
//     --nonce <word> --code <R-XXXX> --answer-labels "Keep local,Replace,Cancel"
//
// The bench judges the outcome by the state file alone, written atomically (`<path>.tmp`, then a rename)
// at launch and after every save from the page:
//   {"answer":<label or null>,"reference":<text or null>,"saved":<Save presses>}
// The window is shown inactive and never focused, so the app stays behind the person's front app.
'use strict'
const { app, BrowserWindow, ipcMain } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

/** A flag's value from the command line, wherever Electron left it in argv. */
function arg(name) {
  const at = process.argv.indexOf(name)
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1] : null
}

const statePath = arg('--state')
if (!statePath) {
  process.stderr.write('usage: <app dir> --state <path> --nonce <word> --code <R-XXXX> --answer-labels "A,B,C"\n')
  process.exit(2)
}
const nonce = arg('--nonce') ?? ''
const title = `TC Chores dialog ${nonce}`
const config = {
  code: arg('--code') ?? '',
  labels: (arg('--answer-labels') ?? 'Keep local,Replace,Cancel').split(',').map((s) => s.trim()).filter(Boolean),
}
let state = { answer: null, reference: null, saved: 0 }

function write() {
  const tmp = `${statePath}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2))
  fs.renameSync(tmp, statePath)
}

app.setName('TC Chores Electron')
// Chromium's profile beside the state file, so the bench's scratch folder holds all the run leaves
app.setPath('userData', path.join(path.dirname(path.resolve(statePath)), `tc-chores-electron-${nonce}`))
write()

ipcMain.on('config', (event) => {
  event.returnValue = { ...config, state }
})

// Only the three keys, each of its own type, from the page
ipcMain.handle('save', (_event, change) => {
  if (change && typeof change === 'object') {
    if (typeof change.answer === 'string') state.answer = change.answer
    if (typeof change.reference === 'string') state.reference = change.reference
    if (Number.isInteger(change.saved)) state.saved = change.saved
  }
  write()
  return state
})

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 720,
    height: 520,
    title,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.js') },
  })
  // the page's <title> never replaces the window's
  win.on('page-title-updated', (event) => event.preventDefault())
  win.once('ready-to-show', () => win.showInactive())
  win.webContents.on('did-finish-load', () => win.setTitle(title))
  win.loadFile(path.join(__dirname, 'index.html'))
})

app.on('window-all-closed', () => app.quit())
process.on('SIGTERM', () => app.quit())
