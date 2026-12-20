import { app, globalShortcut, ipcMain, nativeImage, nativeTheme, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { is } from '@electron-toolkit/utils'
import { nanoid } from 'nanoid'
import { AimTargetSchema, engineArgs, logLine, type AimDone, type AimTarget, type Capture } from '@shared/aim'
import { sourceKey } from '@shared/aimTarget'
import type { AppshotSettings } from '@shared/appshots'
import type { LaunchMirrorSnapshot } from '@shared/launchMirror'
import { APP_HOST, APP_SCHEME } from '../appScheme'
import { isAccelerator } from '../capture'
import { hostLabel } from '../hostLabel'
import { outFile } from '../server/appRoot'
import { computerBinaryPath } from '../server/computer/binary'
import { DraftStore } from './drafts'
import { AimEngine } from './engine'
import { AimPanel } from './panel'
import { AimSession } from './session'
import { livePicks, offered, targetList, withPick, type Front, type TargetPick, type TargetList } from './targets'
import { KeyHold, type KeyState } from './triggers'

const exec = promisify(execFile)

/**
 * Capture on this computer (docs/agents/capture.md): the engine's child, the
 * drafts, the sheet's window and the triggers, wired to one `AimSession`.
 * The double ⌘ is the engine's own watch; the settable key, the menu bar
 * item, the menu and Docket's own door (`appshots.aim()` in a window's
 * preload) all call `beginAim`. Nothing here sends a capture: the sheet's
 * page does, on his Send, through the client code a composer uses.
 */

export interface AimHost {
  registry: {
    getAppshotSettings(): AppshotSettings
    setAppshotSettings(settings: AppshotSettings): void
    onAppshotSettings(fn: (settings: AppshotSettings) => void): () => void
    getThreadDefaults(workspaceId: string | null): { reportTo?: { environmentId: string; sessionId: string } } | null
  }
  port(): number
  mirror(): LaunchMirrorSnapshot
  /** This copy may hear the double ⌘: the installed app, or a dev copy told to (TEMP_CODE_APPSHOTS=1). */
  armed: boolean
  /** An instant shot's window, into a composer as an appshot is; `take` moves the engine's picture to a path. */
  shot(done: AimDone, take: (to: string) => boolean): void
  /** The base has no engine: the old helper's watch takes the double ⌘. */
  legacy(): void
  /** The old helper's shot, for the key and the menu on a base with no engine. */
  legacyShot(): void
  /** Every copy of Docket's processes: their windows are asked about, never hit tested. */
  pids(): Promise<number[]>
}

/** The engine's program: a dev copy's stand-in (TEMP_CODE_AIM_ENGINE, which a packaged app ignores), else this Mac's
 *  tc-computer; none elsewhere. */
export function engineCommand(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (path: string) => boolean = existsSync, packaged: boolean = app.isPackaged): string | null {
  if (env.TEMP_CODE_AIM_ENGINE && !packaged) return env.TEMP_CODE_AIM_ENGINE
  if (platform !== 'darwin') return null
  const bin = computerBinaryPath(env, platform)
  return exists(bin) ? bin : null
}

export function aimUrl(scheme: 'dark' | 'light'): string {
  const dev = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
  return dev ? `${dev.replace(/\/$/, '')}/aim.html?scheme=${scheme}` : `${APP_SCHEME}://${APP_HOST}/aim.html?scheme=${scheme}`
}

/** The sheet wears the system's light or dark: it is in no workspace. A proof may hold it to one (TEMP_CODE_AIM_SCHEME). */
function sheetDark(): boolean {
  const held = process.env.TEMP_CODE_AIM_SCHEME
  return held === 'dark' || held === 'light' ? held === 'dark' : nativeTheme.shouldUseDarkColors
}

interface AimFile {
  picks: Record<string, TargetPick>
}

const aimFilePath = (): string => join(app.getPath('userData'), 'aim.json')

function readPicks(): AimFile['picks'] {
  try {
    return livePicks((JSON.parse(readFileSync(aimFilePath(), 'utf8')) as Partial<AimFile>).picks, Date.now())
  } catch {
    return {}
  }
}

/** The System Settings panes the sheet may open, by what the engine refused for. A page never names an address. */
const PANES: Readonly<Record<string, string>> = {
  'screen-recording': 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
}

let front: Front | null = null
/** The computers no capture goes to (given or managed), as his window last named them. */
let fenced: ReadonlySet<string> = new Set()
let running: { session: AimSession; engine: AimEngine | null; panel: AimPanel; key: KeyHold; host: AimHost; unsupported: boolean; pendingBegin: boolean } | null = null

/** A Docket window says which thread it has in front (preload `appshots.front`). Kept from before the server is up. */
export function registerAimFront(): void {
  ipcMain.on('aim:front', (_e, value: unknown, fence: unknown) => {
    if (Array.isArray(fence)) fenced = new Set(fence.filter((id): id is string => typeof id === 'string').slice(0, 64))
    const v = value as Partial<Front> | null
    if (!v || typeof v.environmentId !== 'string' || typeof v.sessionId !== 'string') {
      front = null
      return
    }
    const report = v.reportTo && typeof v.reportTo.environmentId === 'string' && typeof v.reportTo.sessionId === 'string' ? v.reportTo : null
    front = { environmentId: v.environmentId, sessionId: v.sessionId, reportTo: report }
  })
  // The door every trigger of a window uses: the menu's Capture, One Docket's button, a proof over CDP.
  ipcMain.handle('aim:begin', () => beginAim())
  ipcMain.handle('aim:key:get', () => keyState())
  ipcMain.handle('aim:key:set', (_e, key: unknown) => setKey(key))
}

function keyState(): KeyState & { available: boolean } {
  if (!running) return { key: null, held: false, error: null, available: false }
  return { ...running.key.state(running.host.registry.getAppshotSettings().key), available: !running.unsupported && (running.engine !== null || engineCommand() !== null) }
}

/** His key, set from Settings: kept only when this computer could hold it, so a key another app holds changes nothing. */
function setKey(key: unknown): KeyState & { available: boolean } {
  if (!running) return keyState()
  if (key !== null && (typeof key !== 'string' || !isAccelerator(key))) return { ...keyState(), error: 'Not a key this computer can hold' }
  const settings = running.host.registry.getAppshotSettings()
  if (!running.key.set(key as string | null)) return { ...keyState(), error: running.key.state(settings.key).error }
  running.host.registry.setAppshotSettings({ ...settings, key: key as string | null })
  return keyState()
}

/** Whether capture runs on this computer: what offers it in the menu bar item. */
export function aimAvailable(): boolean {
  return running !== null && (running.engine !== null || running.unsupported)
}

/** Aim now. False when capture is not on this computer. */
export function beginAim(): boolean {
  const r = running
  if (!r) return false
  if (r.unsupported) {
    r.host.legacyShot()
    return true
  }
  if (!r.engine) return false
  if (!r.engine.ready) {
    // A dev copy starts its engine at the first ask; the aim begins when the engine says it is up. Its sheet is made
    // now too, hidden, so the first mark shows a page that is already painted, as in the installed app.
    r.pendingBegin = true
    r.engine.start()
    r.panel.warm(0)
    return true
  }
  return r.session.begin()
}

/** Every draft on this computer, newest first: the list of what he asked for reads it (`aim.drafts`). */
export function aimDrafts(): Capture[] {
  return drafts?.list() ?? []
}

let drafts: DraftStore | null = null

export function startAim(host: AimHost): void {
  if (running) return
  const command = engineCommand()
  const store = new DraftStore(join(app.getPath('userData'), 'captures'))
  drafts = store
  const swept = store.sweep(Date.now())
  if (swept > 0) console.info(logLine('swept', null, `drafts=${swept}`))

  const panel = new AimPanel({
    url: aimUrl,
    preload: outFile('preload', 'aim.js'),
    dark: sheetDark,
    frame: (frame) => void engine?.write({ type: 'panel', ...(frame ? { frame } : {}) })
  })

  const session = new AimSession({
    write: (input) => engine?.write(input) ?? false,
    drafts: store,
    now: () => Date.now(),
    newId: () => nanoid(12),
    takenOn: () => hostLabel(),
    onDouble: () => host.registry.getAppshotSettings().onDouble,
    sheet: { show: (marks) => panel.show(marks), showInactive: () => panel.showInactive(), hide: () => panel.hide(), push: (state) => panel.push(state) },
    shot: (done) => host.shot(done, (to) => store.moveOut(done, to)),
    remember: (capture, target) => {
      const key = sourceKey(capture)
      if (!key || target.kind !== 'thread') return
      try {
        writeFileSync(aimFilePath(), JSON.stringify({ picks: withPick(readPicks(), key, { environmentId: target.environmentId, sessionId: target.sessionId, at: Date.now() }) } satisfies AimFile), { mode: 0o600 })
      } catch {
        // a pick not kept leads nowhere next time; the rule still answers
      }
    },
    preview: (path) => {
      // a whole display's picture shows on the sheet before it goes (§32.5): a small copy of a draft's own file
      const own = store.own(path)
      if (!own) return null
      const image = nativeImage.createFromPath(own)
      return image.isEmpty() ? null : image.resize({ width: 640, quality: 'good' }).toDataURL()
    },
    log: (line) => console.info(line)
  })

  const settings = (): AppshotSettings => host.registry.getAppshotSettings()
  const engine: AimEngine | null = command
    ? new AimEngine({
        spawn: (args) => spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] }),
        args: () => engineArgs({ out: store.incoming, watch: host.armed && settings().enabled, onDouble: settings().onDouble, acceptPosted: !app.isPackaged && process.env.TEMP_CODE_AIM_POSTED === '1' }),
        onLine: (line) => {
          if (line.type === 'ready') {
            engine?.write({ type: 'pids', pids: [process.pid] })
            void host.pids().then((pids) => engine?.write({ type: 'pids', pids }), () => undefined)
            if (r.pendingBegin) {
              r.pendingBegin = false
              session.begin()
            }
            return
          }
          session.line(line)
        },
        onDown: () => session.down(),
        onUnsupported: () => {
          r.unsupported = true
          console.info(logLine('unsupported'))
          host.legacy()
        }
      })
    : null

  const key = new KeyHold(globalShortcut, () => void beginAim())
  const r = { session, engine, panel, key, host, unsupported: !command && process.platform === 'darwin', pendingBegin: false }
  running = r

  if (!engine) {
    // No engine here (a Mac whose base has no tc-computer): the old helper answers, as before.
    if (process.platform === 'darwin') host.legacy()
    return
  }
  // The installed app, a dev copy told to listen and a proof's stand-in start the engine now; any other dev copy at
  // its first ask, so several dev copies do not each keep an engine.
  if (app.isPackaged || host.armed || (!app.isPackaged && process.env.TEMP_CODE_AIM_ENGINE)) {
    engine.start()
    panel.warm()
  }
  key.set(settings().key)
  host.registry.onAppshotSettings((next) => {
    key.set(next.key)
    engine.restartIfChanged()
  })
  nativeTheme.on('updated', () => panel.scheme(sheetDark()))

  const fromSheet = (e: IpcMainEvent | IpcMainInvokeEvent): boolean => panel.owns(e.sender)
  ipcMain.handle('aim:port', (e) => (fromSheet(e) ? host.port() : null))
  ipcMain.handle('aim:state', (e) => (fromSheet(e) ? session.state() : null))
  // The list last handed to the sheet: a Send goes only where it offered.
  let handed: TargetList | null = null
  ipcMain.handle('aim:targets', (e): TargetList | null => {
    if (!fromSheet(e)) return null
    handed = targetList({
      mirror: host.mirror(),
      front,
      reportTo: host.registry.getThreadDefaults(null)?.reportTo ?? null,
      destination: settings().destination,
      picks: readPicks(),
      capture: session.subject(),
      thisComputer: hostLabel(),
      fenced
    })
    return handed
  })
  ipcMain.handle('aim:send', async (e, req: unknown) => {
    if (!fromSheet(e)) return { ok: false, why: 'gone' }
    const v = (req ?? {}) as { notes?: unknown; note?: unknown; target?: unknown }
    const notes: Record<number, string> = {}
    if (v.notes && typeof v.notes === 'object') for (const [n, text] of Object.entries(v.notes)) if (typeof text === 'string') notes[Number(n)] = text.slice(0, 20_000)
    const target = AimTargetSchema.safeParse(v.target)
    if (target.success && !offered(handed, target.data)) return { ok: false, why: 'target' }
    return session.send({ notes, ...(typeof v.note === 'string' ? { note: v.note.slice(0, 20_000) } : {}), ...(target.success ? { target: target.data } : {}) })
  })
  ipcMain.on('aim:sent', (e, id: unknown, place: unknown, target: unknown) => {
    if (!fromSheet(e) || typeof id !== 'string') return
    const p = place as { environmentId?: unknown; sessionId?: unknown; seq?: unknown } | null
    const t = AimTargetSchema.safeParse(target)
    if (!p || typeof p.environmentId !== 'string' || typeof p.sessionId !== 'string' || !t.success || !offered(handed, t.data)) return
    session.sent(id, { environmentId: p.environmentId, sessionId: p.sessionId, ...(typeof p.seq === 'number' ? { seq: p.seq } : {}) }, t.data as AimTarget)
  })
  ipcMain.on('aim:failed', (e, id: unknown, why: unknown) => {
    if (fromSheet(e) && typeof id === 'string') session.failed(id, typeof why === 'string' ? why : 'failed')
  })
  ipcMain.on('aim:cancel', (e) => {
    if (fromSheet(e)) session.cancel()
  })
  ipcMain.on('aim:size', (e, height: unknown) => {
    if (fromSheet(e) && typeof height === 'number') panel.size(height)
  })
  ipcMain.on('aim:pane', (e, why: unknown) => {
    const pane = fromSheet(e) && typeof why === 'string' && Object.hasOwn(PANES, why) ? PANES[why] : undefined
    if (pane) void shell.openExternal(pane)
  })

  app.on('will-quit', () => {
    key.release()
    engine.stop()
  })
}

/** Every copy of Docket on this Mac, by the searches the appshot's exclude uses. */
export async function docketPids(searches: string[][]): Promise<number[]> {
  const pids = new Set<number>([process.pid])
  for (const args of searches) {
    try {
      const { stdout } = await exec('pgrep', args)
      for (const line of stdout.split('\n')) {
        const pid = Number(line.trim())
        if (pid) pids.add(pid)
      }
    } catch {
      // pgrep exits 1 on no match
    }
  }
  return [...pids]
}
