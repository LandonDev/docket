// The desktop viewer's page in a real Chromium for scripts/e2e-video-viewer.ts: an Electron window, inert (an
// accessory app, never focusable, shown without being made key), that loads the page the proof serves. It writes
// each of the page's console lines to stdout as `PAGE <json>` and the screen's rate as `SCREEN <hz>`, takes
// `eval <script>` and `quit` on stdin, and keeps its data under TC_VIEWER_DATA, never the app's.
// With TC_VIEWER_STAGE (the `--screen` proof) the viewer's window is never shown, so the screen it plays is never in
// the screen it captures (a see-through window still made the display send each frame it drew: 69 a second, still), and a second inert window, the stage, covers the main display above every other window with
// the page at that address: the screen's only motion is the stage's own, which `stage <script>` on stdin runs.
const { app, BrowserWindow, screen } = require('electron')

app.setPath('userData', process.env.TC_VIEWER_DATA)
// a covered or background window must keep its frame clock: the proof judges the worker, not the window's place
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')

app.whenReady().then(() => {
  if (process.platform === 'darwin') app.setActivationPolicy('accessory')
  app.dock?.hide()
  const win = new BrowserWindow({
    width: 1320, height: 900, x: 60, y: 60, show: false, focusable: false, skipTaskbar: true,
    title: 'TC video viewer proof',
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true }
  })
  win.webContents.on('console-message', (event) => process.stdout.write(`PAGE ${event.message}\n`))
  win.webContents.on('render-process-gone', (_e, details) => process.stdout.write(`GONE ${JSON.stringify(details)}\n`))
  win.once('ready-to-show', () => {
    if (!process.env.TC_VIEWER_STAGE) win.showInactive()
    const display = screen.getDisplayMatching(win.getBounds())
    process.stdout.write(`SCREEN ${display.displayFrequency}\n`)
  })
  win.loadURL(process.env.TC_VIEWER_PAGE)
  let stage
  if (process.env.TC_VIEWER_STAGE) {
    // past every edge, square: a rounded corner or an edge left open shows his windows beneath, and they move
    const { x, y, width, height } = screen.getPrimaryDisplay().bounds
    const bounds = { x: x - 40, y: y - 40, width: width + 80, height: height + 80 }
    stage = new BrowserWindow({
      ...bounds, show: false, focusable: false, skipTaskbar: true, frame: false, hasShadow: false, roundedCorners: false, enableLargerThanScreen: true,
      title: 'TC screen proof stage',
      webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true }
    })
    stage.setAlwaysOnTop(true, 'screen-saver')
    stage.setIgnoreMouseEvents(true)
    stage.once('ready-to-show', () => {
      stage.showInactive()
      stage.setBounds(bounds)
      process.stdout.write(`STAGE ${JSON.stringify(stage.getBounds())}\n`)
    })
    stage.loadURL(process.env.TC_VIEWER_STAGE)
  }
  let input = ''
  // A series of timestamped Chromium mouse samples for the isolated Linux proof.
  let motion
  win.on('closed', () => clearInterval(motion))
  const movePointer = () => {
    win.webContents.debugger.attach('1.3')
    let x = 24
    motion = setInterval(() => {
      x = x < 600 ? x + 1 : 24
      const timestamp = (performance.timeOrigin + performance.now()) / 1000
      void win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: 50, timestamp }).catch(() => {})
    }, 11)
  }
  process.stdin.on('data', (chunk) => {
    input += chunk
    for (let at = input.indexOf('\n'); at >= 0; at = input.indexOf('\n')) {
      const line = input.slice(0, at).trim()
      input = input.slice(at + 1)
      if (line === 'quit') app.quit()
      else if (line === 'motion' && process.env.TC_VIEWER_MOTION === '1' && !motion) movePointer()
      else if (line.startsWith('eval ')) win.webContents.executeJavaScript(line.slice(5))
      else if (line.startsWith('stage ') && stage) stage.webContents.executeJavaScript(line.slice(6))
    }
  })
})
app.on('window-all-closed', () => app.quit())
