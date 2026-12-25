import { app, Notification, ipcMain } from 'electron'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { flushCompileCache, getCompileCacheDir } from 'node:module'
import { REVEAL_NO_WINDOW } from '@shared/contract-work-reveal'
import { bootMark } from './server/boot'
import { outFile } from './server/appRoot'
import { applyHarness, bakedHarness, DEBUG_SWITCHES, debugPort, harnessIdentity } from './harness'
import { hisOwnData } from './ownerKey'
import { dataMoveBoot } from './dataMoveBoot'
import { SOAK_SWITCHES, soakWindow } from './soakWindow'
import { cachedHardware, machineKey, readHardware } from './hardwareId'
import { copyChoiceAtBoot } from './copyChoiceBoot'
import type { HardwareRead } from '../shared/hardware'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import type { RunningServer } from './server'
import type { BootRead } from './bootMirror'
import { bootDesktop, deferred } from './desktopBoot'
import { openSavedThenGate, windowsGate } from './windowGate'
import { registerAppProtocol } from './appScheme'
import { registerAssetProtocol, registerSchemes } from './assets'
import { migrateLocalStorage } from './originMigration'
import { isHeadless, noDisplay, quitsOnAllClosed } from './headless'
import { LOOK_BLINK_SETTINGS } from './lookLive'
import { registerOfficeLive } from './officeLive'
import { registerBrowserViews } from './browserViews'
import { registerMenu } from './menu'
import { registerDialogs } from './dialogs'
import { noteOwnerQuit, registerWindowRescue } from './windowRescue'
import { activateWindows, hasQuitSubscriber, isQuitting, openSavedWindows, registerDock, registerWindows, requestQuit } from './windows'
import { installWarningLog } from './warningLog'
import { queueWorkHandoff, registerWorkHandoff } from './workHandoff'
import { holdSetupLink, SETUP_SCHEME, setupLinkOfArgv, setupLinkOfUrl } from './server/devices/setup/launchLink'
import { APP_USER_MODEL_ID, localUserData } from './windowFrame'
import { APP_NAME } from '../shared/appName'
import { paintsBeforeServer, readLaunchSnapshot } from './launchSnapshot'
import type { LaunchSnapshot } from '../shared/launchSnapshot'
import { BOOT_HANDLERS, LAUNCH_FIRST_PAINT, LAUNCH_SNAPSHOT_READ, WINDOW_SECRET } from '../shared/bootChannels'
import { windowSecretFor } from './windowSecret'

/**
 * Main's boot shell (docs/agents/launch-code-caches.md "The boot shell"): the walls, the schemes, the window's own
 * handlers and the saved windows, painted from the launch snapshot (launchSnapshot.ts). Nothing of the server is in
 * this module's static graph (scripts/mainEntryGraph.test.ts): serverMain.ts loads once the first window has painted,
 * or a short wait after it is up, so its compile never holds the first frame.
 */

// First statement of the bundle: everything before this mark is Electron's
// own init plus the compile of out/main/index.js (through boot.js). `start=`
// is the process start as an epoch, so renderer marks can be aligned to it.
bootMark(
  'index',
  `start=${Date.now() - Math.round(process.uptime() * 1000)} compile-cache=${getCompileCacheDir() ? 'on' : 'off'}`
)

// Every Node warning from here on lands in the log with the site that
// raised it (warningLog.ts): a MaxListenersExceededWarning names its
// emitter and its listener, which Node's own print leaves out.
installWarningLog()

// Parallel dev instances (worktrees) get their own userData + database so
// they never contend with the primary checkout's running app. A packaged
// test build carries the same overrides in its package.json (harness.ts).
const baked = bakedHarness(app.getAppPath())
applyHarness(process.env, baked)
// Windows: the data dir sits under %LOCALAPPDATA%, off the roaming profile (windowFrame.ts).
const winUserData = localUserData(process.platform, process.env, app.getPath('userData'))
if (winUserData) app.setPath('userData', winUserData)
/** The app's own userData before any override: the installed app's data dir, the prod one on a Mac (Docket once boot.ts moved it). */
const defaultUserData = app.getPath('userData')
const identity = harnessIdentity(app.isPackaged, baked, process.env, {
  name: app.getName(),
  defaultUserData,
  execPath: process.execPath,
  version: app.getVersion(),
  pid: process.pid
})
if (identity) {
  try {
    mkdirSync(dirname(identity.path), { recursive: true })
    writeFileSync(identity.path, JSON.stringify(identity.record))
  } catch {
    // a proof's record, never a reason to stop the app
  }
}
if (process.env.TEMP_CODE_USER_DATA) {
  app.setPath('userData', process.env.TEMP_CODE_USER_DATA)
  // A proof's ballast: this many MiB resident in main, so a fork here costs what it costs on the box (scripts/e2e-exec-broker.ts). Isolated instances only.
  const ballastMb = Number(process.env.TEMP_CODE_E2E_BALLAST_MB ?? 0)
  if (ballastMb > 0) (globalThis as { __tcBallast?: Buffer }).__tcBallast = Buffer.alloc(ballastMb * 1024 * 1024, 1)
}
// On his own data no debugger opens on the window, from the environment or the command line (harness.ts `debugPort`).
const onHisData = hisOwnData(app.getPath('userData'), defaultUserData)
const cdpPort = debugPort(process.env, onHisData)
if (cdpPort) app.commandLine.appendSwitch('remote-debugging-port', cdpPort)
if (onHisData)
  for (const name of DEBUG_SWITCHES)
    if (app.commandLine.hasSwitch(name)) {
      app.commandLine.removeSwitch(name)
      console.warn(`[harness] --${name} is not honoured on his own data`)
    }
// No page asks the resolver for a name by a hint: a live look's one way past its session's proxy (lookLive.ts).
app.commandLine.appendSwitch('blink-settings', LOOK_BLINK_SETTINGS)
// The renderer soak's window: shown inactive and never throttled (soakWindow.ts).
if (soakWindow()) for (const name of SOAK_SWITCHES) app.commandLine.appendSwitch(name)
// An agent host with no desktop (headless.ts): no window, menu, dock or
// updater, and no GPU worth probing. Without any display server at all,
// Chromium's headless Ozone backend stands in for one so the hidden
// preview window can still paint.
const headless = isHeadless()
const refuseHandoff = (words: string): void => {
  console.warn('[handoff]', words)
  void app.whenReady().then(() => {
    if (Notification.isSupported()) new Notification({ title: APP_NAME, body: words }).show()
  })
}
const handoff = queueWorkHandoff(async (params) => {
  if (!server) throw new Error(REVEAL_NO_WINDOW)
  await server.revealLocal(params)
}, refuseHandoff)
if (process.platform === 'darwin' && !headless) registerWorkHandoff(app, handoff.receive, refuseHandoff)
// A setup link Docket was opened with (devices/setup/launchLink.ts, docs/agents/pc-setup.md "From nothing"): the
// installers' --setup-link argument, a second launch's (it hands its argv here and quits), or docket://setup from
// macOS. Held until the window takes it; never logged.
holdSetupLink(setupLinkOfArgv(process.argv))
if (!headless) {
  app.on('second-instance', (_e, argv) => {
    const link = setupLinkOfArgv(argv)
    if (!link) return
    holdSetupLink(link)
    windowsGate.run(activateWindows)
  })
  app.on('open-url', (e, url) => {
    const link = setupLinkOfUrl(url)
    if (!link) return
    e.preventDefault()
    holdSetupLink(link)
    windowsGate.run(activateWindows)
  })
  // The installed app answers docket:// (electron-builder.yml `protocols` names it in the bundle); a test copy never claims it.
  if (app.isPackaged && !process.env.TEMP_CODE_USER_DATA) app.setAsDefaultProtocolClient(SETUP_SCHEME)
}
/** Set once openSavedWindows has run: before that, a hidden helper's going is not a quit. */
let userWindowsOpened = false
if (headless) {
  app.disableHardwareAcceleration()
  if (noDisplay()) app.commandLine.appendSwitch('ozone-platform', 'headless')
}

// Two hard walls against sharing a database. A dev instance without its own
// userData would open the installed app's database — a second SQLite writer
// there stalls the running app's event writes mid-turn (threads freeze on
// "Working…") and its boot-time status reset scribbles over live sessions.
// So: dev builds REQUIRE the env override, and any userData accepts only
// one instance, ever (the lock is per userData dir). Both run first, ahead of
// any window (desktopBoot.ts).
function guardDatabase(): boolean {
  if (!app.isPackaged && !process.env.TEMP_CODE_USER_DATA) {
    console.error(
      'refusing to run: dev instances must set TEMP_CODE_USER_DATA ' +
        "(see CLAUDE.md) — this would open the installed app's database"
    )
    app.exit(1)
    return false
  }
  if (!app.requestSingleInstanceLock()) {
    console.error('refusing to run: another instance already owns this userData directory')
    app.exit(1)
    return false
  }
  return true
}

/** The running server, for the handlers a window may call before it is up: they wait for it. */
const serverUp = deferred<RunningServer>()
let server: RunningServer | null = null
/** The server's half of main, once loaded (serverMain.ts). */
const serverMainLoaded = deferred<typeof import('./serverMain')>()
let serverMain: typeof import('./serverMain') | null = null
/** serverMain.ts registered its handlers: the preload's waiting calls go (src/preload/ipc.ts). */
const handlersIn = deferred<void>()
/** The first window painted its first frame. */
const firstPaint = deferred<void>()
let firstPainted = false
/** The windows were written to the log for this quit (`before-quit` runs twice when a window confirms it). */
let quitNoted = false
/** A quit went through before the server's half loaded: it never starts (`before-quit`). */
let leaving = false
/** The longest the server's half waits for the first paint once the window is up: room for a cold launch to fetch
 *  the shown pane's chunks over `tempcode-app://` (launchSnapshotHydrate.ts `launchPanesReady`) before main busies. */
const FIRST_PAINT_WAIT_MS = 1_200

// boot.ts moved temp-code.db to docket.db and left a link (dataMove.ts); Windows and a held move keep the old name.
const dbPath = (): string => join(app.getPath('userData'), dataMoveBoot()?.db ?? 'temp-code.db')
/** What the first window paints from (launchSnapshot.ts), read once before any window; null on a miss. */
let launch: LaunchSnapshot | null = null
/** The launch mirror as the boot read it from the database, when the snapshot had none (bootMirror.ts). */
let bootRead: BootRead | null = null
/** The machine this launch runs on (hardwareId.ts). */
let hardware: HardwareRead | null = null

// This machine's id and model (hardwareId.ts): the last read when this is the machine it was made on, else one
// short child on a Mac or a PC, a file on Linux, while Electron gets ready. serverMain reads afresh once the server
// is up. Never rejects.
const playedHardware = process.env.TEMP_CODE_USER_DATA ? process.env.TEMP_CODE_HARDWARE_ID?.trim() : undefined
const hardwareRead = cachedHardware({
  userData: app.getPath('userData'),
  key: machineKey(networkInterfaces(), playedHardware),
  readCache: (path) => readFileSync(path, 'utf8'),
  writeCache: (path, body) => writeFileSync(path, body),
  read: () => readHardware()
})

void bootDesktop<RunningServer>({
  headless,
  guard: guardDatabase,
  // Privileged scheme registration only takes effect before the app is ready.
  beforeReady: registerSchemes,
  ready: async () => {
    await app.whenReady()
    hardware = await hardwareRead.read
    // A copied install's choice (copyChoice.ts), before the vault, the server or any window opens its data.
    if ((await copyChoiceAtBoot({ headless, hardware, dbPath: dbPath() })) === 'leaving') await new Promise<never>(() => {})
  },
  prepare,
  // Before the first window reads localStorage on the app scheme: the
  // file:// origin's entries move over once (originMigration.ts).
  migrateLocalStorage: () =>
    migrateLocalStorage({
      rendererDir: outFile('renderer'),
      userData: app.getPath('userData')
    }),
  // A live Office file's tickets, and the browser pane's channels, before any window can ask (officeLive.ts, browserViews.ts).
  registerOfficeLive: () => {
    registerOfficeLive()
    registerBrowserViews({ headless, debugPort: cdpPort })
  },
  readMirror: async () => {
    const t0 = Date.now()
    launch = readLaunchSnapshot(app.getPath('userData'), app.getVersion())
    bootMark('launch-snapshot', `${Date.now() - t0}ms ${launch ? `threads=${launch.threads.length}` : 'none'}`)
    if (launch?.mirror) return
    // No snapshot, or one with no mirror (the app did not quit cleanly): the database's own read-only read.
    const { readBootMirror } = await import('./bootMirror')
    const t1 = Date.now()
    bootRead = readBootMirror(dbPath())
    bootMark('boot-mirror', `${Date.now() - t1}ms`)
  },
  openWindows: () => {
    // The walls are up: the saved windows open, then a Dock click or New Window that came sooner runs (windowGate.ts).
    const up = openSavedThenGate(windowsGate, openSavedWindows)
    userWindowsOpened = true
    return up
  },
  startServer: async (windowUp) => {
    // The first frame comes first: the server's half compiles once it is painted, or a short wait after the window is
    // up. With no saved layout to paint, or no thread list from the file or the database, the window needs the server
    // for its first frame: it loads at once.
    if (!headless && paintsBeforeServer(launch, launch?.mirror ?? bootRead?.snapshot ?? null)) {
      await Promise.race([firstPaint.promise, windowUp.then(() => new Promise((done) => setTimeout(done, FIRST_PAINT_WAIT_MS)))])
    }
    const t0 = Date.now()
    if (leaving) return new Promise<never>(() => {})
    const loaded = await import('./serverMain')
    bootMark('server-main-loaded', `${Date.now() - t0}ms`)
    if (leaving) return new Promise<never>(() => {})
    serverMain = loaded
    serverMainLoaded.resolve(loaded)
    return loaded.startMain({
      headless,
      hardware,
      verifyHardware: hardwareRead.verify,
      defaultUserData,
      dbPath: dbPath(),
      workOn: launch ? launch.workOn : (bootRead?.workOn ?? false),
      windowUp,
      serverUp: serverUp.promise,
      handoffWindowReady: handoff.windowReady,
      handlersIn: () => handlersIn.resolve()
    })
  },
  serverFailed: onServerFailed,
  serverUp: (running) => {
    server = running
    serverUp.resolve(running)
    serverMain?.onServerUp(running)
  }
}).catch((err: unknown) => console.error('[boot] the boot failed:', err))

/** After ready, before any window: the protocols and the handlers the window calls before the server is up. */
function prepare(): void {
  // Windows only (a no-op elsewhere): toasts and the taskbar button group under the installer's shortcut.
  electronApp.setAppUserModelId(APP_USER_MODEL_ID)

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerAssetProtocol()
  registerAppProtocol()
  registerWindows({
    defaultUserData,
    dropSnapshot: (slot) => void serverMainLoaded.promise.then((m) => m.dropSnapshot(slot)),
    onMounted: () => void serverUp.promise.then((s) => s.codeWindowMounted()).catch(() => undefined)
  })
  registerDialogs()
  if (!headless) {
    registerMenu()
    registerDock()
    // A window that stops answering is noticed, logged and got back without a quit (windowRescue.ts).
    registerWindowRescue()
  }
  // Every other handler waits on this: the preload holds a call to one until it answers (src/preload/ipc.ts).
  ipcMain.handle(BOOT_HANDLERS, () => handlersIn.promise)
  ipcMain.on(LAUNCH_FIRST_PAINT, () => {
    if (firstPainted) return
    firstPainted = true
    bootMark('first-paint')
    firstPaint.resolve()
  })
  // The launch snapshot, for the first windows alone: once the server is up a window reads it instead.
  ipcMain.handle(LAUNCH_SNAPSHOT_READ, () => (server ? null : launch))
  // The port answers once the server is up: a window made before it waits, and asks once (lib/tcserver/link.ts).
  ipcMain.handle('server-port', async () => (await serverUp.promise).port)
  // What a window says on that socket to be known as his window (windowSecret.ts): to its own page alone.
  ipcMain.handle(WINDOW_SECRET, (event) => windowSecretFor(event, app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']))
  // The launch mirror (src/main/server/launchMirror.ts): the renderer paints the rail from it before any socket
  // is up. While the server boots, the snapshot's or the boot's own read-only read answers (bootMirror.ts); after,
  // the server's.
  ipcMain.handle('launch-mirror:read', async () => {
    if (server && serverMain) return serverMain.serverMirror(server)
    const snapshot = launch?.mirror ?? bootRead?.snapshot
    if (snapshot) return snapshot
    const running = await serverUp.promise
    return (await serverMainLoaded.promise).serverMirror(running)
  })
  // A Dock click before the first window is heard, and waits for the walls (windowGate.ts).
  app.on('activate', function () {
    if (!headless) windowsGate.run(activateWindows)
  })
}

/**
 * The server did not start (an unreadable database, a port that cannot bind). Every call waiting for it hears the
 * error, and the process ends: before the window came first a failed start left a process with no window, so
 * now it says why and quits with a non-zero code rather than leave a splash that never fills.
 */
function onServerFailed(err: unknown): void {
  serverUp.reject(err)
  serverMain?.serverFailed(err)
  handlersIn.resolve()
  bootMark('server-failed')
  console.error('[boot] the server did not start; quitting:', err)
  app.exit(1)
}

// macOS keeps the app in the dock after the last window closes (the donor
// does too); the kept slot comes back on the dock click. Elsewhere the last
// window is the app. A headless host has no window to speak of: the only
// ones it ever opens are html preview's hidden ones, and their going is
// not a quit.
app.on('window-all-closed', () => {
  if (quitsOnAllClosed({ headless, userWindowsOpened })) {
    app.quit()
  }
})

app.on('before-quit', (e) => {
  // What lay in and over each window as he left it, once a quit (windowRescue.ts): a window can answer and take no press.
  if (!quitNoted && !headless) {
    quitNoted = true
    noteOwnerQuit()
  }
  // A renderer that asked for the last word gets it once; after
  // `app:confirm-quit` the gate is open and we shut down for real.
  if (!isQuitting() && hasQuitSubscriber()) {
    e.preventDefault()
    requestQuit()
    return
  }
  // Before the server's half has loaded there is nothing of its to stop.
  if (serverMain) serverMain.quitting()
  else {
    leaving = true
    flushCompileCache()
  }
})

// Nothing of ours outlives the main process: a signal or a plain exit
// takes the helpers (git, gh, language servers) with it. Children stay in
// our process group, so a group kill from outside gets them as well.
process.on('exit', () => serverMain?.exiting())
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(signal, () => {
    serverMain?.signalled()
    process.exit(0)
  })
}
