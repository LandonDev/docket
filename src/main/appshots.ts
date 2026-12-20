import { app, ipcMain, BrowserWindow } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { nanoid } from 'nanoid'
import type { Attachment } from '@shared/events'
import { KNOWN_APP_NAMES } from '@shared/appName'
import { windowTextFile, type AimDone } from '@shared/aim'
import type { LaunchMirrorSnapshot } from '@shared/launchMirror'
import type { RunningServer } from './server'
import { docketPids, registerAimFront, startAim } from './aim'
import { isCaptureWindow } from './captureWindow'
import { bundleFile } from './server/appRoot'
import { targetWindow } from './windows'

const exec = promisify(execFile)

/**
 * Appshots (M10): a Swift helper (resources/native/appshot-helper) watches
 * for a bare double-⌘ tap anywhere on macOS. On the tap we shoot the
 * frontmost window of whatever app the user is in — screenshot + its
 * accessibility text — and hand the result to the renderer as one appshot
 * attachment. The helper runs as our child, so TCC prompts and grants
 * attribute to this app.
 */

const HELPER = bundleFile('resources', 'native', 'appshot-helper')
const ATTACH_DIR = join(homedir(), '.temp-code', 'attachments')
const CAPTURE_TIMEOUT_MS = 20_000

interface CaptureResult {
  appName: string
  windowTitle: string
  text: string
  thin: boolean
  error?: string
}

export interface AppshotPermissions {
  available: boolean
  screen: boolean
  ax: boolean
}

let monitor: ChildProcess | null = null
let backoffMs = 1_000
let capturing = false
let promptedThisBoot = false
/** Appshots that fired before any renderer was listening (fresh window). */
const queue: Attachment[] = []
const ready = new Set<number>()

function available(): boolean {
  return process.platform === 'darwin' && existsSync(HELPER)
}

/** Armed in prod always; in dev only when TEMP_CODE_APPSHOTS=1, so a dev
 *  instance never double-fires next to the installed app. */
function armed(): boolean {
  return available() && (app.isPackaged || process.env.TEMP_CODE_APPSHOTS === '1')
}

async function permissions(prompt: boolean): Promise<AppshotPermissions> {
  if (!available()) return { available: false, screen: false, ax: false }
  try {
    const { stdout } = await exec(HELPER, prompt ? ['permissions', '--prompt'] : ['permissions'])
    const parsed = JSON.parse(stdout)
    return { available: true, screen: !!parsed.screen, ax: !!parsed.ax }
  } catch {
    return { available: false, screen: false, ax: false }
  }
}

/** The pgrep searches that find every copy of the app: the installed one by
 *  each name it has had (Docket, and TempCode for an install from before the
 *  rename) and any dev instance by its checkout's name. */
export function excludeSearches(): string[][] {
  return [...KNOWN_APP_NAMES.map((name) => ['-x', name]), ['-f', 'temp-code']]
}

/** Every temp-code window must be excluded from the pick — the installed
 *  app's and any dev instance's — so a capture over us shoots the window
 *  behind. pgrep over-matches (agent shells in the repo); harmless, they
 *  own no windows. */
async function excludePids(): Promise<string> {
  const pids = new Set<number>([process.pid])
  for (const args of excludeSearches()) {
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
  return [...pids].join(',')
}

/** One window gets the shot: the one in front if it listens, else any
 *  that does. With none ready yet (cold launch) it waits in the queue. */
/** A window's renderer announced its appshot listeners are mounted. The
 *  preload sends it at every registration (each pane that listens, every
 *  remount), so the window is watched for its end once, not once per
 *  announcement: a `destroyed` listener per announcement piled past ten
 *  and Node warned of a leak at boot (V1 §2.10). The queued captures flush
 *  to it. */
export function appshotReady(sender: { id: number; once: (event: 'destroyed', fn: () => void) => unknown; send: (channel: string, payload: unknown) => void }): void {
  if (!ready.has(sender.id)) {
    const id = sender.id
    ready.add(id)
    sender.once('destroyed', () => ready.delete(id))
  }
  while (queue.length > 0) sender.send('appshot', queue.shift())
}

function sendToRenderer(channel: string, payload: unknown): BrowserWindow | null {
  const target = targetWindow()
  const win =
    target && ready.has(target.webContents.id)
      ? target
      : (BrowserWindow.getAllWindows().find((w) => ready.has(w.webContents.id)) ?? null)
  if (!win) {
    if (channel === 'appshot') queue.push(payload as Attachment)
    return null
  }
  win.webContents.send(channel, payload)
  return win
}

async function capture(createWindow: () => void): Promise<void> {
  mkdirSync(ATTACH_DIR, { recursive: true })
  const base = join(ATTACH_DIR, `${nanoid(8)}-appshot`)
  // JPEG capped at 1600px long edge — models reject anything past ~2000px.
  const shot = `${base}.jpg`
  let result: CaptureResult
  try {
    const { stdout } = await exec(
      HELPER,
      ['capture', '--exclude-pids', await excludePids(), '--out', shot],
      { timeout: CAPTURE_TIMEOUT_MS }
    )
    result = JSON.parse(stdout)
  } catch (err) {
    // The helper's one-line JSON error ends up in stdout even on exit 1.
    const stdout = (err as { stdout?: string }).stdout ?? ''
    let code = 'capture-failed'
    try {
      code = JSON.parse(stdout).error ?? code
    } catch {
      /* not JSON — keep generic */
    }
    if (code === 'screen-permission' && !promptedThisBoot) {
      promptedThisBoot = true
      void permissions(true)
    }
    sendToRenderer('appshot-error', { code })
    return
  }
  const name = result.windowTitle
    ? `${result.appName} — ${result.windowTitle}`
    : result.appName
  let textPath: string | undefined
  if (!result.thin && result.text) {
    textPath = `${base}.md`
    // A header so the model knows what this flat dump is — and that the
    // screenshot beside it carries everything visual.
    await writeFile(textPath, windowTextFile(name, result.text))
  }
  deliverAppshot({ kind: 'appshot', path: shot, name, mime: 'image/jpeg', textPath }, createWindow)
}

/** One appshot into a composer: the window in front takes it and comes forward. */
function deliverAppshot(attachment: Attachment, createWindow: () => void): void {
  // The capture window waiting hidden for its key is not a window to show a shot in.
  if (!BrowserWindow.getAllWindows().some((w) => !isCaptureWindow(w))) createWindow()
  const win = sendToRenderer('appshot', attachment) ?? targetWindow()
  if (win?.isMinimized()) win.restore()
  win?.show()
  app.focus({ steal: true })
}

/**
 * The engine's instant shot (his setting: a double ⌘ shoots at once) is today's appshot: the window's picture and
 * its text, into a composer. `take` moves the engine's picture out of capture's own folder.
 */
async function deliverShot(done: AimDone, take: (to: string) => boolean, createWindow: () => void): Promise<void> {
  mkdirSync(ATTACH_DIR, { recursive: true })
  const base = join(ATTACH_DIR, `${nanoid(8)}-appshot`)
  const shot = `${base}.jpg`
  if (!take(shot)) return void sendToRenderer('appshot-error', { code: 'capture-failed' })
  const w = done.window
  const name = w ? (w.title ? `${w.app} — ${w.title}` : w.app) : 'Appshot'
  let textPath: string | undefined
  if (w && !w.thin && w.text) {
    textPath = `${base}.md`
    await writeFile(textPath, windowTextFile(name, w.text))
  }
  deliverAppshot({ kind: 'appshot', path: shot, name, mime: 'image/jpeg', textPath }, createWindow)
}

function startMonitor(server: RunningServer, createWindow: () => void): void {
  const child = spawn(HELPER, ['monitor'], { stdio: ['ignore', 'pipe', 'ignore'] })
  monitor = child
  let buf = ''
  child.stdout.on('data', (chunk: Buffer) => {
    buf += chunk.toString()
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 1)
      let event: { event?: string } = {}
      try {
        event = JSON.parse(line)
      } catch {
        continue
      }
      if (event.event === 'ready') backoffMs = 1_000
      if (event.event !== 'hotkey') continue
      if (!server.registry.getAppshotSettings().enabled || capturing) continue
      capturing = true
      void capture(createWindow).finally(() => {
        capturing = false
      })
    }
  })
  child.on('exit', () => {
    if (monitor !== child) return // superseded or shut down
    monitor = null
    const wait = backoffMs
    backoffMs = Math.min(backoffMs * 2, 30_000)
    setTimeout(() => {
      if (monitor === null && !child.killed) return startMonitor(server, createWindow)
    }, wait).unref()
  })
}

/** The appshot handlers, before the first window opens (index.ts boot order): a window's renderer announces
 *  `appshot-ready` once, when it mounts, and may do so before the server is up. */
export function registerAppshotIpc(): void {
  ipcMain.handle('appshot-permissions', (_e, prompt?: boolean) => permissions(!!prompt))
  // Dev-only: push a fake attachment down the real routing path and report
  // which window took it, so window scoping can be checked without the helper.
  if (!app.isPackaged)
    ipcMain.handle('debug:appshot', () => {
      const path = join(ATTACH_DIR, 'debug-appshot.jpg')
      const attachment: Attachment = { path, name: 'debug-appshot.jpg', mime: 'image/jpeg', kind: 'appshot' }
      return sendToRenderer('appshot', attachment)?.id ?? null
    })
  // The renderer announces its listeners are mounted; queued captures flush.
  ipcMain.on('appshot-ready', (e) => appshotReady(e.sender))
  registerAimFront()
}

/**
 * Capture and the first prompt, once the server is up: they read its appshot settings. The aim engine answers the
 * double ⌘ where this base has one (src/main/aim); the old helper's watch does on a base built before it, so a
 * code-only update onto an older bundle keeps the appshot he has.
 */
export function startAppshots(server: RunningServer, createWindow: () => void, mirror: () => LaunchMirrorSnapshot): void {
  let legacy = false
  startAim({
    registry: server.registry,
    port: () => server.port,
    mirror,
    armed: armed(),
    shot: (done, take) => void deliverShot(done, take, createWindow),
    legacy: () => {
      if (legacy || !armed()) return
      legacy = true
      startMonitor(server, createWindow)
      app.on('will-quit', () => {
        const child = monitor
        monitor = null // stops the restart loop
        child?.kill()
      })
    },
    legacyShot: () => {
      if (!available() || capturing) return
      capturing = true
      void capture(createWindow).finally(() => {
        capturing = false
      })
    },
    pids: () => docketPids(excludeSearches())
  })
  if (!armed()) return
  // The double ⌘ is deaf until Accessibility is granted — nothing can prompt
  // from a hotkey that never arrives. First boot with the feature on asks.
  void permissions(false).then((p) => {
    if (!p.screen || !p.ax) {
      const settings = server.registry.getAppshotSettings()
      if (settings.enabled && !server.registry.getAppshotPrompted()) {
        server.registry.markAppshotPrompted()
        void permissions(true)
      }
    }
  })
}
