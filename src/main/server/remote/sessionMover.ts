import { ticketBranch } from '../work/links/rule'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { ClientRequest, ServerPush } from '@shared/contract'
import type {
  SessionExportBranchAnswer,
  SessionImportBeginAnswer,
  ByTool,
  SessionMoveBlob,
  SessionMoveBlobFrame,
  SessionMoveBranchLanding,
  SessionMoveFrame,
  SessionMoveManifest,
  SessionMovePreview,
  SessionMoveResult,
  SessionMoveRowState
} from '@shared/contract-session-move'
import { ENDED_JOB_MAX, ENDED_JOBS_MAX, SessionMoveRequestSchemas, isMovePeerMethod } from '@shared/contract-session-move'
import { JOB_CODE_MOVE_FEATURE, PROJECT_MOVE_FEATURE } from '@shared/moveFeature'
import { snapshot } from './wipRefs'
import type { AgentEvent } from '@shared/events'
import { moveRoute, type MoveAsker } from '@shared/moving'
import {
  MoveExport,
  checkProjectMove,
  checkToolMove,
  privateProject,
  protectedMove,
  rowSector,
  MoveImports,
  chainNext,
  codeMark,
  chainStart,
  finalDigest,
  claimLanding,
  dropLanding,
  frozenIds,
  moveStatus,
  setMovingTo,
  hasUserText,
  MoveRefused,
  subtreeIds,
  tombstone,
  type BareMove,
  type MoveHost
} from '../sessionMove'
import { staysOffWorkers } from '../bareMove'
import { BranchFetchFailed, prepareBranch, previewBranch, runGit, type PreparedBranch } from '../sessionMoveBranch'
import { sameRepo } from '../moveFolder'
import type { Peers } from './peers'
import { servePeerCall, type LinkRequest, type LinkRequestOptions } from './peerCalls'

/**
 * Moving one thread between hosts, the protocol half (docs/box.md "Moving a
 * thread between hosts"; sessionMove.ts is the data half). The desktop is
 * the only UI and the only host that dials, so every move starts on its own
 * server (`session.move`, local) and runs over its admin peer link:
 *
 *  - push (this host → a peer): freeze the subtree here (`moving_to`),
 *    prepare the branch (push to origin, write the patch), send the
 *    manifest to `session.import.begin` there, then the branch's blobs and
 *    `session.import.branch.commit` (the receiver fetches or unbundles,
 *    checks out, applies), then every part, then ask it to commit; on the
 *    echoed digest keep a tombstone here, tell the clients where the thread
 *    went, then release the landing there.
 *  - pull (a peer → this host): `session.export.begin` freezes it there and
 *    answers the manifest; land it here hidden (the branch planned), pull
 *    the blobs over `session.export.branch.*` and run the branch step, pull
 *    every part, commit locally, send the digest to `session.export.commit`
 *    (the peer keeps the tombstone on a match), then claim the landing here.
 *  - settle, on every link-up (accountSync.settle's shape): a landing whose
 *    source is still live is dropped, a landing whose source is a tombstone
 *    is claimed, and a freeze nobody finishes is lifted.
 *
 * The two-phase order is the account handoff's: the source strips only on
 * the receiver's echo, the receiver becomes the owner only after that, and
 * whichever message is lost leaves a state the next settle finishes.
 */

const STEP_TIMEOUT_MS = 120_000
/** The landing may clone the repo first. */
const BEGIN_TIMEOUT_MS = 10 * STEP_TIMEOUT_MS
/** A move withdrawn because he stopped or paused the thread after its copy was taken. */
const STOPPED_WHILE_MOVING = 'it was stopped while it moved, so it stays here, stopped'
/** A peer's export or landing that nobody touched for this long is let go. */
const IDLE_MS = 10 * 60_000

export interface FreezeOptions {
  /** A thread that only watches its background jobs may go: they end. */
  endJobs?: boolean
  /** The box that carries the move heard that the destination is a worker. */
  bare?: boolean
  /** Why the tree may not go to a worker, asked before anything ends. */
  staysOff?: (ids: readonly string[]) => string | null
}

export interface SessionMoverRegistry {
  freezeForMove(rootId: string, freeze: (ids: string[]) => void, opts?: FreezeOptions): Promise<string[]>
  /** How a frozen thread leaves for a worker, without its job (sessions.ts `bareMoves`); undefined for any other move. */
  leavesBare?(rootId: string): BareMove | undefined
  /** The background jobs a move ended, by name. */
  endedJobs?(rootId: string): string[]
  departed(rootId: string, ids: string[], to: string): Promise<void>
  arrived(ids: string[]): void
  thawed(ids: string[]): void
  /** His Stops and Pauses of these threads so far (sessions.ts `haltsOf`): a count that only grows. */
  haltCount?(ids: readonly string[]): number
  rootSessionOf(sessionId: string): string
  /** One row on a live thread (the branch step's note). */
  append?(sessionId: string, event: AgentEvent): void
}

/** How the mover speaks to another host: its link (the box, from a Mac), or the socket it registered here (a Mac or PC, on the box). */
export interface MoveLink {
  features?: readonly string[] | null
  env: { name: string }
  request<T = unknown>(method: string, params?: unknown, opts?: LinkRequestOptions): Promise<T>
}

/** What the box keeps of a move it carries between two computers until both ends agree it is done. */
export interface RelayRecord {
  moveId: string
  sessionId: string
  from: string
  to: string
  at: number
}
export const RELAY_PREFIX = 'session.move.relay.'

export interface SessionMoverDeps {
  host: MoveHost
  registry: SessionMoverRegistry
  peers: Pick<Peers, 'get' | 'all'>
  /** Another host, reached any way this one can (lane N5); absent: only the saved hosts' links (`peers`). */
  reach?: (id: string) => MoveLink | null
  /** The box this host links to that carries moves between computers; null on the box itself or with none. */
  hub?: () => MoveLink | null
  /** Where the box keeps the moves it carries (`RELAY_PREFIX`), so a restart or a lost answer settles later. */
  store?: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void; settingsWithPrefix?(prefix: string): Map<string, string> }
  /** This host's own judgement of who asked for a move it is an end of (shared/moving.ts `moveTermsHere`): null when it may. */
  terms?: (asker: MoveAsker) => string | null
  /** Flush buffered event rows before an export reads the log. */
  flush?: () => void
  log?: (line: string) => void
  idleMs?: number
}

/** What the ask for a move says of it. */
type MoveTerms = { byTool?: ByTool; why?: string; endJobs?: true }

interface ExportState {
  exp: MoveExport
  ids: string[]
  to: string
  timer: NodeJS.Timeout | null
  /** The puller asked for the branch once already (a second ask means its origin fetch failed). */
  branchAsked?: boolean
  /** His Stops and Pauses of the threads when the copy was taken (`haltCount`). */
  halts: number
}

const FETCH_FAILED = /fetch from origin|does not reach|carries no detached|nothing carried it/

export class SessionMover {
  readonly imports: MoveImports
  private readonly exports = new Map<string, ExportState>()
  /** Ids a move this process drives (or answers) holds right now: settle leaves them alone. */
  private readonly busy = new Set<string>()
  private readonly importTimers = new Map<string, NodeJS.Timeout>()

  constructor(private readonly deps: SessionMoverDeps) {
    this.imports = new MoveImports(deps.host)
  }

  private get me(): string {
    return this.deps.host.environmentId
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[session-move] ${l}`)))(line)
  }

  /** A host reached now, either way, or null. */
  private reach(id: string): MoveLink | null {
    if (this.deps.reach) return this.deps.reach(id)
    const link = this.deps.peers.get(id)
    return link?.connected ? link : null
  }

  private link(id: string): MoveLink {
    const link = this.reach(id)
    if (link) return link
    const saved = this.deps.peers.get(id)
    if (saved) throw new Error(`${saved.env.name} is not connected`)
    throw new Error(`${id} is not a host this one reaches`)
  }

  // ── the call that starts a move ────────────────────────────────────────

  /**
   * Move a thread from `from` (this host when absent) to `to`. Run here when this host is one end and reaches the
   * other, or (on the box) when it reaches both; otherwise the box this host links to runs it and judges this host as
   * the asker. `asker`: who the box vouched for, passed to each end it calls; absent for this host's own window.
   */
  async move(params: { sessionId: string; to: string; from?: string; byTool?: ByTool; why?: string; endJobs?: true }, asker?: MoveAsker): Promise<SessionMoveResult> {
    const from = params.from ?? this.me
    if (from === params.to) throw new Error('the thread is already on that host')
    // Another's ask is judged here of this host when it is an end, as on every end the box calls.
    if (asker && (from === this.me || params.to === this.me)) this.judge(asker)
    const hub = this.deps.hub?.() ?? null
    const route = moveRoute({ me: this.me, from, to: params.to, reach: (id) => !!this.reach(id), hub: !!hub })
    // This host's own ask (its window, or a master's move_thread here) is his; the box judges a Mac's by its socket.
    const by: MoveAsker = asker ?? { environmentId: this.me, kind: 'giver' }
    if (route === 'push') return this.push(params.sessionId, params.to, by, params)
    if (route === 'pull') return this.pull(params.sessionId, from, by, params)
    if (route === 'relay') return this.relay(params.sessionId, from, params.to, by, params)
    // Another's ask goes no further from here: he asks the box, which judges him; this host's own ask goes to the box,
    // which judges this host.
    if (route === 'hub' && asker) throw new Error('forbidden: ask the box to move a thread between other computers')
    if (route === 'hub' && hub && params.byTool && !hub.features?.includes(PROJECT_MOVE_FEATURE))
      throw new Error(`Update Docket on ${hub.env.name} before a batch can move threads through it.`)
    if (route === 'hub' && hub && params.endJobs && !hub.features?.includes(JOB_CODE_MOVE_FEATURE)) throw new Error(`Update Docket on ${hub.env.name} before it can move a thread that watches its jobs.`)
    if (route === 'hub' && hub)
      return hub.request<SessionMoveResult>('session.move', { sessionId: params.sessionId, from, to: params.to, ...(params.byTool ? { byTool: params.byTool } : {}), ...(params.why ? { why: params.why } : {}), ...(params.endJobs ? { endJobs: true } : {}) }, { timeoutMs: 30 * STEP_TIMEOUT_MS })
    const gone = [from, params.to].find((id) => id !== this.me && !this.reach(id))
    if (gone) this.link(gone)
    throw new Error('a thread moves between this host and another; move it here first')
  }

  private async push(sessionId: string, to: string, asker: MoveAsker | undefined, { byTool, why, endJobs }: MoveTerms): Promise<SessionMoveResult> {
    const { host, registry } = this.deps
    const link = this.link(to)
    const rootId = registry.rootSessionOf(sessionId)
    if (rootId !== sessionId) throw new Error('a subagent moves with its thread; move the thread')
    const moveId = randomUUID()
    const ids = await registry.freezeForMove(rootId, (frozen) => setMovingTo(host.db, frozen, to, moveId), { endJobs, staysOff: (tree) => staysOffWorkers(host, tree) })
    // Read before anything is copied: a Stop or Pause from here on may not be in the copy.
    const halts = registry.haltCount?.(ids) ?? 0
    for (const id of ids) this.busy.add(id)
    let exp: MoveExport | null = null
    try {
      let landed: SessionImportBeginAnswer
      let branchLanding: SessionMoveBranchLanding | null = null
      try {
        this.deps.flush?.()
        const bare = registry.leavesBare?.(rootId)
        const branch = await this.prepare(rootId, moveId, to, byTool, bare)
        exp = await MoveExport.build(host, rootId, moveId, to, branch, bare)
        if (why) exp.manifest.why = why
        this.nameEnded(exp.manifest)
        landed = await link.request<SessionImportBeginAnswer>('session.import.begin', { manifest: exp.manifest, ...(asker ? { asker } : {}) }, { timeoutMs: BEGIN_TIMEOUT_MS })
        if (branch && landed.branchPlan) branchLanding = await this.sendBranch(link, exp, branch, landed.branchPlan.have)
        for (let i = 0; i < exp.manifest.parts; i++) await link.request('session.import.part', exp.part(i), { timeoutMs: STEP_TIMEOUT_MS })
        const answer = await link.request<{ digest: string }>('session.import.commit', { moveId, digest: exp.digest() }, { timeoutMs: STEP_TIMEOUT_MS })
        if (answer.digest !== exp.digest()) throw new Error(`${link.env.name} holds something else than what was sent`)
        // He stopped or paused it while it went: the copy there would not know, so it is not released. The thread
        // stays here as he left it.
        if ((registry.haltCount?.(ids) ?? 0) !== halts) throw new Error(STOPPED_WHILE_MOVING)
      } catch (err) {
        // The source is still whole here: the landing there goes, the freeze lifts.
        await link.request('session.import.abort', { moveId, sessionId: rootId }).catch(() => undefined)
        setMovingTo(host.db, ids, null, null)
        registry.thawed(ids)
        throw err
      }
      tombstone(host, ids, to)
      await registry.departed(rootId, ids, to)
      let pendingRelease = false
      try {
        await link.request('session.import.release', { moveId, sessionId: rootId }, { timeoutMs: STEP_TIMEOUT_MS })
      } catch (err) {
        pendingRelease = true
        this.log(`${rootId}: release on ${link.env.name} did not answer (${(err as Error).message}); the next link-up settles it`)
      }
      this.log(`${rootId} moved to ${link.env.name}: ${ids.length} session(s), ${exp.manifest.parts} part(s)${branchLanding ? `, branch ${branchLanding.branch ?? branchLanding.head.slice(0, 10)} at ${branchLanding.cwd}` : ''}`)
      return this.result(exp.manifest, landed.cwd, pendingRelease, exp.branch, branchLanding)
    } finally {
      exp?.dispose()
      for (const id of ids) this.busy.delete(id)
    }
  }

  /** A thread that works in a folder of repos has no branch a move could carry (plainFolder.ts): it stays, whole, and
   *  the words say whether the other computer has that folder, so what comes next is a start there or a copy of it. */
  private async folderStays(rootId: string, to: string): Promise<void> {
    const { host } = this.deps
    const folder = host.plainFolder?.(rootId)
    if (!folder) return
    const ws = host.db.prepare('SELECT id, name FROM workspaces WHERE path = ?').get(folder) as { id: string; name: string } | undefined
    const links = ws ? (host.db.prepare('SELECT link_id FROM projects WHERE workspace_id = ? AND link_id IS NOT NULL').all(ws.id) as { link_id: string }[]).map((p) => p.link_id) : []
    const has = links.length ? await (host.holdsProject?.(to, links) ?? Promise.resolve(null)).catch(() => null) : false
    const there = this.reach(to)?.env.name ?? host.peerName?.(to) ?? to
    const said = has === null ? `whether ${there} has that folder is not known now` : has ? `${there} has that folder too: start a thread there to go on` : `${there} has no copy of that folder`
    throw new MoveRefused(`it works in the folder ${ws?.name ?? folder} itself, with no branch of its own for a move to carry; ${said}`)
  }

  /** The source's branch step: inspect the root's cwd, push to origin, write the patch. Null when the cwd is not a checkout or the thread is empty. */
  private async prepare(rootId: string, moveId: string, to: string, byTool?: ByTool, bare?: BareMove): Promise<PreparedBranch | null> {
    // Refuse before prepareBranch can push to origin, then recheck on export.
    const ids = subtreeIds(this.deps.host.db, rootId)
    const mark = this.deps.host.db.prepare('SELECT link_from, far_starter, opened_repo, project_press, scope, workspace_id, project_id FROM sessions WHERE id = ?')
    const rows = ids.map(id => mark.get(id) as Record<string, string | number | null>)
    const host = this.deps.host
    if (byTool) checkToolMove(rows, byTool, (row) => rowSector(host.db, row))
    if (!privateProject(rows[0]) && rows.some(privateProject))
      throw new Error('A child with a private checkout cannot move under an ordinary thread.')
    // Without its job: a job's code thread goes as any thread does, and its commits are never pushed.
    const code = !!codeMark(rows[0]) || !!bare?.home
    const inFolder = !!host.plainFolder?.(rootId)
    if (inFolder && (!code || byTool === 'load')) await this.folderStays(rootId, to)
    checkProjectMove(host, to, rows)
    if (inFolder) {
      // No branch to carry: it goes on in the other computer's copy of the folder, unless a worktree it made in a repo
      // here holds work saved nowhere else, which this names.
      await host.moveFolder?.(rootId, false)
      return null
    }
    const staging = join(host.dataDir, 'session-move', `${moveId.replace(/[^A-Za-z0-9_-]/g, '_')}-out`)
    if (privateProject(rows[0]) && !bare) {
      const source = await host.projectSites?.()?.departure(rootId)
      if (!source) throw new Error('This computer cannot verify the project’s job and private checkout.')
      const { cwd, ticket } = source
      const wip = await snapshot(cwd)
      if (!wip || wip.branch !== ticketBranch(ticket) || wip.leftOut.length)
        throw new Error('Cannot move the whole private branch. Save any excluded changes and try again.')
      const git = host.git ?? runGit
      await git(cwd, ['update-ref', `refs/docket/wip/${rootId}`, wip.commit])
      return prepareBranch(cwd, staging, { git, push: false, project: { ticket, commit: wip.commit, head: wip.head } })
    }
    const row = this.deps.host.db.prepare(`SELECT cwd FROM sessions WHERE id = ?`).get(rootId) as { cwd: string } | undefined
    // A thread nobody wrote to yet carries nothing: no push, bundle or patch; it lands in the project copy there.
    if (!row || !hasUserText(this.deps.host.db, ids)) return null
    const git = this.deps.host.git ?? runGit
    // The thread's own worktree where it has one, never the shared checkout's changes in its place (moveFolder.ts).
    const forLoad = byTool === 'load'
    const cwd = (await host.moveFolder?.(rootId, forLoad)) ?? null
    if (forLoad && !cwd) throw new MoveRefused('this computer cannot say which folder the thread works in')
    // The folder must be a worktree of the very repository the thread is recorded in, so nothing but the thread's own
    // project ever crosses.
    if (cwd && !(await sameRepo(cwd, row.cwd, git))) throw new MoveRefused("the thread's folder is no worktree of its own project; the thread stays")
    // The app's own move is asked by no one: its commits cross over the link as a bundle and are never pushed to
    // origin, where only he and the thread's own landing put them.
    const prepared = await prepareBranch(cwd ?? row.cwd, staging, { git, push: !forLoad && !code && !rows.some(protectedMove) })
    // It carries the thread's work whole or not at all: where its uncommitted changes could not be read or are too
    // large to carry, he may still choose to move it himself; the app does not.
    if ((forLoad || code) && (!prepared || prepared.descriptor.patchSkipped))
      throw new MoveRefused(`the thread's uncommitted changes cannot be carried (${prepared?.descriptor.patchSkipped ?? 'its folder could not be read'}); the thread stays`)
    return prepared
  }

  /** Send the blobs and run the branch step on the receiver; a fetch from origin that fails there is retried as a bundle. */
  private async sendBranch(link: MoveLink, exp: MoveExport, branch: PreparedBranch, have: readonly string[]): Promise<SessionMoveBranchLanding> {
    const moveId = exp.manifest.moveId
    const sendBlob = async (blob: 'bundle' | 'patch'): Promise<void> => {
      const meta = blob === 'bundle' ? branch.bundle : branch.descriptor.patch
      if (!meta) return
      for (let c = 0; c < meta.chunks; c++) await link.request('session.import.branch.chunk', exp.branchFrame(blob, c), { timeoutMs: STEP_TIMEOUT_MS })
    }
    const commit = (): Promise<SessionMoveBranchLanding> =>
      link.request<SessionMoveBranchLanding>(
        'session.import.branch.commit',
        { moveId, transport: branch.descriptor.transport, bundle: branch.bundle, patch: branch.descriptor.patch },
        { timeoutMs: 10 * STEP_TIMEOUT_MS }
      )
    if (branch.descriptor.transport === 'bundle') await branch.makeBundle(have)
    await sendBlob('patch')
    await sendBlob('bundle')
    try {
      return await commit()
    } catch (err) {
      if (branch.descriptor.transport !== 'origin' || !FETCH_FAILED.test((err as Error).message)) throw err
      // The receiver could not reach origin (no key there, a private remote): the commits go over the link instead.
      this.log(`${link.env.name} could not fetch ${branch.descriptor.branch} from origin (${(err as Error).message}); sending a bundle`)
      branch.fallBackToBundle((err as Error).message)
      await branch.makeBundle(have)
      await sendBlob('bundle')
      return commit()
    }
  }

  private async pull(sessionId: string, from: string, asker: MoveAsker | undefined, { byTool, why, endJobs }: MoveTerms): Promise<SessionMoveResult> {
    const { host, registry } = this.deps
    const link = this.link(from)
    const moveId = randomUUID()
    const manifest = await link.request<SessionMoveManifest>('session.export.begin', { sessionId, moveId, ...(byTool ? { byTool } : {}), ...(why ? { why } : {}), ...(endJobs ? { endJobs } : {}), to: this.me, ...(asker ? { asker } : {}) }, { timeoutMs: STEP_TIMEOUT_MS })
    const ids = manifest.sessions.map((s) => String(s.id))
    for (const id of ids) this.busy.add(id)
    try {
      let digest: string
      let landed: SessionImportBeginAnswer
      let branchLanding: SessionMoveBranchLanding | null = null
      try {
        if (manifest.from !== from || manifest.moveId !== moveId || manifest.rootId !== sessionId)
          throw new Error('The source did not answer the requested move.')
        if (byTool) checkToolMove(manifest.sessions, byTool)
        landed = await this.imports.begin(manifest)
        if (manifest.branch && landed.branchPlan) branchLanding = await this.pullBranch(link, moveId, landed.branchPlan.have)
        for (let i = 0; i < manifest.parts; i++) {
          const frame = await link.request<SessionMoveFrame>('session.export.part', { moveId, index: i }, { timeoutMs: STEP_TIMEOUT_MS })
          this.imports.part(frame)
        }
        digest = this.imports.commit(moveId, null).digest
      } catch (err) {
        await this.imports.forget(moveId)
        dropLanding(host, { moveId })
        await link.request('session.export.abort', { moveId, sessionId: manifest.rootId }).catch(() => undefined)
        throw err
      }
      let stripped = false
      try {
        const answer = await link.request<{ digest: string }>('session.export.commit', { moveId, digest }, { timeoutMs: STEP_TIMEOUT_MS })
        stripped = answer.digest === digest
        if (!stripped) throw new Error(`${link.env.name} sent something else than what landed`)
      } catch (err) {
        // Did the source keep a tombstone before the answer went missing?
        const status = await link
          .request<{ rows: SessionMoveRowState[] }>('session.move.status', { environmentId: this.me, ids: [manifest.rootId] }, { timeoutMs: STEP_TIMEOUT_MS })
          .catch(() => null)
        const root = status?.rows.find((r) => r.id === manifest.rootId)
        if (root?.state === 'tombstone' && root.peer === this.me) stripped = true
        else if (root) {
          dropLanding(host, { moveId })
          await link.request('session.export.abort', { moveId, sessionId: manifest.rootId }).catch(() => undefined)
          throw err
        } else throw new Error(`the move did not finish (${(err as Error).message}); it settles when ${link.env.name} answers again`)
      }
      const claimed = claimLanding(host, { moveId, sessionId: manifest.rootId })
      registry.arrived(claimed)
      this.noteLanded(manifest.rootId)
      this.log(`${manifest.rootId} moved here from ${link.env.name}: ${ids.length} session(s), ${manifest.parts} part(s)${branchLanding ? `, branch ${branchLanding.branch ?? branchLanding.head.slice(0, 10)} at ${branchLanding.cwd}` : ''}`)
      return this.result(manifest, branchLanding?.cwd ?? landed.cwd, false, manifest.branch ? { descriptor: manifest.branch } : null, branchLanding)
    } finally {
      for (const id of ids) this.busy.delete(id)
    }
  }

  /** The puller's branch step: the source makes the bundle against what this host holds, the blobs cross, the step runs here. */
  private async pullBranch(link: MoveLink, moveId: string, have: readonly string[]): Promise<SessionMoveBranchLanding> {
    const answer = await link.request<SessionExportBranchAnswer>('session.export.branch.begin', { moveId, have }, { timeoutMs: 10 * STEP_TIMEOUT_MS })
    const pullBlob = async (blob: 'bundle' | 'patch'): Promise<void> => {
      const meta = blob === 'bundle' ? answer.bundle : answer.patch
      if (!meta) return
      for (let c = 0; c < meta.chunks; c++) {
        const frame = await link.request<SessionMoveBlobFrame>('session.export.branch.chunk', { moveId, blob, chunk: c }, { timeoutMs: STEP_TIMEOUT_MS })
        this.imports.branchChunk(frame)
      }
    }
    await pullBlob('patch')
    await pullBlob('bundle')
    try {
      return await this.imports.branchCommit(moveId, { transport: answer.transport, bundle: answer.bundle, patch: answer.patch })
    } catch (err) {
      if (answer.transport !== 'origin' || !(err instanceof BranchFetchFailed)) throw err
      this.log(`could not fetch from origin here (${(err as Error).message}); asking ${link.env.name} for a bundle`)
      const again = await link.request<SessionExportBranchAnswer>('session.export.branch.begin', { moveId, have }, { timeoutMs: 10 * STEP_TIMEOUT_MS })
      if (again.transport === 'bundle') {
        for (let c = 0; c < (again.bundle?.chunks ?? 0); c++) {
          const frame = await link.request<SessionMoveBlobFrame>('session.export.branch.chunk', { moveId, blob: 'bundle', chunk: c }, { timeoutMs: STEP_TIMEOUT_MS })
          this.imports.branchChunk(frame)
        }
      }
      return this.imports.branchCommit(moveId, { transport: again.transport, bundle: again.bundle, patch: again.patch })
    }
  }

  private nameEnded(manifest: SessionMoveManifest): void {
    const ended = this.deps.registry.endedJobs?.(manifest.rootId) ?? []
    if (ended.length) manifest.ended = ended.slice(0, ENDED_JOBS_MAX).map((label) => label.slice(0, ENDED_JOB_MAX))
  }

  /** The branch step's note, as one quiet row on the thread now that it is live here. */
  private noteLanded(rootId: string): void {
    const note = this.imports.takeNote(rootId)
    if (note) this.deps.registry.append?.(rootId, { type: 'status', status: 'idle', detail: note })
  }

  // ── the box's call: a move between two other computers ─────────────────

  /**
   * Carry a thread from one computer to another, neither of them this host (lane N5): the pull's half against `from`
   * and the push's half against `to`, each frame passed on as it came and none kept here. The digest is this host's
   * own reading of the chain, so both ends are held to what passed through. A record of the move stays until the
   * landing is released, so a lost answer or a restart here settles when both ends are next in reach.
   */
  private async relay(sessionId: string, from: string, to: string, asker: MoveAsker | undefined, { byTool, why, endJobs }: MoveTerms): Promise<SessionMoveResult> {
    const src = this.link(from)
    const dst = this.link(to)
    const moveId = randomUUID()
    const bare = (await this.deps.host.codeOnly?.(to)) ?? false
    const manifest = await src.request<SessionMoveManifest>('session.export.begin', { sessionId, moveId, ...(byTool ? { byTool } : {}), ...(why ? { why } : {}), ...(endJobs ? { endJobs } : {}), ...(bare ? { bare: true } : {}), to, ...(asker ? { asker } : {}) }, { timeoutMs: STEP_TIMEOUT_MS })
    // An older build there reads past `bare`: its thread would leave with its job and its whole log unread.
    if (bare && !manifest.bare) {
      await src.request('session.export.abort', { moveId, sessionId: manifest.rootId }).catch(() => undefined)
      throw new Error(`Update Docket on ${src.env.name} before its threads move to a worker.`)
    }
    if (manifest.from !== from || manifest.to !== to || manifest.moveId !== moveId || manifest.rootId !== sessionId) {
      await src.request('session.export.abort', { moveId, sessionId: manifest.rootId }).catch(() => undefined)
      throw new Error(`${src.env.name} answered a move it was not asked for`)
    }
    const record: RelayRecord = { moveId, sessionId: manifest.rootId, from, to, at: Date.now() }
    this.keepRelay(record)
    this.busy.add(manifest.rootId)
    try {
      return await this.carry(src, dst, manifest, asker, byTool)
    } finally {
      this.busy.delete(manifest.rootId)
    }
  }

  private async carry(src: MoveLink, dst: MoveLink, manifest: SessionMoveManifest, asker?: MoveAsker, byTool?: ByTool): Promise<SessionMoveResult> {
    const { moveId, to } = manifest
    let landed: SessionImportBeginAnswer
    let landing: SessionMoveBranchLanding | null = null
    let digest: string
    try {
      if (byTool) checkToolMove(manifest.sessions, byTool)
      checkProjectMove(this.deps.host, manifest.from, manifest.sessions)
      checkProjectMove(this.deps.host, manifest.to, manifest.sessions)
      landed = await dst.request<SessionImportBeginAnswer>('session.import.begin', { manifest, relaySource: manifest.from, ...(asker ? { asker } : {}) }, { timeoutMs: BEGIN_TIMEOUT_MS })
      if (manifest.branch && landed.branchPlan) landing = await this.relayBranch(src, dst, moveId, landed.branchPlan.have)
      let chain = chainStart(moveId, manifest.rootId)
      for (let i = 0; i < manifest.parts; i++) {
        const frame = await src.request<SessionMoveFrame>('session.export.part', { moveId, index: i }, { timeoutMs: STEP_TIMEOUT_MS })
        chain = chainNext(chain, frame.part)
        if (frame.index !== i || frame.sha !== chain) throw new Error(`${src.env.name} sent a part that does not match its digest`)
        await dst.request('session.import.part', frame, { timeoutMs: STEP_TIMEOUT_MS })
      }
      digest = finalDigest(chain, manifest)
      const held = await dst.request<{ digest: string }>('session.import.commit', { moveId, digest }, { timeoutMs: STEP_TIMEOUT_MS })
      if (held.digest !== digest) throw new Error(`${dst.env.name} holds something else than what was sent`)
    } catch (err) {
      // Neither end gave anything up yet: the landing goes, the freeze lifts.
      await dst.request('session.import.abort', { moveId, sessionId: manifest.rootId }).catch(() => undefined)
      await src.request('session.export.abort', { moveId, sessionId: manifest.rootId }).catch(() => undefined)
      this.dropRelay(moveId)
      throw err
    }
    try {
      const answer = await src.request<{ digest: string }>('session.export.commit', { moveId, digest }, { timeoutMs: STEP_TIMEOUT_MS })
      if (answer.digest !== digest) throw new Error(`${src.env.name} sent something else than what landed`)
    } catch (err) {
      // Did the source keep its tombstone before the answer went missing? If it is whole still, the landing goes.
      const rows = await src.request<{ rows: SessionMoveRowState[] }>('session.move.status', { environmentId: to, ids: [manifest.rootId] }, { timeoutMs: STEP_TIMEOUT_MS }).catch(() => null)
      const root = rows?.rows.find((r) => r.id === manifest.rootId)
      if (root && !(root.state === 'tombstone' && root.peer === to)) {
        await dst.request('session.import.abort', { moveId, sessionId: manifest.rootId }).catch(() => undefined)
        await src.request('session.export.abort', { moveId, sessionId: manifest.rootId }).catch(() => undefined)
        this.dropRelay(moveId)
        throw err
      }
      if (!root) throw new Error(`the move did not finish (${(err as Error).message}); it settles when ${src.env.name} answers again`)
    }
    let pendingRelease = false
    try {
      await dst.request('session.import.release', { moveId, sessionId: manifest.rootId }, { timeoutMs: STEP_TIMEOUT_MS })
      this.dropRelay(moveId)
    } catch (err) {
      pendingRelease = true
      this.log(`${manifest.rootId}: release on ${dst.env.name} did not answer (${(err as Error).message}); it settles when both are in reach`)
    }
    this.log(`${manifest.rootId} carried from ${src.env.name} to ${dst.env.name}: ${manifest.sessions.length} session(s), ${manifest.parts} part(s)`)
    return this.result(manifest, landing?.cwd ?? landed.cwd, pendingRelease, manifest.branch ? { descriptor: manifest.branch } : null, landing)
  }

  /** The branch step between two other computers: the source makes the bundle against what the receiver holds, the blobs pass through. */
  private async relayBranch(src: MoveLink, dst: MoveLink, moveId: string, have: readonly string[]): Promise<SessionMoveBranchLanding> {
    const pass = async (answer: SessionExportBranchAnswer, blobs: readonly ('bundle' | 'patch')[]): Promise<void> => {
      for (const blob of blobs) {
        const meta = blob === 'bundle' ? answer.bundle : answer.patch
        for (let c = 0; c < (meta?.chunks ?? 0); c++) {
          const frame = await src.request<SessionMoveBlobFrame>('session.export.branch.chunk', { moveId, blob, chunk: c }, { timeoutMs: STEP_TIMEOUT_MS })
          await dst.request('session.import.branch.chunk', frame, { timeoutMs: STEP_TIMEOUT_MS })
        }
      }
    }
    const commit = (a: SessionExportBranchAnswer): Promise<SessionMoveBranchLanding> =>
      dst.request<SessionMoveBranchLanding>('session.import.branch.commit', { moveId, transport: a.transport, bundle: a.bundle, patch: a.patch }, { timeoutMs: 10 * STEP_TIMEOUT_MS })
    const answer = await src.request<SessionExportBranchAnswer>('session.export.branch.begin', { moveId, have }, { timeoutMs: 10 * STEP_TIMEOUT_MS })
    await pass(answer, ['patch', 'bundle'])
    try {
      return await commit(answer)
    } catch (err) {
      if (answer.transport !== 'origin' || !FETCH_FAILED.test((err as Error).message)) throw err
      // The receiver could not reach origin: asked again, the source sends the commits as a bundle.
      this.log(`${dst.env.name} could not fetch from origin (${(err as Error).message}); asking ${src.env.name} for a bundle`)
      const again = await src.request<SessionExportBranchAnswer>('session.export.branch.begin', { moveId, have }, { timeoutMs: 10 * STEP_TIMEOUT_MS })
      await pass(again, ['bundle'])
      return commit(again)
    }
  }

  private keepRelay(r: RelayRecord): void {
    this.deps.store?.setSetting(`${RELAY_PREFIX}${r.moveId}`, JSON.stringify(r))
  }

  private dropRelay(moveId: string): void {
    this.deps.store?.setSetting(`${RELAY_PREFIX}${moveId}`, null)
  }

  /** The moves this host carried that are not known to be done. */
  relays(): RelayRecord[] {
    const rows = this.deps.store?.settingsWithPrefix?.(RELAY_PREFIX) ?? new Map<string, string>()
    const out: RelayRecord[] = []
    for (const value of rows.values()) {
      try {
        const r = JSON.parse(value) as RelayRecord
        if (r && typeof r.moveId === 'string' && typeof r.from === 'string' && typeof r.to === 'string') out.push(r)
      } catch {
        /* a bad record is no record */
      }
    }
    return out
  }

  /**
   * Finish the moves this host carried with `envId` as an end, once both ends are in reach (on every registration):
   * each end's rows about the other, read and settled by the same rule as two linked hosts', every step asked of the
   * ends. A record goes when neither end holds anything of the move.
   */
  async settleRelays(envId?: string): Promise<void> {
    for (const r of this.relays()) {
      if (envId && r.from !== envId && r.to !== envId) continue
      if (this.busy.has(r.sessionId)) continue
      const a = this.reach(r.from)
      const b = this.reach(r.to)
      if (!a || !b) continue
      try {
        const [ra, rb] = await Promise.all([
          a.request<{ rows: SessionMoveRowState[] }>('session.move.status', { environmentId: r.to, ids: [r.sessionId] }, { timeoutMs: STEP_TIMEOUT_MS }),
          b.request<{ rows: SessionMoveRowState[] }>('session.move.status', { environmentId: r.from, ids: [r.sessionId] }, { timeoutMs: STEP_TIMEOUT_MS })
        ])
        const l = ra.rows.find((x) => x.id === r.sessionId) ?? { id: r.sessionId, state: 'absent' as const }
        const rr = rb.rows.find((x) => x.id === r.sessionId) ?? { id: r.sessionId, state: 'absent' as const }
        const step = settleStep(l, rr, r.to, r.from)
        if (step.local) await a.request(LOCAL_AS_CALL[step.local], { sessionId: r.sessionId }, { timeoutMs: STEP_TIMEOUT_MS })
        if (step.remote) await b.request(step.remote, { sessionId: r.sessionId }, { timeoutMs: STEP_TIMEOUT_MS })
        // A's side is the source's: a landing there (`provisional`) is another move's, never this record's to hold.
        const open = (x: SessionMoveRowState): boolean => x.state === 'exporting' || x.state === 'provisional'
        if (step.local || step.remote || (!open(l) && !open(rr))) {
          this.dropRelay(r.moveId)
          this.log(`settled the move of ${r.sessionId} from ${a.env.name} to ${b.env.name}${step.local || step.remote ? `: ${[step.local, step.remote].filter(Boolean).join(', ')}` : ''}`)
        }
      } catch (err) {
        this.log(`settle the move of ${r.sessionId} from ${r.from} to ${r.to}: ${(err as Error).message}`)
      }
    }
  }

  /** What the move confirm says about a thread's branch: this host's own, or asked of the host that holds it. */
  async preview(params: { sessionId: string; from?: string }): Promise<SessionMovePreview> {
    if (params.from && params.from !== this.me) {
      // A computer this host does not reach is asked through the box, which reaches it.
      const hub = this.reach(params.from) ? null : (this.deps.hub?.() ?? null)
      if (hub) return hub.request<SessionMovePreview>('session.move.preview', { sessionId: params.sessionId, from: params.from }, { timeoutMs: STEP_TIMEOUT_MS })
      return this.link(params.from).request<SessionMovePreview>('session.move.preview', { sessionId: params.sessionId }, { timeoutMs: STEP_TIMEOUT_MS })
    }
    const row = this.deps.host.db.prepare(`SELECT cwd, json_extract(opened_repo, '$.cwd') AS opened FROM sessions WHERE id = ?`)
      .get(params.sessionId) as { cwd: string; opened: string | null } | undefined
    if (!row) throw new Error(`unknown session: ${params.sessionId}`)
    return previewBranch(row.opened ?? (await this.deps.host.moveFolder?.(params.sessionId, false)) ?? row.cwd, this.deps.host.git ?? runGit)
  }

  private result(
    m: SessionMoveManifest,
    cwd: string,
    pendingRelease: boolean,
    branch: Pick<PreparedBranch, 'descriptor'> | null,
    landing: SessionMoveBranchLanding | null
  ): SessionMoveResult {
    const carried = m.files.some((f) => f.kind !== 'html')
    return {
      sessionId: m.rootId,
      sessionIds: m.sessions.map((s) => String(s.id)),
      from: m.from,
      to: m.to,
      cwd,
      events: Object.values(m.events).reduce((a, b) => a + b, 0),
      files: m.files.length,
      transcript: m.transcriptMissing.length ? 'missing' : carried ? 'moved' : 'none',
      dirty: m.dirty,
      dirtyMore: m.dirtyMore,
      checkpointsStayed: m.checkpoints,
      ...(m.filesStay ? { filesStayed: true } : {}),
      branch: branch && landing ? { ...branch.descriptor, landing } : null,
      ...(pendingRelease ? { pendingRelease } : {})
    }
  }

  // ── a peer's side: the receiver of a push ──────────────────────────────

  private touchImport(moveId: string): void {
    const old = this.importTimers.get(moveId)
    if (old) clearTimeout(old)
    const timer = setTimeout(() => {
      this.importTimers.delete(moveId)
      if (!this.imports.active.includes(moveId)) return
      void this.imports.forget(moveId)
      const dropped = dropLanding(this.deps.host, { moveId })
      this.log(`landing ${moveId} went idle; dropped ${dropped.length} row(s)`)
    }, this.deps.idleMs ?? IDLE_MS)
    timer.unref()
    this.importTimers.set(moveId, timer)
  }

  private untouchImport(moveId: string): void {
    const t = this.importTimers.get(moveId)
    if (t) clearTimeout(t)
    this.importTimers.delete(moveId)
  }

  /** Whoever the box vouched for, judged here of this host (a call with no asker is this host's own or its link's). */
  private judge(asker: MoveAsker | undefined): void {
    const why = asker && this.deps.terms ? this.deps.terms(asker) : null
    if (why) throw new Error(`forbidden: ${why}`)
  }

  async importBegin(manifest: SessionMoveManifest, asker?: MoveAsker, source = asker?.environmentId): Promise<SessionImportBeginAnswer> {
    this.judge(asker)
    if (!source || source !== manifest.from) throw new Error('The move source does not match the sending computer.')
    const answer = await this.imports.begin(manifest)
    this.touchImport(manifest.moveId)
    return answer
  }

  importBranchChunk(frame: SessionMoveBlobFrame): { chunk: number } {
    this.touchImport(frame.moveId)
    return this.imports.branchChunk(frame)
  }

  async importBranchCommit(params: { moveId: string; transport: 'origin' | 'bundle' | 'none'; bundle: SessionMoveBlob | null; patch: SessionMoveBlob | null }): Promise<SessionMoveBranchLanding> {
    this.touchImport(params.moveId)
    const landing = await this.imports.branchCommit(params.moveId, params)
    this.touchImport(params.moveId)
    return landing
  }

  importPart(frame: SessionMoveFrame): { index: number } {
    this.touchImport(frame.moveId)
    return this.imports.part(frame)
  }

  importCommit(moveId: string, digest: string): { digest: string } {
    this.untouchImport(moveId)
    return this.imports.commit(moveId, digest)
  }

  importRelease(params: { moveId?: string; sessionId: string }): { sessionIds: string[] } {
    const ids = claimLanding(this.deps.host, params)
    if (ids.length) {
      this.deps.registry.arrived(ids)
      this.noteLanded(params.sessionId)
    }
    return { sessionIds: ids }
  }

  async importAbort(params: { moveId?: string; sessionId?: string }): Promise<{ dropped: number }> {
    if (params.moveId) {
      this.untouchImport(params.moveId)
      await this.imports.forget(params.moveId)
    }
    let dropped = params.moveId ? dropLanding(this.deps.host, { moveId: params.moveId }) : []
    if (dropped.length === 0 && params.sessionId) dropped = dropLanding(this.deps.host, { sessionId: params.sessionId })
    return { dropped: dropped.length }
  }

  // ── a peer's side: the source of a pull ────────────────────────────────

  private touchExport(moveId: string): void {
    const state = this.exports.get(moveId)
    if (!state) return
    if (state.timer) clearTimeout(state.timer)
    state.timer = setTimeout(() => {
      this.log(`export ${moveId} went idle; the thread stays here`)
      this.exportAbort({ moveId })
    }, this.deps.idleMs ?? IDLE_MS)
    state.timer.unref()
  }

  async exportBegin(params: { sessionId: string; moveId: string; to: string; byTool?: ByTool; why?: string; asker?: MoveAsker; endJobs?: true; bare?: true }): Promise<SessionMoveManifest> {
    const { host, registry } = this.deps
    this.judge(params.asker)
    // The caller is another host's main process (the box never dials the Mac, so `to` need not be a peer here).
    if (params.to === this.me) throw new Error('the thread is already on this host')
    const rootId = registry.rootSessionOf(params.sessionId)
    if (rootId !== params.sessionId) throw new Error('a subagent moves with its thread; move the thread')
    const ids = await registry.freezeForMove(rootId, (frozen) => setMovingTo(host.db, frozen, params.to, params.moveId), { endJobs: params.endJobs, bare: params.bare, staysOff: (tree) => staysOffWorkers(host, tree) })
    // Read before anything is copied: a Stop or Pause from here on may not be in the copy.
    const halts = registry.haltCount?.(ids) ?? 0
    try {
      this.deps.flush?.()
      const bare = registry.leavesBare?.(rootId)
      const branch = await this.prepare(rootId, params.moveId, params.to, params.byTool, bare)
      const exp = await MoveExport.build(host, rootId, params.moveId, params.to, branch, bare)
      if (params.why) exp.manifest.why = params.why
      if (bare) exp.manifest.bare = true
      this.nameEnded(exp.manifest)
      this.exports.set(params.moveId, { exp, ids, to: params.to, timer: null, halts })
      this.touchExport(params.moveId)
      return exp.manifest
    } catch (err) {
      setMovingTo(host.db, ids, null, null)
      registry.thawed(ids)
      throw err
    }
  }

  /** The puller named what it holds: make the bundle when one is needed (again as a bundle when its origin fetch failed). */
  async exportBranchBegin(moveId: string, have: readonly string[]): Promise<SessionExportBranchAnswer> {
    const state = this.exports.get(moveId)
    if (!state) throw new Error(`no export ${moveId} here`)
    this.touchExport(moveId)
    const b = state.exp.branch
    if (!b) return { transport: 'none', bundle: null, patch: null, pushError: null }
    if (b.descriptor.transport === 'origin' && state.branchAsked) b.fallBackToBundle('the receiver could not fetch from origin')
    state.branchAsked = true
    if (b.descriptor.transport === 'bundle') await b.makeBundle(have)
    this.touchExport(moveId)
    return { transport: b.descriptor.transport, bundle: b.bundle, patch: b.descriptor.patch, pushError: b.descriptor.pushError }
  }

  exportBranchChunk(moveId: string, blob: 'bundle' | 'patch', chunk: number): SessionMoveBlobFrame {
    const state = this.exports.get(moveId)
    if (!state) throw new Error(`no export ${moveId} here`)
    this.touchExport(moveId)
    return state.exp.branchFrame(blob, chunk)
  }

  exportPart(moveId: string, index: number): SessionMoveFrame {
    const state = this.exports.get(moveId)
    if (!state) throw new Error(`no export ${moveId} here`)
    this.touchExport(moveId)
    return state.exp.part(index)
  }

  async exportCommit(moveId: string, digest: string): Promise<{ digest: string }> {
    const state = this.exports.get(moveId)
    if (!state) throw new Error(`no export ${moveId} here`)
    const mine = state.exp.digest()
    if (mine !== digest) throw new Error('session.export.commit: the digest does not match what was sent')
    // He stopped or paused it while it went: no tombstone, and the puller drops what landed; it stays here, stopped.
    if ((this.deps.registry.haltCount?.(state.ids) ?? 0) !== state.halts) {
      this.exportAbort({ moveId })
      throw new Error(STOPPED_WHILE_MOVING)
    }
    if (state.timer) clearTimeout(state.timer)
    this.exports.delete(moveId)
    state.exp.dispose()
    tombstone(this.deps.host, state.ids, state.to)
    await this.deps.registry.departed(state.exp.manifest.rootId, state.ids, state.to)
    this.log(`${state.exp.manifest.rootId} moved to ${state.to}`)
    return { digest: mine }
  }

  exportAbort(params: { moveId?: string; sessionId?: string }): { thawed: number } {
    const state = params.moveId ? this.exports.get(params.moveId) : undefined
    if (state?.timer) clearTimeout(state.timer)
    if (params.moveId) this.exports.delete(params.moveId)
    state?.exp.dispose()
    let ids = state?.ids ?? (params.moveId ? frozenIds(this.deps.host.db, { moveId: params.moveId }) : [])
    if (ids.length === 0 && params.sessionId) ids = frozenIds(this.deps.host.db, { sessionId: params.sessionId })
    if (ids.length === 0) return { thawed: 0 }
    setMovingTo(this.deps.host.db, ids, null, null)
    this.deps.registry.thawed(ids)
    return { thawed: ids.length }
  }

  status(environmentId: string, ids: string[]): { rows: SessionMoveRowState[] } {
    return { rows: moveStatus(this.deps.host.db, environmentId, ids) }
  }

  // ── settle ─────────────────────────────────────────────────────────────

  /** Finish what a lost message left half done between this host and `peerId`. */
  async settleWith(peerId: string): Promise<void> {
    const link = this.deps.peers.get(peerId)
    if (!link?.connected) return
    const { host, registry } = this.deps
    const db = host.db
    const local = moveStatus(db, peerId, [])
    let remote: SessionMoveRowState[]
    try {
      remote = (await link.request<{ rows: SessionMoveRowState[] }>('session.move.status', { environmentId: this.me, ids: local.map((r) => r.id) }, { timeoutMs: STEP_TIMEOUT_MS })).rows
    } catch (err) {
      // An older host without moves answers "bad request": nothing to settle there.
      if (!/bad request|unknown method|invalid/i.test((err as Error).message)) this.log(`settle with ${link.env.name}: ${(err as Error).message}`)
      return
    }
    const remoteById = new Map(remote.map((r) => [r.id, r]))
    const ids = new Set([...local.map((r) => r.id), ...remote.map((r) => r.id)])
    const thaw: string[] = []
    const claim: string[] = []
    const drop: string[] = []
    const remoteCalls: [string, { sessionId: string }][] = []
    for (const id of ids) {
      if (this.busy.has(id)) continue
      const l = moveStatus(db, peerId, [id]).find((r) => r.id === id) ?? { id, state: 'absent' as const }
      const r = remoteById.get(id) ?? { id, state: 'absent' as const }
      const step = settleStep(l, r, peerId, this.me)
      if (step.local === 'thaw') thaw.push(id)
      else if (step.local === 'claim') claim.push(id)
      else if (step.local === 'drop') drop.push(id)
      if (step.remote) remoteCalls.push([step.remote, { sessionId: id }])
    }
    for (const [method, params] of remoteCalls) await link.request(method, params, { timeoutMs: STEP_TIMEOUT_MS }).catch((err: Error) => this.log(`settle ${method} ${params.sessionId} on ${link.env.name}: ${err.message}`))
    if (thaw.length) {
      setMovingTo(db, thaw, null, null)
      registry.thawed(thaw)
    }
    if (claim.length) {
      const st = db.prepare(`UPDATE sessions SET moving_from = NULL, move_id = NULL WHERE id = ?`)
      for (const id of claim) st.run(id)
      host.forget?.(claim)
      registry.arrived(claim)
    }
    for (const id of drop) dropLanding(host, { sessionId: id })
    const did = thaw.length + claim.length + drop.length + remoteCalls.length
    if (did) this.log(`settled with ${link.env.name}: ${thaw.length} thawed, ${claim.length} claimed, ${drop.length} dropped, ${remoteCalls.length} asked of it`)
  }

  /** At boot: a freeze belongs to a move that ran in the process that quit,
   *  and no move outlives its process, so every one lifts. A landing the
   *  peer still holds is dropped by the next settle (the source is live). */
  thawStale(): number {
    const db = this.deps.host.db
    const ids = (db.prepare(`SELECT id FROM sessions WHERE moving_to IS NOT NULL`).all() as { id: string }[]).map((r) => r.id)
    if (ids.length) setMovingTo(db, ids, null, null)
    return ids.length
  }

  /** Ids of a subtree here (tests). */
  subtree(rootId: string): string[] {
    return subtreeIds(this.deps.host.db, rootId)
  }

  close(): void {
    for (const t of this.importTimers.values()) clearTimeout(t)
    this.importTimers.clear()
    for (const s of this.exports.values()) {
      if (s.timer) clearTimeout(s.timer)
      s.exp.dispose()
    }
  }
}

type SettleCall = 'session.import.abort' | 'session.import.release' | 'session.export.abort'

/**
 * What a half-done move between two hosts needs, from one side's rows (`l`, about `other`) and the other's (`r`,
 * about `self`): the local side thaws a freeze, claims a landing or drops one; the other side is asked one call.
 * Two linked hosts settle by it (`settleWith`), and so does the box for a move it carried (`settleRelays`).
 */
export function settleStep(l: SessionMoveRowState, r: SessionMoveRowState, other: string, self: string): { local: 'thaw' | 'claim' | 'drop' | null; remote: SettleCall | null } {
  const rPeerIsMe = 'peer' in r && r.peer === self
  const lPeerIsIt = 'peer' in l && l.peer === other
  if (l.state === 'exporting' && lPeerIsIt) return { local: 'thaw', remote: r.state === 'provisional' && rPeerIsMe ? 'session.import.abort' : null }
  if (l.state === 'tombstone' && lPeerIsIt) return { local: null, remote: r.state === 'provisional' && rPeerIsMe ? 'session.import.release' : null }
  if (l.state === 'provisional' && lPeerIsIt) {
    if ((r.state === 'tombstone' && rPeerIsMe) || r.state === 'absent') return { local: 'claim', remote: null }
    return { local: 'drop', remote: r.state === 'exporting' && rPeerIsMe ? 'session.export.abort' : null }
  }
  if (r.state === 'provisional' && rPeerIsMe) return { local: null, remote: l.state === 'absent' ? 'session.import.release' : 'session.import.abort' }
  if (r.state === 'exporting' && rPeerIsMe) return { local: null, remote: 'session.export.abort' }
  return { local: null, remote: null }
}

/** A side's local step, asked of it as a call when the box settles for two others. */
const LOCAL_AS_CALL: Record<'thaw' | 'claim' | 'drop', SettleCall> = {
  thaw: 'session.export.abort',
  claim: 'session.import.release',
  drop: 'session.import.abort'
}

/** The `session.move*`, `session.import.*` and `session.export.*` requests, for the server's dispatch. */
export async function handleSessionMove(req: ClientRequest, mover: SessionMover, asker?: MoveAsker): Promise<{ handled: true; result: unknown } | { handled: false }> {
  switch (req.method) {
    case 'session.move':
      return { handled: true, result: await mover.move(req.params, asker) }
    case 'session.import.begin':
      return { handled: true, result: await mover.importBegin(req.params.manifest, asker) }
    case 'session.import.branch.chunk':
      return { handled: true, result: mover.importBranchChunk(req.params) }
    case 'session.import.branch.commit':
      return { handled: true, result: await mover.importBranchCommit(req.params) }
    case 'session.import.part':
      return { handled: true, result: mover.importPart(req.params) }
    case 'session.import.commit':
      return { handled: true, result: mover.importCommit(req.params.moveId, req.params.digest) }
    case 'session.import.release':
      return { handled: true, result: mover.importRelease(req.params) }
    case 'session.import.abort':
      return { handled: true, result: await mover.importAbort(req.params) }
    case 'session.export.begin':
      return { handled: true, result: await mover.exportBegin(req.params) }
    case 'session.export.branch.begin':
      return { handled: true, result: await mover.exportBranchBegin(req.params.moveId, req.params.have) }
    case 'session.export.branch.chunk':
      return { handled: true, result: mover.exportBranchChunk(req.params.moveId, req.params.blob, req.params.chunk) }
    case 'session.export.part':
      return { handled: true, result: mover.exportPart(req.params.moveId, req.params.index) }
    case 'session.export.commit':
      return { handled: true, result: await mover.exportCommit(req.params.moveId, req.params.digest) }
    case 'session.export.abort':
      return { handled: true, result: mover.exportAbort(req.params) }
    case 'session.move.status':
      return { handled: true, result: mover.status(req.params.environmentId, req.params.ids) }
    case 'session.move.preview':
      return { handled: true, result: await mover.preview(req.params) }
    default:
      return { handled: false }
  }
}

const MOVE_REQUESTS = new Map<string, (typeof SessionMoveRequestSchemas)[number]>(SessionMoveRequestSchemas.map((schema) => [schema.shape.method.value, schema]))
/** The calls that start a move on this computer: the box must name who asked, and this computer judges that one. */
const BEGINS: ReadonlySet<string> = new Set(['session.import.begin', 'session.export.begin'])

/**
 * The box's move calls on this computer (`peer.call`, lane N5): a thread moved to or from it on another's ask, the box
 * carrying the parts. Served only for the box this computer links to and that carries moves (`carrier`); a call that
 * starts a move must name its asker, whom this computer judges of itself (`SessionMover.judge`).
 */
export function onMovePeerPush(
  push: ServerPush,
  from: string,
  deps: { mover: SessionMover; carrier: (id: string) => boolean; link: (id: string) => LinkRequest | null; log?: (line: string) => void }
): boolean {
  if (push.push !== 'peer.call' || !isMovePeerMethod(push.method)) return false
  const request = deps.link(from)
  if (!request) return true
  void servePeerCall(
    push,
    from,
    async (method, params) => {
      if (!deps.carrier(from)) throw new Error('forbidden: this computer moves threads only for the box it links to')
      const schema = MOVE_REQUESTS.get(method)
      if (!schema) throw new Error(`unknown method ${method}`)
      const req = schema.parse({ id: push.callId, method, params }) as ClientRequest
      if (BEGINS.has(method) && !(params as { asker?: unknown } | null)?.asker) throw new Error('forbidden: the box named nobody for this move')
      // Only this bound box may vouch for a source it reached on a different socket.
      // A direct push ignores relaySource and uses the sender bound by moveAsk.
      if (req.method === 'session.import.begin')
        return deps.mover.importBegin(req.params.manifest, req.params.asker, req.params.relaySource ?? from)
      const answer = await handleSessionMove(req, deps.mover)
      if (!answer.handled) throw new Error(`unknown method ${method}`)
      return answer.result
    },
    request,
    deps.log
  )
  return true
}
