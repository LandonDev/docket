import { createComputerBanner } from './computerBanner'
import { computerBannerHooks } from './server/computer/hold'
import { app, shell, dialog, net, BrowserWindow, Notification, ipcMain, powerMonitor, powerSaveBlocker } from 'electron'
import { homedir } from 'os'
import { flushCompileCache, getCompileCacheDir } from 'node:module'
import { pruneCompileCache } from './compileCachePrune'
import { bootMark } from './server/boot'
import { installsOnQuit, noteInstallOnQuit, registerUpdates, selfUpdate, setCodeStatus, updater } from './update'
import { Keeper, seamFor, startKeeper } from './keeper'
import { codeBoot } from './codeBoot'
import { appRoot, outFile } from './server/appRoot'
import { SERVICE_FILE } from '@shared/servers/service'
import { serviceRuntime } from './server/servers/launch'
import { servicePlace } from './server/servers/place'
import { ALIAX_DATA_DIR, SHARED_ALIAX_DATA_DIR, configureAliax, upstream } from './aliax'
import { borrowsVault } from './server/addons/addonGrants'
import { loadEnvironment, takeIdentity } from './server/remote/environment'
import { identityHeldWhileRunning } from './copyChoiceBoot'
import type { HardwareRead, HardwareSaid } from '../shared/hardware'
import { aliaxCallCounts, registerAliaxHandlers, registerAliaxPages, vaultStartFreshHooks } from './aliaxPages'
import { givenComputerHooks } from './server/devices/given'
import { registerAppshotIpc, startAppshots } from './appshots'
import { EditorLauncher, defaultEditorLaunchDeps, editorChoice, type EditorTarget } from './editorLaunch'
import { isProdData } from './server/processGuard'
import { startServer, type RunningServer } from './server'
import { listEnvironments } from './server/remote/environments'
import { parseMirrorWrite, type LaunchMirrorSnapshot, type MirrorWrite } from '@shared/launchMirror'
import { forgetUnsavedHosts } from './bootMirror'
import { deferred } from './desktopBoot'
import { preconnectAccount } from './server/preconnect'
import { spawnExecBrokerChild } from './execBrokerSpawn'
import { spawnGatewayChild } from './gatewaySpawn'
import { spawnAddonHostChild } from './addonHostSpawn'
import { mayClaimShim, releaseGateway } from './server/gateway'
import { killTrackedChildren } from './server/spawnBudget'
import { handleAssetRequest, pagesRoot, setRemoteMedia, setRemotePages } from './assets'
import { personsDesktop, publishLocalPort, unpublishLocalPort } from './headless'
import { declareUserActivity, MacPresenceWatcher, macScreenReader, presenceFromEnv, screenOfIdleState } from './presence'
import { AttentionWatcher } from './attention'
import { noticeWakes } from './wakeNotice'
import { PersonIdle } from './personIdle'
import { htmlPreviewer } from './htmlPreview'
import { setPageHost } from './htmlPage'
import { setHtmlPreviewer, setHtmlRenderRoot } from './server/htmlRender'
import { killAllPtys, killPtysForOwner, listPtys, ptyFlowCounters, registerPty } from './pty'
import { clickMenuItem } from './menu'
import { registerTray } from './tray'
import { registerMastersIpc } from './mastersIpc'
import { registerCapture } from './capture'
import { registerPresent } from './present'
import { queueNextPick } from './dialogs'
import { registerDownloads } from './downloads'
import { registerDrafts } from './drafts'
import { dragOutPaths } from './dragOut'
import { createWindow, describeWindows, isAppWindow, launchSlots, onOwnerClosed, targetWindow } from './windows'
import { setSignInParent } from './aliax/signInWindow'
import { aboutPanelOptions, buildInfo } from './buildInfo'
import { registerRevealWindow } from './revealWindow'
import { APP_NAME } from '../shared/appName'
import { LaunchSnapshotWriter, buildLaunchSnapshot, launchSnapshotPath } from './launchSnapshot'
import { recordLaunchSnapshot, recordWindowLine } from './server/stalls'
import { setWindowLog } from './windowRescue'
import { LAUNCH_SNAPSHOT_TOUCH } from '../shared/bootChannels'
import { windowSecret } from './windowSecret'
import { hisOwnData, holdOwnerKey, ownerKeyFor } from './ownerKey'
import type { LaunchRow } from '../shared/launchSnapshot'

/**
 * The server's half of main (docs/agents/launch-code-caches.md "Boot order"): everything the boot shell (index.ts)
 * loads only once the first window has painted, or 600 ms after it is up. The server, the accounts vault, the
 * terminals, the updater, presence and every handler that needs any of them. A window's call to one of these
 * handlers made sooner waits in the preload's gate (src/preload/ipc.ts) until `handlersIn` opens it.
 */
export type ShellHooks = {
  headless: boolean
  /** The machine as the shell read it, from its cache or afresh (hardwareId.ts); `verifyHardware` reads afresh. */
  hardware: HardwareRead | null
  verifyHardware: () => Promise<HardwareRead>
  defaultUserData: string
  dbPath: string
  /** Work is on for this host, as the launch snapshot or the boot's mirror read said. */
  workOn: boolean
  windowUp: Promise<void>
  /** The running server, for the handlers that wait for it (the shell resolves it in serverUp). */
  serverUp: Promise<RunningServer>
  handoffWindowReady: () => void
  /** Every handler is registered: the preload's waiting calls go. */
  handlersIn: () => void
}

let hooks!: ShellHooks
let server: RunningServer | null = null
let presence: MacPresenceWatcher
let personIdle: PersonIdle | null = null
let revealWindow: ReturnType<typeof registerRevealWindow> | undefined
let machine: { said: HardwareSaid | null; copied: boolean; bundle?: string } | undefined
/** Open at login and keep running (keeper.ts), built with the server. */
let keeper: Keeper | null = null
/** Windows only: the updater shut the app's work down before it started the installer, so before-quit has nothing left to do. */
let stoppedForInstall = false
/** The launch snapshot's writer, made with the server. */
let snapshot: LaunchSnapshotWriter | null = null

/** The accounts pages' hooks are in: their handlers' waiting calls run. */
const aliaxPagesReady = deferred<void>()

/** Node writes the compile cache (boot.ts) to disk only at its own exit, which
 *  Electron's quit never reaches: flush once boot has settled, and again in
 *  before-quit for modules required lazily since. No-ops when the cache is off. */
const FLUSH_AFTER_MS = 10_000
/** The compile cache's prune waits for a quiet minute after the flush. */
const PRUNE_AFTER_MS = 60_000

/** Loads the rest of main's work and starts the server. */
export function startMain(shellHooks: ShellHooks): Promise<RunningServer> {
  hooks = shellHooks
  bootMark('server-main')
  prepare()
  registerWindowHandlers()
  hooks.handlersIn()
  const { headless } = hooks
  const prodData = isProdData(app.getPath('userData'), hooks.defaultUserData)
  // His own data by any name its folder has had: where no owner key is taken and no copy's concession made (ownerKey.ts).
  const hisData = hisOwnData(app.getPath('userData'), hooks.defaultUserData)
  // The copy's owner key, read once and taken out of the environment, so no thread or child of the copy inherits it.
  const ownerKey = ownerKeyFor(process.env, hisData)
  holdOwnerKey(process.env, (put) => app.once('quit', put))
  // Open at login and keep running (keeper.ts): the installed app on a Mac or a PC, never a dev build or the box.
  keeper = startKeeper(
    new Keeper(
      seamFor({
        platform: process.platform,
        packaged: app.isPackaged,
        headless,
        userData: app.getPath('userData'),
        execPath: process.execPath,
        loginItem: (on, name) => app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, name })
      }),
      app.getPath('userData')
    )
  )
  // A logout or a power-off quits the app as Cmd-Q does; the keeper must open it again at the next login.
  if (process.platform === 'darwin') powerMonitor.on('shutdown', () => keeper?.leaving('shutdown'))
  if (!headless) powerMonitor.on('resume', () => server?.woke())
  return startServer(hooks.dbPath, {
    prodData,
    // What the app's own window says on the local socket to be known as his (windowSecret.ts); a headless host has no window.
    windowSecret: headless ? undefined : windowSecret,
    // What a proof's script says there on an isolated copy (ownerKey.ts); a host on his own data has none.
    ownerKey,
    copy: !!process.env.TEMP_CODE_USER_DATA && !hisData,
    servers: serviceRuntime({
      place: servicePlace({ platform: process.platform, headless, hisData, userData: app.getPath('userData') }),
      program: process.execPath,
      args: app.isPackaged ? [] : [appRoot()],
      file: outFile(...SERVICE_FILE.split('/')),
      tree: codeBoot()?.running?.commit
    }),
    // An isolated instance on the installed app's vault never removes an add-on's grant from it (addonGrants.ts).
    borrowedVault: borrowsVault({ isolated: !!process.env.TEMP_CODE_USER_DATA, prodData, vault: ALIAX_DATA_DIR, shared: SHARED_ALIAX_DATA_DIR }),
    // Counted from the code that runs, never app.getAppPath(): under a code-only update that is the
    // bundle, and its out/ is the older one (docs/agents/code-only-updates.md).
    appPath: appRoot(),
    claimShim: mayClaimShim({ isPackaged: app.isPackaged }),
    assets: handleAssetRequest,
    watchMaster: !headless,
    // The gateway's byte path runs in a utility process of its own, on the Mac and on the headless box alike.
    spawnGatewayChild,
    // So do the add-on registry's downstream MCP servers: the add-on host's own process (addonHostSpawn.ts).
    spawnAddonHost: spawnAddonHostChild,
    // An add-on's sign-in and its values' probe ride the provider fetch; the sign-in opens the person's browser.
    addonFetch: (input, init) => upstream().fetch(input, init),
    openExternal: (url) => shell.openExternal(url),
    // So do the helper children (git, gh, ps): the exec broker forks them, never this process.
    // TEMP_CODE_EXEC_BROKER=0 keeps them here (the before side of scripts/e2e-exec-broker.ts).
    spawnExecBroker: process.env.TEMP_CODE_EXEC_BROKER === '0' ? undefined : spawnExecBrokerChild,
    // Its pre-connect when it falls back into this process (three exits in a minute).
    preconnect: (provider, account) => void preconnectAccount(provider, account, { upstream: upstream() }),
    // A release this app published, or the box's word that one landed, is fetched at once (update.ts).
    selfUpdate: headless ? undefined : (version) => selfUpdate(version),
    // A code-only update from a linked host is staged for boot.ts and offered on the update row (codeUpdates.ts).
    code: headless ? undefined : { boot: codeBoot(), onStatus: setCodeStatus },
    // An update without a click (D2): installed once idle, or on another of his computers' word (server/updateIdle.ts).
    updater: headless ? undefined : updater,
    docketInFront: () => BrowserWindow.getFocusedWindow() !== null,
    keeper,
    presence,
    revealWindow,
    personIdle: personIdle ?? undefined,
    machine,
    // A host turned this computer away as another's: start again into the copy's choice.
    identityHeld: (host, words) => identityHeldWhileRunning({ headless, host, words }),
    // `tc-local identity.own`: this data becomes this machine's (a headless host's copy keeps running as it is).
    ownIdentity: () => {
      const took = takeIdentity(app.getPath('userData'), hooks.hardware)
      if (took && machine) machine.copied = false
      return took
    },
    tell: (words) => {
      if (Notification.isSupported()) new Notification({ title: APP_NAME, body: words }).show()
    },
    // The display stays awake while threads work (server/keepAwake.ts): a Mac or a Windows PC with a desktop.
    keepAwake:
      (process.platform === 'darwin' || process.platform === 'win32') && !headless
        ? {
            blocker: {
              start: () => powerSaveBlocker.start('prevent-display-sleep'),
              stop: (id) => powerSaveBlocker.stop(id)
            },
            power: {
              onBattery: () => powerMonitor.isOnBatteryPower(),
              onChange: (listener) => {
                powerMonitor.on('on-ac', listener)
                powerMonitor.on('on-battery', listener)
              }
            }
          }
        : undefined,
    // Work's code loads at once only while Work is on for this host; else once the first window is up (load.ts).
    workAfter: hooks.workOn ? undefined : hooks.windowUp
  })
}

/** The server's half of what used to run after ready: the vault, presence and the previewer. */
function prepare(): void {
  const { headless } = hooks
  // A sign-in window opens over the app window in front.
  setSignInParent(targetWindow)
  // About: "Version 1.0.N (abc1234)" and the copyright, not Electron's defaults.
  // Under a code-only update: the bundle's version plus the commit that runs (codeChoice.ts).
  if (!headless) {
    const boot = codeBoot()
    app.setAboutPanelOptions(aboutPanelOptions(buildInfo(appRoot()), boot?.running ? { bundleVersion: boot.bundle.version, commit: boot.running.commit } : null))
  }
  // Agent HTML pages: stored under userData, previewed in the hidden window.
  setHtmlRenderRoot(pagesRoot())
  setHtmlPreviewer(htmlPreviewer)
  // The id, with the stamp of the machine this launch runs on kept beside it (remote/environment.ts). The core
  // compares every profile's owner to the id (aliax-core sync.ts).
  const environment = loadEnvironment(app.getPath('userData'), hooks.hardware)
  // The signed bundle's version: under a code-only update `build` is the staged code's, the bundle's stays.
  machine = { said: environment.said, copied: environment.copied, bundle: codeBoot()?.bundle.version ?? app.getVersion() }
  configureAliax(environment.id)
  // This host's screen and power state for the relay (presence.ts): a Mac
  // with a desktop follows powerMonitor and reads the lock once at boot; a
  // headless host or another platform reports unknown/awake, and either
  // takes TEMP_CODE_PRESENCE on an isolated instance.
  // The person's idle time with computer use's own session-tier input taken out (personIdle.ts): the
  // scheduler and attention both read it, so a step the app posts never reads as the person coming back.
  personIdle = headless ? null : new PersonIdle(powerMonitor)
  const fromEnv = presenceFromEnv(process.env)
  presence = new MacPresenceWatcher({ initial: { screen: 'unknown', power: 'awake', ...fromEnv } })
  if (process.platform === 'darwin' && !headless) {
    // A passwordless screen saver is told from a lock by its facts (shared/screenState.ts); dismissing it
    // declares user activity, which is the app's own input, never the person coming back.
    const declare = declareUserActivity()
    if (!fromEnv.screen) {
      presence.useMac(macScreenReader(), async () => {
        const armedAt = Date.now()
        const idleAtArmMs = powerMonitor.getSystemIdleTime() * 1000
        const own = personIdle?.beginOwn()
        try {
          await declare()
        } finally {
          own?.end([{ armedAt, idleAtArmMs, lastInputAt: Date.now() }])
        }
      }, () => (personIdle ?? powerMonitor).getSystemIdleTime())
    }
    presence.attach(powerMonitor)
    if (!fromEnv.screen) void presence.readInitialLock()
  }
  if (process.platform === 'win32' && !headless) {
    // Windows says its lock and its sleep through powerMonitor alone, and a lock there is always a lock:
    // there is no passwordless saver to tell from one, so no reader and nothing to dismiss.
    if (!fromEnv.screen) presence.set({ screen: screenOfIdleState(powerMonitor.getSystemIdleState(1)) })
    presence.attach(powerMonitor)
  }
  // Whether the person is at this machine (attention.ts): the renderer names its focused thread only then.
  const attention = new AttentionWatcher(presence, personIdle ?? { getSystemIdleTime: () => 0 })
  ipcMain.handle('app:attention', () => attention.isPresent())
  if (!headless) {
    attention.onChange((present) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send('app:attention', present)
    })
    attention.start()
    noticeWakes(powerMonitor, () => BrowserWindow.getAllWindows())
  }
  if (process.platform === 'darwin' && !headless) computerBannerHooks.current = createComputerBanner()
  revealWindow = personsDesktop() ? registerRevealWindow(ipcMain, {
    target: targetWindow,
    presence: () => presence.snapshot(),
    dismissSaver: () => presence.dismissSaver(),
    onReady: () => {
      if (presence.snapshot().screen === 'unknown') void presence.refresh().then(hooks.handoffWindowReady)
      else hooks.handoffWindowReady()
    }
  }) : undefined
}

/** The handlers that need the server or a heavy module; the shell registered the window's own (bootChannels.ts). */
function registerWindowHandlers(): void {
  const { headless, serverUp } = hooks
  if (!headless) {
    // Windows: the installer cannot replace a file a running child holds open, so "Restart to update" shuts
    // the app's work down before it starts the installer (update.ts); before-quit then has nothing left to do.
    registerUpdates({
      endServers: () => server?.servers.endForInstall(),
      beforeInstall:
        process.platform === 'win32'
          ? () => {
              stoppedForInstall = true
              shutDown()
            }
          : undefined
    })
  }
  // The accounts pages' handlers: a call made before the server is up waits for its hooks (aliaxPages.ts).
  registerAliaxHandlers(aliaxPagesReady.promise)
  registerPty()
  // A closed window's terminals go with it.
  onOwnerClosed(killPtysForOwner)
  if (!headless) registerPresent()
  registerDownloads()
  // Drafts his windows journal while he edits (drafts.ts): under this computer's own data, for app windows alone.
  void registerDrafts(app.getPath('userData'), isAppWindow).catch((err: unknown) => console.error('[drafts] not registered', err))
  if (!headless) {
    // The menu bar item (tray.ts): his live masters with the window closed; a Mac's alone, and his to turn off.
    registerTray(serverUp)
    // The windows' Masters page reads the same masters (mastersIpc.ts), whatever the menu bar's setting says.
    registerMastersIpc(serverUp)
    // Capture from anywhere (capture.ts): his key opens the capture window while Work is on here.
    registerCapture(serverUp.then((running) => ({ work: running.workSwitch, port: () => running.port })))
  }
  if (!app.isPackaged) registerDebug()
  // A window announces appshot-ready once, as it mounts: its listener exists before the first window does.
  // A proof's stand-in engine (TEMP_CODE_AIM_ENGINE) runs capture on any platform.
  if ((process.platform === 'darwin' || process.env.TEMP_CODE_AIM_ENGINE) && !headless) registerAppshotIpc()
  ipcMain.on('launch-mirror:write', async (_e, raw: MirrorWrite | string) => {
    try {
      const write = parseMirrorWrite(raw)
      if (!write) return
      await (await serverUp).launchMirror.write(write)
      snapshot?.touch()
    } catch (err) {
      console.error('[launch-mirror] write failed', err)
    }
  })
  // A window saved its layout: the launch snapshot follows it.
  ipcMain.on(LAUNCH_SNAPSHOT_TOUCH, () => snapshot?.touch())
  ipcMain.handle('pick-directory', async (_e, defaultPath?: string) => {
    const res = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: defaultPath || homedir()
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  ipcMain.handle('reveal-in-finder', (_e, path: string) => {
    shell.showItemInFolder(path)
  })
  // Files dragged out of the Files place to the desktop (dragOut.ts): the system carries real files of this machine.
  ipcMain.handle('drag-files-out', async (e, paths: unknown) => {
    const files = await dragOutPaths(paths)
    if (!files) return false
    const icon = await app.getFileIcon(files[0]!).catch(() => null)
    if (!icon || icon.isEmpty()) return false
    e.sender.startDrag({ file: files[0]!, files, icon })
    return true
  })
  // The user's editor (editorLaunch.ts): only where a window can be, so a
  // headless box answers null and the renderer hides the item.
  const editorLauncher = headless ? null : serverUp.then((s) => new EditorLauncher(defaultEditorLaunchDeps(s.store)))
  // a server that did not start answers each editor call with its error (onServerFailed)
  editorLauncher?.catch(() => undefined)
  ipcMain.handle('editor-config', async () => (await editorLauncher)?.config() ?? null)
  ipcMain.handle('editor-set', async (_e, choice: unknown) => {
    const launcher = await editorLauncher
    launcher?.setChoice(editorChoice(typeof choice === 'string' ? choice : null))
    launcher?.refresh()
  })
  ipcMain.handle('editor-open', async (_e, target: EditorTarget) => {
    const launcher = await editorLauncher
    if (!launcher) throw new Error('No editor on this host')
    if (typeof target?.path !== 'string' || !target.path) throw new Error('A path is needed')
    return launcher.open({
      path: target.path,
      line: typeof target.line === 'number' ? target.line : undefined,
      column: typeof target.column === 'number' ? target.column : undefined
    })
  })
}

/** What the launch mirror holds now, from the server's own connection. */
export function serverMirror(running: RunningServer): LaunchMirrorSnapshot {
  const environments = listEnvironments(running.store).map((row) => ({
    id: row.id,
    name: row.name,
    routes: row.routes.map((r) => ({ url: r.url, kind: r.kind })),
    ...(row.keyId !== undefined ? { keyId: row.keyId } : {}),
    ...(row.platform ? { platform: row.platform } : {})
  }))
  return running.launchMirror.snapshot(environments)
}

/** The launch snapshot's writer over the running server's reads (launchSnapshot.ts). */
function snapshotWriter(running: RunningServer): LaunchSnapshotWriter {
  return new LaunchSnapshotWriter({
    path: launchSnapshotPath(app.getPath('userData')),
    note: recordLaunchSnapshot,
    collect: (whole) => {
      const { slots, focused } = launchSlots()
      return buildLaunchSnapshot({
        version: app.getVersion(),
        workOn: running.workSwitch.enabled(),
        mirror: whole ? serverMirror(running) : null,
        slots,
        focused,
        layout: (slot) => {
          try {
            return running.store.getWorkspaceSnapshot(slot)
          } catch {
            return null
          }
        },
        meta: (id) => running.registry.get(id) as ({ id: string } & Record<string, unknown>) | null,
        rows: (id, limit) => running.registry.lastEvents(id, limit) as LaunchRow[]
      })
    }
  })
}

/** The server did not start: every call waiting for it hears the error. The shell ends the process. */
export function serverFailed(err: unknown): void {
  aliaxPagesReady.reject(err)
}

/** Everything that needs the running server; the windows are already up. */
export function onServerUp(running: RunningServer): void {
  // The window watch's lines reach stalls.log from here on; what it held until now goes first (windowRescue.ts).
  setWindowLog(recordWindowLine)
  const { headless } = hooks
  bootMark('server-returned')
  server = running
  if (!headless) {
    // No read of the mirror forgets a host: the ones no longer saved leave it here, once a run.
    // Best effort: a failed delete must not skip the accounts pages, appshots or the rest below.
    forgetUnsavedHosts(running.launchMirror, () => ['local', ...listEnvironments(running.store).map((row) => row.id)])
    // Master's release.json again when a window comes forward after fifteen idle minutes (deployDrift.ts).
    app.on('browser-window-focus', () => {
      running.masterRelease.focus()
      running.hostFacts.focus()
    })
    // The next launch paints from what this one holds now (launchSnapshot.ts), and again after each change.
    snapshot = snapshotWriter(running)
    snapshot.touch()
  }
  setRemotePages({ environmentId: running.environmentId, read: running.remotePage })
  setPageHost(running.environmentId)
  setRemoteMedia({ environmentId: running.environmentId, read: running.remoteMedia })
  // A throw here once ended the boot before the rest of it ran (2026-11-23, a refused watch);
  // the accounts pages are not worth the windows, the terminals and the remote port.
  try {
    registerAliaxPages(running)
  } catch (err) {
    console.error('[boot] the accounts pages did not register; the boot goes on:', err)
  } finally {
    aliaxPagesReady.resolve()
  }
  // A given computer's pins and identity went with the old vault: it is no longer given (devices/given.ts).
  vaultStartFreshHooks.push(() => givenComputerHooks.current?.startFresh())
  if ((process.platform === 'darwin' || process.env.TEMP_CODE_AIM_ENGINE) && !headless) startAppshots(running, createWindow, () => serverMirror(running))
  // The shell answered with the machine it read last time: read it afresh now, kept for the next launch.
  void hooks.verifyHardware().then((read) => {
    if (read.stamp !== hooks.hardware?.stamp) console.warn('[hardware] the kept read was not this machine’s; the next launch uses the new one')
  })

  if (headless) {
    // No window: the local socket's port goes to a file for an operator on
    // the host (scripts/box/tc-local.mjs); the renderer would get it over IPC.
    const file = publishLocalPort(app.getPath('userData'), running.port)
    console.log(`[headless] serving on 127.0.0.1:${running.port} (${file}); remote port ${running.remote?.port ?? 'off'}`)
  } else {
    void import('./printOut').then((m) => m.registerPrintOut()).catch((err: unknown) => console.error('[print] not registered', err))
  }
  setTimeout(() => {
    flushCompileCache()
    // Builds that no longer run leave entries behind; the box gets a new build folder at every deploy.
    const dir = getCompileCacheDir()
    if (dir) setTimeout(() => console.log(`[boot] compile-cache pruned ${pruneCompileCache(dir)}`), PRUNE_AFTER_MS).unref()
  }, FLUSH_AFTER_MS).unref()
}

/** A window slot is gone for good: its layout goes, and the launch snapshot with it. */
export function dropSnapshot(slot: string): void {
  void hooks.serverUp
    .then((s) => {
      s.store.dropWorkspaceSnapshot(slot)
      snapshot?.touch()
    })
    .catch(() => undefined)
}

/** Dev-only hooks so the CDP exit test can drive things a page cannot. */
function registerDebug(): void {
  ipcMain.handle('debug:menu-click', (e, id: string) =>
    clickMenuItem(String(id), BrowserWindow.fromWebContents(e.sender))
  )
  ipcMain.handle('debug:dock-badge', () => (app.dock ? app.dock.getBadge() : null))
  ipcMain.handle('debug:window-title', (e) => BrowserWindow.fromWebContents(e.sender)?.getTitle())
  ipcMain.handle('debug:pty-flow', () => ptyFlowCounters())
  ipcMain.handle('debug:windows', () => describeWindows())
  ipcMain.handle('debug:ptys', () => listPtys())
  ipcMain.handle('debug:aliax-calls', () => aliaxCallCounts())
  ipcMain.handle('debug:next-pick', (_e, paths: string[]) => queueNextPick(paths.map(String)))
  // The old renderer's CSP forbids tempcode-asset:, so the scheme is
  // exercised from main instead.
  ipcMain.handle('debug:asset-fetch', async (_e, url: string) => {
    try {
      const res = await net.fetch(String(url))
      return { status: res.status, body: (await res.text()).slice(0, 200) }
    } catch (e) {
      return { status: 0, body: `threw ${(e as Error).message}` }
    }
  })
}

/** What a certain quit does to the app's own work; before-quit's, unless the updater ran it already. */
export function quitting(): void {
  if (!stoppedForInstall) shutDown()
}

function shutDown(): void {
  flushCompileCache()
  // The next launch paints from what is on screen now, and from the thread list as it stands.
  snapshot?.finish()
  // His own quit clears the keeper's marker; a shutdown, an install or a restart keeps it.
  keeper?.quitting({ installs: installsOnQuit() })
  // A downloaded release installs on this quit (Squirrel does that on its
  // own); remember it so the next boot can tell whether it landed.
  noteInstallOnQuit()
  server?.servers.leaving(installsOnQuit())
  // Threads mid-turn are remembered before their harnesses go: the next
  // boot resumes them (server/resumeAfterBoot.ts).
  recordResumeAfterBoot()
  // The server outlives every window and dies only here, with the PTYs
  // and every helper process it started.
  // The shim marker goes back to Aliax first: the async close may not finish.
  releaseGateway()
  if (hooks.headless) unpublishLocalPort(app.getPath('userData'))
  killAllPtys()
  void server?.close()
  killTrackedChildren()
}

/** The threads mid-turn right now, written for the next boot to resume
 *  (sessions.ts recordForResume). Synchronous: both callers exit at once.
 *  Never throws — a failed record must not keep the process from quitting. */
function recordResumeAfterBoot(): void {
  try {
    const ids = server?.registry.recordForResume() ?? []
    if (ids.length) console.log(`[resume] ${ids.length} thread(s) mid-turn recorded for the next boot`)
  } catch (error) {
    console.error('[resume] could not record threads mid-turn:', error)
  }
}

/** A plain exit: the helpers go with the process. */
export function exiting(): void {
  releaseGateway()
  killTrackedChildren()
}

/** A signal: threads mid-turn are recorded, then every helper and terminal goes. */
export function signalled(): void {
  snapshot?.finish()
  server?.servers.leaving(installsOnQuit())
  recordResumeAfterBoot()
  releaseGateway()
  killAllPtys()
  killTrackedChildren()
}
