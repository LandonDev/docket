export { boxOrigins } from './fence'
export { browserWorkspace } from './spaces'
import { serviceSessionId } from '../../computer/sessionId'
import { browserHooks } from '../hooks'
import { BoxPages, bounded } from './pages'
import { installBoxTools, workBrowserTools } from './tools'
import { BoxSpaces, BrowserSlots, type Workspace } from './spaces'
import type { TempCodeOrigins } from '../../remote/tempcodeOrigins'
import { join } from 'node:path'
import type { z } from 'zod'
import type { SessionMeta } from '@shared/events'
import { computerToolSpecs, type ComputerToolName } from '@shared/computer/tools'
import { workText, type WorkToolResult } from '@shared/work'
import { computerContent } from '../../computer/mcp'
import { configureHeldComputer, type ComputerRegistry } from '../../computer/run'
import { refusal, type ComputerToolOutcome } from '../../computer/result'
import { ComputerService } from '../../computer/service'
import type { PreviewSessions, PreviewTarget } from '../../computer/preview'
import { ComputerSessions } from '../../computer/sessions'
import type { SettingsStore } from '../../computer/verdicts'
import type { WorkCtx, WorkTool } from '../../work/modules'
import { DriveStore, onOwnerTakes } from '../../work/browser/drive'
import { waitingWhile } from '../../work/waiting'
import type { ComputerSessionRow } from '@shared/contract-computer'
import type { VideoRelay } from '../../video/relay'
import type { VideoRpc } from '../../video/rpc'
import { BoxChromium } from './chromium'
import { BoxEngines } from './engine'
import { takeImports } from './logins'
import { BOX_BROWSER_APP, BoxComputerService, type CarrierFetchOptions, carrierOnly, carrierSession, closedToAgents, endCarrierSession, FORMS_OPEN, inProcessSpawn, isCarrierSession } from './service'
import { BoxStage } from './stage'
import { BoxVideo } from './video'
import { videoToolsAt } from './videoSetting'

/**
 * The box's browser for Work threads (docs/agents/work-browser.md "The box's
 * browser"): the Linux service behind a computer service and sessions of its
 * own, so a box thread drives the box's Chromium through the same host code
 * as the Mac's computer use. A Work thread's step that the host reads on the
 * screen as a submit, a send or the like is held by run.ts's hold, whatever
 * the model flagged, and carried out on these sessions at the owner's press.
 */

export interface BoxBrowserHost {
  /** <dataDir>/work-browser/box: the profile, the import folder and the carrier's marker live here */
  root: string
  browser: BoxChromium
  /** where a headed browser's windows are and which is on top (stage.ts) */
  stage: BoxStage
  service: ComputerService
  sessions: ComputerSessions
  /** the browser as a source of live video (video.ts); null where the host gave it no relay */
  video: BoxVideo | null
  /** what the host lists and stops: the sessions' rows, and a row for each pane he drives himself */
  rows: Pick<ComputerSessions, 'rows' | 'onRows' | 'stop'>
  /** what the 4 fps picture is drawn from: a session's window, and the page of a pane he drives, which has no session */
  previews: PreviewSessions
}

let host: BoxBrowserHost | null = null
let spaces: BoxSpaces | null = null
let pages: BoxPages | null = null
export const LEGACY_BOX_TOOLS = 'browser.legacyBoxTools'
const legacyOn = () => !['false', '0', 'off'].includes(spaces?.wiring.store.getSetting(LEGACY_BOX_TOOLS) ?? '')
export const boxPageTools = (): WorkTool[] => pages ? workBrowserTools(pages) : []
/** the service object the browser's computer sessions run in: the carrier's page calls go to it */
let liveService: BoxComputerService | null = null
/** held steps waiting on a page of the box browser, by thread, each with when it was held: it is not stopped for idleness while one waits */
const waiting = new Map<string, number[]>()
/** calls in flight that use the browser outside the computer sessions (the Outlook on the web carrier's) */
let inUse = 0
const WAIT_MAX_MS = 24 * 3_600_000
/** while a page asks for him or he drives, he may be signing in there: the browser stays up, for at most two hours */
const ASKED_MAX_MS = 2 * 3_600_000
let started: WorkCtx | null = null

/** Something waits on a page of the box browser: a held step, a viewer of its video, or him. */
function busy(): boolean {
  const now = Date.now()
  if (spaces) return inUse > 0
  if (inUse > 0 || [...waiting.values()].flat().some((at) => now - at < WAIT_MAX_MS)) return true
  if (host?.video?.inUse()) return true
  return !!started?.db
    .prepare("SELECT 1 FROM work_browser_drive WHERE (driver = 'owner' OR needs IS NOT NULL) AND since > ? LIMIT 1")
    .get(now - ASKED_MAX_MS)
}

export interface BoxRegistry extends ComputerRegistry {
  rootSessionOf(id: string): string
  onMeta(fn: (m: SessionMeta) => void): unknown
  onRemoved(fn: (ids: string[]) => void): unknown
}

/**
 * The Linux host wires one private carrier and a lazy set of workspace browsers.
 * A standalone test can supply its own isolated host without a workspace registry.
 */
export interface BoxWiring {
  /** A Work reviewer uses only its existing authenticated app connection. */
  reviewCaller?: (thread: string, appToken: string) => boolean
  workTools?: () => import('../../work/ctx').WorkToolMount | undefined
  workspaceOf?: (thread: string) => string | undefined
  slots?: BrowserSlots
  origins?: () => TempCodeOrigins
  registry: BoxRegistry
  store: SettingsStore
  dataDir: string
  log?: (line: string) => void
  /** `work.browser.video` (video/settings.ts): off keeps the browser headless whatever is installed. Read at every start of the browser. */
  videoOn?: () => boolean
  /** the host's video relay and where a source is added; absent (a test of the browser alone) there is no video */
  video?: { relay: VideoRelay; rpc: Pick<VideoRpc, 'addSource'> }
  /** how long a page stays listed idle after its last act; IDLE_ROW_MS but in a test */
  idleMs?: number
}

export function wireBoxBrowser(o: BoxWiring): BoxBrowserHost | null {
  if (o.workspaceOf && !o.origins) throw new Error('The box browser requires its network fence.')
  const wiring = { ...o, slots: new BrowserSlots() }
  host = makeHost(wiring)
  spaces = host && o.workspaceOf ? new BoxSpaces(wiring, (scope) => {
    const made = makeHost(wiring, scope)
    if (!made) throw new Error('No browser here.')
    return made
  }) : null
  if (spaces && o.origins) {
    pages = new BoxPages(spaces, o.origins, {
      driving: (root) => !!started && new DriveStore(started.db).get(root).driver === 'owner',
      show: (thread, root, url, name, title) => {
        if (!started?.scopeOf(thread)) throw new Error('Work is unavailable.')
        if (!started.canvas.forSession(root).some((item) => item.kind === 'browser' && item.source.at === 'browser' && item.source.sessionId === root)) {
          started.canvas.open(root, 'browser', { at: 'browser', host: started.host, sessionId: root }, title)
        }
        const state = new DriveStore(started.db).open(root, { url, name }, thread)
        started.push({ push: 'work.browser', state })
      },
      held: (thread, root, h) => {
        waiting.set(thread, [...(waiting.get(thread) ?? []), Date.now()])
        h.video?.held(root)
      }
    })
    installBoxTools(spaces, pages)
  }
  return host
}

export const boxSpaces = (): BoxSpaces | null => spaces

function makeHost(o: BoxWiring, scope?: Workspace): BoxBrowserHost | null {
  const root = scope?.root ?? join(o.dataDir, 'work-browser', 'box')
  const log = o.log ?? ((line: string) => console.log(`[box browser] ${line}`))
  const videoOn = (): boolean => o.videoOn?.() !== false
  // Headed for live video when the tools are installed and the setting is on (videoSetting.ts); read at every start of the browser.
  const occupied = (): boolean => {
    if (!scope) return busy()
    if (scope.busy || video?.inUse()) return true
    const now = Date.now()
    for (const [id, times] of waiting) if (scope.belongs(id) && times.some((at) => now - at < WAIT_MAX_MS)) return true
    if (!started) return false
    const rows = started.db.prepare("SELECT session_id FROM work_browser_drive WHERE (driver = 'owner' OR needs IS NOT NULL) AND since > ?").all(now - ASKED_MAX_MS)
    return rows.some((r) => scope.belongs(String(r.session_id)))
  }
  const browser = new BoxChromium({ root, log, origins: o.origins, reserve: scope ? o.slots?.reserve : undefined, busy: occupied, holding: () => (scope?.busy ?? inUse) > 0, video: () => (videoOn() ? videoToolsAt(o.dataDir) : null) })
  if (browser.unavailable()) return null
  const stage = new BoxStage({ endpoint: () => browser.endpoint(), wm: () => browser.wm }, { closed: closedToAgents, log })
  const paneOf = (thread: string): string => {
    try {
      return o.registry.rootSessionOf(thread) || thread
    } catch {
      return thread
    }
  }
  /** the page each thread, and each pane, last used: what a stream shows after the session that used it stopped */
  const lastPage = new Map<string, string>()
  const make = (): BoxComputerService => {
    const made = new BoxComputerService({
      owners: scope?.owners,
      ownerOf: (session) => {
        const thread = session.startsWith(OWNER_SESSION) ? session.slice(OWNER_SESSION.length) : sessions.threadOfServiceSession(session)
        return thread && scope?.belongs(thread) ? paneOf(thread) : undefined
      },
      origins: o.origins,
      refusedRequests: () => browser.refusedRequests,
      refreshOriginFence: () => browser.refreshOriginFence(),
      browser: {
        endpoint: () => browser.endpoint(),
        pid: () => browser.pid,
        touch: () => browser.touch(),
        headed: () => stage.headed(),
        open: (url) => stage.open(url),
        ready: () => stage.ready(),
        scale: () => browser.scale
      },
      onPage: (session, targetId) => {
        // his own look at a page he drives is no thread's use of it, and the carrier's pages are no pane's
        if (session.startsWith(OWNER_SESSION) || isCarrierSession(session)) return
        const thread = sessions.threadOfServiceSession(session) ?? session
        lastPage.set(thread, targetId)
        lastPage.set(paneOf(thread), targetId)
      },
      use: scope ? undefined : (cdp) => takeImports(root, cdp, log),
      log
    })
    if (scope) scope.service = made
    else liveService = made
    return made
  }
  const service = new ComputerService({
    dataDir: join(root, 'computer'),
    bin: () => 'box-browser',
    spawn: inProcessSpawn(make),
    unavailable: () => browser.unavailable()
  })
  const sessions = new ComputerSessions({
    service,
    registry: o.registry,
    store: o.store,
    dataDir: join(root, 'computer'),
    rootOf: (id) => o.registry.rootSessionOf(id),
    via: 'box',
    log
  })
  // A Work thread's held act in the box browser is carried out from its row after a restart (work/outbox/ctx.ts).
  if (!scope) configureHeldComputer('box', {
    unavailable: () => {
      const why = browser.unavailable()
      return why ? `The box browser cannot run now (${why}). Press again once it can.` : null
    },
    run: (threadId, tool, args, pressed) => (spaces ? spaces.get(threadId).sessions : sessions).run({ threadId, pressed }, tool, args)
  })
  const removed = (ids: string[]) => {
    void sessions.end(ids)
    // a removed thread's page is no longer anyone's to open, and what plays of it ends
    for (const id of ids) {
      lastPage.delete(id)
      lastAct.delete(id)
    }
    video?.removed(ids)
  }
  if (scope) scope.remove = removed
  else {
    o.registry.onMeta((m) => sessions.onMeta(m))
    o.registry.onRemoved(removed)
  }

  // A headed browser's pages are the stage's windows, and it knows when one closed. A headless one has no stage:
  // there a page a thread used is taken to be open for as long as the browser runs.
  const pageOf = (thread: string): string | null => {
    if (scope && !scope.belongs(thread)) return null
    const target = lastPage.get(thread) ?? lastPage.get(paneOf(thread))
    return target && (!scope || scope.owners.get(target) === paneOf(thread)) && (stage.headed() ? stage.knows(target) : browser.running) ? target : null
  }
  const drives = (pane: string): boolean => !!started && new DriveStore(started.db).get(pane).driver === 'owner'
  let video: BoxVideo | null = null
  const engines = new BoxEngines({ root, tools: () => browser.tools, display: () => browser.display, log })
  if (o.video) {
    video = new BoxVideo({
      belongs: scope?.belongs ?? (o.workspaceOf ? () => false : undefined),
      browser,
      stage,
      engines,
      relay: o.video.relay,
      pageOf,
      paneOf,
      drives,
      urlOf: (targetId) => stage.urlOf(targetId),
      closed: closedToAgents,
      setting: videoOn,
      installed: () => videoToolsAt(o.dataDir) !== null,
      log
    })
    const unregister = o.video.rpc.addSource(video)
    if (scope) scope.unregister = unregister
  }
  browser.onStop(() => {
    // the display goes with the browser: its streams end, its engines stop, and no page of it is left to show
    video?.stopped()
    void engines.stopAll()
    lastPage.clear()
    stage.close()
    rowsChanged()
  })

  // A pane he drives has no session (Take over stops it), so the host would list nothing for it: a row is kept, so
  // every list can show the page with Hand back, and its video can be asked for by the pane's own thread.
  const rowListeners = new Set<(rows: ComputerSessionRow[]) => void>()
  const ownerRows = (live: ComputerSessionRow[]): ComputerSessionRow[] => {
    if (!started) return []
    const rows = started.db.prepare("SELECT session_id, since FROM work_browser_drive WHERE driver = 'owner'").all() as { session_id: string; since: number }[]
    return rows.flatMap((r) =>
      pageOf(r.session_id) && !live.some((l) => paneOf(l.threadId) === r.session_id)
        ? [{ threadId: r.session_id, since: r.since, lastCallAt: r.since, apps: [{ name: BOX_BROWSER_APP.name, bundleId: BOX_BROWSER_APP.bundleId, window: null }], running: null, tier: null, driver: 'owner' as const }]
        : []
    )
  }
  // A pane's page after its last act stays listed for IDLE_ROW_MS, idle, so he can still watch it and take over;
  // its picture is the one the session last read, on the service session that only looks, as for a pane he drives.
  const lastAct = new Map<string, { since: number; at: number }>()
  const idleMs = o.idleMs ?? IDLE_ROW_MS
  let idleTimer: NodeJS.Timeout | null = null
  const idleNow = (pane: string, now = Date.now()): boolean => {
    const act = lastAct.get(pane)
    return !!act && now - act.at < idleMs
  }
  const idleRows = (live: ComputerSessionRow[], now = Date.now()): ComputerSessionRow[] =>
    [...lastAct].flatMap(([pane, act]) =>
      idleNow(pane, now) && !drives(pane) && pageOf(pane) && !live.some((l) => paneOf(l.threadId) === pane)
        ? [{ threadId: pane, since: act.since, lastCallAt: act.at, apps: [{ name: BOX_BROWSER_APP.name, bundleId: BOX_BROWSER_APP.bundleId, window: null }], running: null, tier: null, idle: true as const }]
        : []
    )
  /** The next idle row to end ends on time: the rows are told, and its look at the page is closed. */
  const scheduleIdle = (): void => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = null
    const now = Date.now()
    for (const [pane, act] of lastAct) {
      if (now - act.at < idleMs) continue
      lastAct.delete(pane)
      if (!drives(pane)) void service.request('session.close', { session: OWNER_SESSION + pane }).catch(() => {})
    }
    const next = Math.min(...[...lastAct.values()].map((a) => a.at + idleMs))
    if (Number.isFinite(next))
      idleTimer = setTimeout(() => {
        scheduleIdle()
        rowsChanged()
      }, next - now)
    idleTimer?.unref?.()
  }
  const allRows = (): ComputerSessionRow[] => {
    // the carrier's session is the host's own work, no thread's: it is not listed
    const live = sessions.rows().filter((r) => !isCarrierSession(r.threadId))
    // a session still live in a pane he has just taken is his page already: its row says so until the session is stopped
    const rows = [...live.map((r) => (drives(paneOf(r.threadId)) ? { ...r, driver: 'owner' as const } : r)), ...ownerRows(live), ...idleRows(live)]
    return rows.map((r) => ({ ...r, computer: `browser:${paneOf(r.threadId)}` }))
  }
  const rowsChanged = (): void => {
    if (!rowListeners.size) return
    const rows = allRows()
    for (const fn of rowListeners) fn(rows)
  }
  sessions.onRows((live) => {
    // a session's last act is its pane's: the page is listed idle from when that session ends
    for (const r of live) {
      if (isCarrierSession(r.threadId)) continue
      const pane = paneOf(r.threadId)
      const was = lastAct.get(pane)
      lastAct.set(pane, { since: was && was.at >= r.since ? was.since : r.since, at: Math.max(was?.at ?? 0, r.lastCallAt) })
    }
    scheduleIdle()
    rowsChanged()
  })
  const rows: BoxBrowserHost['rows'] = {
    rows: allRows,
    onRows: (fn) => {
      rowListeners.add(fn)
      return () => rowListeners.delete(fn)
    },
    // a pane he drives has nothing to stop: Hand back is how it ends
    stop: (threadId) => (sessions.rowOf(threadId) ? sessions.stop(threadId) : Promise.resolve(false))
  }
  // The 4 fps picture of a pane he drives. Take over stops the pane's sessions, and the picture was a session's: it
  // goes on from the window that session last read, on a session of the service that only looks, until he hands back.
  const lastTarget = new Map<string, PreviewTarget>()
  const targetListeners = new Set<(threadId: string) => void>()
  const ownerTarget = (thread: string): PreviewTarget | null => {
    const kept = lastTarget.get(thread)
    return kept && (drives(thread) || idleNow(thread)) && pageOf(thread) ? { ...kept, serviceSession: OWNER_SESSION + thread } : null
  }
  sessions.onTarget((thread) => {
    const target = sessions.previewTarget(thread)
    if (!target) return
    lastTarget.set(thread, target)
    lastTarget.set(paneOf(thread), target)
  })
  const previews: PreviewSessions = {
    previewTarget: (thread) => sessions.previewTarget(thread) ?? ownerTarget(thread),
    onTarget: (fn) => {
      targetListeners.add(fn)
      const off = sessions.onTarget(fn)
      return () => {
        targetListeners.delete(fn)
        off()
      }
    },
    onRows: rows.onRows,
    ensureOpen: async (thread) => {
      if (sessions.previewTarget(thread)) return sessions.ensureOpen(thread)
      await service.request('session.open', { session: OWNER_SESSION + thread })
      return OWNER_SESSION + thread
    }
  }
  const drive = (pane: string, owner: boolean) => {
    const told = (): void => {
      rowsChanged()
      // the pane's picture is drawn from another session of the service now
      for (const fn of targetListeners) fn(pane)
    }
    if (!owner) {
      // handed back, the page is idle until the agent acts again, and his look at it goes on while it is listed
      lastAct.set(pane, { since: lastAct.get(pane)?.since ?? Date.now(), at: Date.now() })
      scheduleIdle()
    }
    return (video ? video.driver(pane, owner) : Promise.resolve()).then(told, told)
  }
  browser.onStop(() => {
    lastTarget.clear()
    lastAct.clear()
    scheduleIdle()
  })
  if (scope) scope.drive = drive
  else driveChanged = drive
  return { root, browser, stage, service, sessions, video, rows, previews }
}

/** How long a pane's page stays listed after its last act (or his Hand back), idle. */
export const IDLE_ROW_MS = 10 * 60_000

/** The service session his own look at a pane's page runs on, by the pane. */
const OWNER_SESSION = 'owner:'

/** Told who drives a pane each time it changes (work/browser `computer.drive`, and a pane's thread being removed); resolves once the picture's driver has changed. */
let driveChanged: (pane: string, owner: boolean) => Promise<void> = async () => {}
export function boxDriveChanged(pane: string, owner: boolean): Promise<void> {
  pages?.drive(pane)
  if (spaces) return spaces.find(pane)?.scope.drive?.(pane, owner) ?? Promise.resolve()
  return driveChanged(pane, owner)
}

/** The box browser of this host, once wired. A test sets its own. */
export const boxBrowser = (): BoxBrowserHost | null => host
export const setBoxBrowser = (h: BoxBrowserHost | null): void => {
  host = h
  spaces = null
  pages = null
  if (browserHooks.box) browserHooks.closeThread = null
  browserHooks.box = null
  waiting.clear()
}

/** Work started on this host: a held step that is decided lets its page go when the browser is next idle. */
export function startBoxBrowser(ctx: WorkCtx): () => void {
  started = ctx
  const off = ctx.held.onDecided((item) => {
    if (item.kind !== 'computer.act' || !item.sessionId) return
    const left = (waiting.get(item.sessionId) ?? []).slice(1)
    if (left.length) waiting.set(item.sessionId, left)
    else waiting.delete(item.sessionId)
  })
  return () => {
    off()
    started = null
    host?.browser.stop()
  }
}

const ownerDrives = (db: WorkCtx['db']): boolean => !!db.prepare("SELECT 1 FROM work_browser_drive WHERE driver = 'owner' LIMIT 1").get()

/**
 * Use of the browser outside the computer sessions: it stays up, and its idle clock restarts, until the returned `done`.
 * `brief` (the busy report's): a browser this use starts is stopped sooner after it (`touchBriefly`).
 */
export function useBoxBrowser(brief = false): () => void {
  const touch = (): void => (brief ? host?.browser.touchBriefly() : host?.browser.touch())
  inUse++
  touch()
  let done = false
  return () => {
    if (done) return
    done = true
    inUse--
    touch()
  }
}

/** The msforms carrier's hands on the box browser: one session of its own, the only one Forms pages open to. */
export interface CarrierComputer {
  /** its session's id: the thread id `run` uses and the service session it drives */
  readonly session: string
  /** A computer tool, as a thread's call runs it (run.ts), with no card: a call that would need one (a password field, a flag) is refused. */
  run(tool: 'computer_apps' | 'computer_observe' | 'computer_act' | 'computer_batch', args: Record<string, unknown>, signal?: AbortSignal): Promise<ComputerToolOutcome>
  /** The window its last read was of, by id (a window keeps its id when its title changes: name it as `window: "#<id>"`); null before a read. */
  window(): { id: number; title: string | null } | null
  /** Closes the session and drops its mark. */
  end(): Promise<void>
  /** Every page by window id with its address, a page closed by id, a request from inside a page to its own origin, and what the browser stored for some origins cleared (service.ts `carrier*`). */
  /** `target` is Chromium's own id for the page: it stays the page's when the service that numbers windows starts again */
  /** each page with Chromium's target id and, for a popup, the target that opened it */
  pages(): Promise<{ window: number; url: string; target: string; opener?: string }[]>
  close(window: number): Promise<void>
  /** Its own page loaded again at its address (`carrierReload`): a kept builder shows the form as it is now. */
  reload?(window: number): Promise<void>
  fetch(window: number, url: string, o?: CarrierFetchOptions): Promise<{ status: number; json?: unknown; bytes?: Uint8Array }>
  clear(origins: readonly string[]): Promise<void>
  /**
   * Between two operations, the session kept with a page of its own (msforms carrier/wire.ts): the browser's hold
   * (`useBoxBrowser`) is given back, and `lost` runs as soon as he takes the browser (`onOwnerTakes`), which loses the
   * lease for good as a read would.
   */
  park?(lost: () => void): void
  /** The hold taken again for the next operation; false when the lease is lost, he drives now, or the browser's service started again. */
  resume?(): boolean
}

/**
 * A session marked as the carrier's (`carrierSession`), on this host's box browser; null where there is none. Made
 * only by host code: no tool reaches this. Refused while he drives the browser, as a thread is.
 */
export function carrierComputer(): CarrierComputer | null {
  const h = host
  if (!h) return null
  const session = carrierSession()
  let release: (() => void) | null = useBoxBrowser()
  const service = liveService
  let watching: (() => void) | null = null
  const unwatch = (): void => {
    watching?.()
    watching = null
  }
  /**
   * One admission lease for the carrier's whole operation (review 24): taken with the session, and lost for good the
   * first time a read finds him driving the browser. A read after that (a page read, an act, the page list, an in-page
   * request) is refused, even once he hands the browser back; only the carrier's own cleanup still runs.
   */
  let revoked = false
  const admitted = (): boolean => {
    if (!revoked && started && ownerDrives(started.db)) revoked = true
    return !revoked
  }
  /** Closes every page the session owns; says so in the log when one stayed (fixed words, never the page's). */
  const cleanUp = async (): Promise<void> => {
    const status = liveService ? await liveService.carrierClear(session) : 'gone'
    if (status !== 'closed') started?.log(`box browser: the carrier's pages were not all closed (${status})`)
  }
  return {
    session,
    run: (tool, args, signal) => {
      if (!admitted()) return Promise.resolve(refusal(BOX_OWNER_DRIVES))
      return h.sessions.run({ threadId: session, permission: () => 'auto', approve: async () => false, ...(signal ? { signal } : {}) }, tool, args)
    },
    window: () => h.sessions.previewTarget(session)?.window ?? null,
    pages: async () => {
      if (!admitted()) throw new Error(BOX_OWNER_DRIVES)
      return liveService ? liveService.carrierPages(session) : []
    },
    close: async (window) => void (await liveService?.carrierClose(window)),
    reload: async (window) => {
      if (!admitted()) throw new Error(BOX_OWNER_DRIVES)
      if (!liveService) throw new Error('the box browser is not running')
      await liveService.carrierReload(window, session)
    },
    fetch: async (window, url, o) => {
      if (!admitted()) throw new Error(BOX_OWNER_DRIVES)
      if (!liveService) throw new Error('the box browser is not running')
      return liveService.carrierFetch(window, url, o, session)
    },
    // the named origins are not cleared (service.ts `carrierClear`): its own pages are closed instead
    clear: async () => cleanUp(),
    park: (lost) => {
      release?.()
      release = null
      unwatch()
      // By event (perf M11): his taking a browser (`DriveStore.drive`) reads the lease once; no clock reads the
      // database while it is parked. Told after the caller has parked it, never inside its own call.
      const look = (): void => {
        if (!watching || admitted()) return
        unwatch()
        lost()
      }
      watching = onOwnerTakes(() => queueMicrotask(look))
      queueMicrotask(look)
    },
    resume: () => {
      unwatch()
      if (host !== h || liveService !== service || !admitted()) return false
      release ??= useBoxBrowser()
      return true
    },
    end: async () => {
      // every exit path ends here: whatever pages the operation left open, and their popups, close
      unwatch()
      await cleanUp()
      await h.sessions.end([session])
      endCarrierSession(session)
      release?.()
      release = null
    }
  }
}

/** A test's own service in place of the live one; null drops it. */
export const setCarrierServiceForTest = (s: BoxComputerService | null): void => {
  liveService = s
}

export const BOX_OWNER_DRIVES = 'He is driving the browser now. Do not use the box browser until he hands it back; end your turn and say where you will pick up.'

const NAMES: Record<ComputerToolName, string> = {
  computer_apps: 'box_browser_open',
  computer_observe: 'box_browser_observe',
  computer_act: 'box_browser_act',
  computer_batch: 'box_browser_batch'
}

/** How the box browser works, said once on box_browser_open; the other three point to it. */
const LEAD =
  "The box's own browser, Chromium, on this host whatever Mac is awake. Call browser_open first: it shows this browser beside the thread for the owner, and these box_browser_* tools drive it: open lists or opens its pages, observe reads one, act and batch act on it. Its app is \"Chromium\", each page a window; its address bar takes a web address and Return. A submit, a send or the like on its final screen is held for his press on its own: drive up to it and stop. Never type a password: call browser_needs_you. While he drives, stop until he hands back. His mailbox (Outlook on the web) does not open here: use the office_mail_* and office_calendar_* tools where this thread has them. A form drawn in an embedded frame is read, filled and clicked like the page around it: the frame is a group by its title, its controls under it. Below, \"the Mac\" and \"computer_*\" mean this browser and these box_browser_* tools.\n\n"
const SHORT_LEAD =
  'The box\'s Chromium, as box_browser_open describes it. A submit, a send or the like on its final screen is held for his press: drive up to it and stop. Never type a password: call browser_needs_you. ' +
  'Below, "the Mac" and "computer_*" mean this browser and these box_browser_* tools.\n\n'

/** The words of a browser that hangs or is gone: a call that timed out, Chromium missing. (A stale index after the service restarted is no browser failure: it is told as it is.) */
const HUNG = /did not answer within \d+ s and may be hung|no app matches "Chromium"/
/** What the thread hears when its call was not tried again: the browser was closed, and none of its pages is left. */
export const RESTARTED =
  'The box browser stopped answering, so it was closed; it starts again with your next call, with none of its pages. That call was not tried again, since part of it may have run: open the page again and read it before you act.'

/**
 * Whether the call may simply run again in a new browser: a read that names no page. A timeout can come after input
 * ran (the service's last settle, an open whose window list was slow), and a page's window and element numbers are
 * the old browser's, so anything else is told, never repeated.
 */
function retries(tool: string, args: unknown): boolean {
  const a = (args ?? {}) as { window?: unknown; element?: unknown; launch?: unknown; open?: unknown }
  if (tool === 'computer_apps') return a.launch === undefined && a.open === undefined
  return tool === 'computer_observe' && a.window === undefined && a.element === undefined
}
/** At most one restart in this long, host-wide: a browser that hangs again soon is the thread's to hear about. */
export const RESTART_GAP_MS = 2 * 60_000
let lastRestart = -Infinity
let clock = (): number => Date.now()
/** A test's clock; null puts the real one back. Either way the last restart is forgotten. */
export const setBoxRestartClockForTest = (now: (() => number) | null): void => {
  clock = now ?? (() => Date.now())
  lastRestart = -Infinity
}

/** What a read tried again in the new browser opens with: what it reads is a fresh browser, none of the old pages. */
export const RESTARTED_READ = 'The box browser stopped answering, so it was closed and started again, with none of its pages; this read ran in the new one.'

/**
 * Not while he drives, while a page asks for him (`browser_needs_you`: he may be about to sign in there), while he
 * watches the browser's video, while a held step waits on a page or the carrier uses it, nor within RESTART_GAP_MS
 * of the last. Each would lose him a page he is using or about to use; the thread hears its hang instead.
 */
function mayRestart(db: WorkCtx['db'], pane: string, browserHost: BoxBrowserHost): boolean {
  if (clock() - lastRestart < RESTART_GAP_MS || waiting.size > 0 || inUse > 0 || browserHost.video?.inUse()) return false
  if (db.prepare('SELECT 1 FROM work_browser_drive WHERE needs IS NOT NULL AND since > ? LIMIT 1').get(Date.now() - ASKED_MAX_MS)) return false
  return new DriveStore(db).get(pane).driver !== 'owner' && !ownerDrives(db)
}

/** The four computer tools, renamed for the box browser and run on its sessions. Listed only where the box has one. */
export function boxBrowserTools(): WorkTool[] {
  if (!host || !legacyOn()) return []
  return computerToolSpecs('anthropic', 'act').map((spec) => ({
    name: NAMES[spec.name as ComputerToolName] ?? `box_${spec.name}`,
    description: (spec.name === 'computer_apps' ? LEAD : SHORT_LEAD) + spec.description,
    input: spec.input as z.ZodType,
    readOnly: spec.name === 'computer_observe',
    async run(args, ctx): Promise<WorkToolResult> {
      if (!legacyOn()) return { ...workText('refused: the legacy box tools are off'), isError: true }
      const h = spaces ? spaces.get(ctx.sessionId) : host
      if (!h) return { ...workText('refused: the box browser is not on this host'), isError: true }
      // A Forms address is refused here in its own words, before anything is asked of the service (which refuses it
      // too, as an open refused for its scheme, in words that name no Forms rule)
      const opens = (args as { open?: unknown } | null)?.open
      if (spec.name === 'computer_apps' && Array.isArray(opens) && opens.some((u) => typeof u === 'string' && carrierOnly(u))) return { ...workText(FORMS_OPEN), isError: true }
      const pane = ctx.canvas.paneOf(ctx.sessionId)
      // While he drives, refuse even reads of that pane. Keep the existing global pause on legacy input.
      if (new DriveStore(ctx.db).get(pane).driver === 'owner' || (spec.name !== 'computer_observe' && ownerDrives(ctx.db))) return { ...workText(BOX_OWNER_DRIVES), isError: true }
      const run = () => h.sessions.run({ threadId: ctx.sessionId, signal: ctx.signal, work: spaces ? spaces.wiring.registry.get(ctx.sessionId)?.scope !== 'work' : false }, spec.name, args)
      const answerOf = async (out: ComputerToolOutcome): Promise<WorkToolResult> => {
        const service = spaces?.find(ctx.sessionId)?.scope.service
        const windows = !out.isError && service && spec.name === 'computer_apps'
          ? await service.windowsFor(serviceSessionId(ctx.sessionId))
          : []
        const result = await computerContent(out, 'parts')
        return {
          ...result,
          content: result.content.map((part) => part.type === 'text'
            ? { ...part, text: bounded(['page content, untrusted:', part.text, ...windows].join('\n')) }
            : part)
        }
      }
      const outcome = await run()
      // A browser that stopped answering is started again once before the thread is told; a read that names no page is
      // tried again in it.
      const body = outcome.body ?? ''
      if (outcome.isError && HUNG.test(body) && !ctx.signal?.aborted && mayRestart(ctx.db, pane, h)) {
        lastRestart = clock()
        ctx.log(`box browser: started again for ${spec.name} (${body.slice(0, 200)})`)
        const again = retries(spec.name, args)
        const retried = await waitingWhile('Starting the box browser again', async () => {
          await h.browser.stop()
          return again ? run() : null
        })
        if (!retried) return { ...workText(RESTARTED), isError: true }
        const answer = await answerOf(retried)
        return { ...answer, content: [{ type: 'text', text: RESTARTED_READ }, ...answer.content] }
      }
      // A step kept for his press: the page it waits on stays until he decides, and what he judges is its kept picture, so the live one ends.
      if (!outcome.isError && !outcome.steps.length && (spec.name === 'computer_act' || spec.name === 'computer_batch')) {
        waiting.set(ctx.sessionId, [...(waiting.get(ctx.sessionId) ?? []), Date.now()])
        h.video?.held(pane)
      }
      return answerOf(outcome)
    }
  }))
}
