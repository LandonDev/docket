import { maskGuestAddresses } from '@shared/work/guestChip'
import { lacksNear, lacksSelected, rowsUnread } from '@shared/computer/outward'
import type { ComputerAction } from '@shared/computer/protocol'
import { ROUTINE_UNKNOWN, routineRunUp } from '../provenance'
import type { AddonRow } from '@shared/contract-addons'
import type { SessionMeta } from '@shared/events'
import type { OutboxItem } from '@shared/contract-work-outbox'
import { errorText, needsHim, WORK_HOME, workspaceKindOf, type ActKind, type HeldItem, type LifeosOrigin } from '@shared/work'
import { errorResult } from '../../addons/downstream'
import type { AddonCallResult } from '../../addons/addonWire'
import { fencedSession } from '@shared/work/ids'
import { addonScopeOf, LINKED_SCOPE, linkedScopeOf, REPO_SCOPE, repoOfScope, visibleAddons, workspaceIdOf, WORK_UNSCOPED } from '../../addons/scope'
import { canonical, configureLifeosRow, specDigest } from '../../addonStore'
import { configureComputerHold, heldComputer, HELD_STALE, type HeldComputerCall } from '../../computer/run'
import type { ComputerToolOutcome } from '../../computer/result'
import type { CtxPart } from '../ctx'
import { lifeosAddress, lifeosSeamsFor } from '../lifeos/ctx'
import { WORK_MODULES, type ActKindDef, type WorkCtx } from '../modules'
import { actingJob, asJob, besideJob, jobById, jobUnasked, plainJobsOf, pressOnlyLine, scopeFactsOf, standingJobsOf, workAddonScope, WORK_ORPHAN, WORK_PROVIDERS, type JobHint } from '../scope'
import { ONE_KIND_ASK_MS } from '../oneKind'
import { rowOf } from '../sessionRow'
import { addonCallKind, makeAddonGate, sealAddonMatcher, stampOrigin, type AddonCallPayload } from './catch'
import { registerHeldKinds } from './move'
import { ActKinds, ActNotSent, ActStale } from './kinds'
import { calendarOpKind, LifeosHeldItems, mailSendKind } from './lifeosHeld'
import { EarnedStore } from './earned'
import { ComputerActMatcherSchema, ComputerActPayloadSchema, computerGrantFits, waitsAsUpload, type ComputerActMatcher, type ComputerActPayload } from './computerGrant'
import { Outbox } from './outbox'
import { isLifeosRow, isLifeosSpec, type RuleAddons } from './rules'
import { addonTouch } from '../working'
import { WorkspaceServers } from './workspaceServers'
import { HeldStore, HELD_TABLE } from './store'
import { heldKey, syncTells, tellHeld, type TellsDeps } from './tells'
import { heldLine, RAN_SINCE, ranSinceNote, UPLOAD_RUNS, uploadRunsNote, REFUSED_JOB_UNASKED, REFUSED_REVIEWER } from './words'
import { OutboxRequests } from './requests'
import { hisZone } from '../clock'

/**
 * `ctx.held`, and the hold's wiring into the host (docs/agents/work-outbox.md).
 * Made once at boot, Work on or off, since a Work row keeps its fence with
 * the switch off: the catch on every add-on call, the hold on a Work
 * thread's computer acts and the guard on the LifeOS add-on row are all
 * installed here and read the row, never the switch. Only the watch on
 * LifeOS's held items runs while Work is on.
 */

/** A computer act the host kept for the owner's press: what he is shown, and what must still hold when he presses. */
export { ComputerActPayloadSchema, type ComputerActPayload } from './computerGrant'

/** What the outbox module's handlers reach (work/outbox/index.ts). */
export interface OutboxHost {
  servers: WorkspaceServers
  outbox: Outbox
  store: HeldStore
  earned: EarnedStore
  addons: RuleAddons | null
  setForWork(addonId: string, forWork: boolean): boolean
  mcpUrl(): string
  isWorkScope(workspaceId: string): boolean
  /** whether a workspace is a repo linked to a job here: its plain threads' calls of its own add-ons follow his rules */
  linkedRepo(workspaceId: string): boolean
  /** whether a row is this host's own LifeOS add-on, marked and pointed at LifeOS */
  isLifeosRow(row: AddonRow): boolean
  /** One LifeOS call for a thread of a job here that runs on another of his computers, stamped with `origin`; its caller has checked the thread (lifeos/far.ts). Absent where no add-on runs. */
  farLifeos?(row: AddonRow, tool: string, args: Record<string, unknown>, origin: LifeosOrigin, signal: AbortSignal): Promise<AddonCallResult>
  /** drop what the hold keeps in memory for threads that are gone */
  forget(sessionIds: readonly string[]): void
  /** a thread's requests for his press (requests.ts) */
  requests: OutboxRequests
}
const hosts = new WeakMap<WorkCtx, OutboxHost>()
export const outboxHostOf = (ctx: WorkCtx): OutboxHost | undefined => hosts.get(ctx)

/** A burst of Outbox changes brings what it tells up to date once. */
export const TELL_SYNC_MS = 250

/** The run a thread acts for when this host cannot follow its line to the end: no routine has it, so no grant fits it. */
export { ROUTINE_UNKNOWN }

/** Said in the item, after what the step acts on, where the window had rows the read did not hold. */
export const ROWS_UNREAD = 'Rows out of view were not read.'
/** A held act's thread was deleted or archived since: nothing is carried out for it. */
export const THREAD_GONE = 'Its thread was deleted or archived. Nothing was sent.'
/** A held act rebuilt after a restart whose row names no window: nothing says which window he was shown. */
export const NO_WINDOW = 'The app restarted, and this step did not say which window it was read in. Ask the thread again. Nothing was sent.'
/** The computer a held act was read on is not on this host now. */
export const NO_COMPUTER = 'The computer this was held on is not running here now. Press again once it is running.'

/** The answer, or undefined when it fails or takes longer than a thread's own work may wait on a job's home. */
const soon = async <T>(run: Promise<T>): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ONE_KIND_ASK_MS)))
  return Promise.race([run.catch(() => undefined), late]).finally(() => clearTimeout(timer))
}

const outcomeText = (out: ComputerToolOutcome): string => [...out.steps, ...(out.body ? [out.body] : [])].join('\n')

export const heldPart: CtxPart<'held'> = (ctx, deps) => {
  const facts = scopeFactsOf(deps.registry)
  const store = new HeldStore(deps.db)
  const earned = new EarnedStore(deps.db)
  const kinds = new ActKinds(() => WORK_MODULES)
  const mcpUrl = (): string => lifeosSeamsFor.current?.address?.mcpUrl ?? lifeosAddress().mcpUrl
  const servers = new WorkspaceServers(ctx, deps, store, mcpUrl)
  deps.whileOn(() => deps.addonGrants?.onSecretChange(id => servers.secretChanged(id)))
  const isWorkScope = (workspaceId: string): boolean =>
    workspaceId === WORK_HOME || workspaceId === WORK_ORPHAN || facts.workspaces().some((w) => w.id === workspaceId && workspaceKindOf(w) === 'work')
  const rootOf = (sessionId: string): string => {
    // Undecorated: this runs inside Outbox reads, and a Work root's decoration reads the Outbox.
    let at = rowOf(deps.registry, sessionId)
    for (let hops = 0; at?.parentId && hops < 32; hops++) at = rowOf(deps.registry, at.parentId)
    return at?.id ?? sessionId
  }
  /**
   * The routine run a thread acts for: its own, or the nearest above it by
   * parent or starter. A run's subagent acts for the run. A thread whose line
   * this host cannot follow to its end (a parent on another host, or more than
   * 32 links) acts for an unknown run, which takes no grant (milestone 50's
   * hold review, finding 5).
   */
  // (a thread this host has no row of acts for no run, as before: the shared walk says unknown for it)
  const routineRunOf = (sessionId: string): string | null => (deps.registry.get(sessionId) ? routineRunUp((id) => deps.registry.get(id), sessionId) : null)

  // What a stop left behind: a row that was being sent is never sent again by the host. A live act keeps waiting: its
  // press makes the call again from the row and reads the window first (`computer.act` below).
  const hadRows = (): boolean => !!deps.db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(HELD_TABLE)
  try {
    if (hadRows()) {
      const { interrupted, missed } = store.recover()
      if (interrupted || missed) ctx.log(`outbox: ${interrupted} send(s) were cut off by a stop and wait on the owner; ${missed} scheduled send(s) missed their time`)
    }
  } catch (err) {
    ctx.log(`outbox: could not put right what a stop left: ${errorText(err)}`)
  }

  // What the Outbox tells him goes through `ctx.tell` (tells.ts): the digest's rule decides whether a held item
  // interrupts (it has a clock) or waits. The thread's notifier is no longer called from here.
  const tells: TellsDeps = { ctx, kindOf: (kind) => kinds.get(kind as ActKind) ?? undefined, workspaces: () => facts.workspaces() }
  const notify = (item: OutboxItem): void => {
    try {
      tellHeld(tells, item)
    } catch (err) {
      ctx.log(`outbox: the held item was not told: ${errorText(err)}`)
    }
  }
  const outbox = new Outbox({
    ctx,
    store,
    kinds,
    // And every thread that is not a Work thread, with whatever it made or started: a thread in a repo reads the
    // repo's text, so what it holds goes by his own press on the item alone, never by a grant or by "Approve
    // everything automatically". That covers his own plain thread that has its job's things (work/scope.ts
    // `plainJobNow`) without asking which kind it is, and a Work thread such a thread starts in the job.
    needsProjectPress: id => pressOnlyLine(key => rowOf(deps.registry, key), id),
    scopeKeyOf(sessionId, workspaceId) {
      const session = deps.registry.get(sessionId)
      const key = session ? workAddonScope(facts, session, { workspaceId }) : null
      return key && key !== WORK_ORPHAN ? key : null
    },
    jobNamed(sessionId, workspaceId) {
      const session = workspaceId ? rowOf(deps.registry, sessionId) : null
      const jobs = session ? plainJobsOf(facts, session) : []
      return jobs.length > 1 ? (jobs.find((job) => job.id === workspaceId)?.name ?? null) : null
    },
    // The routines pillar keeps its runs (milestone 32); until it does, no run is known and a routine's act takes no grant.
    routineOf(runId) {
      try {
        const row = deps.db.prepare(`SELECT routine_id FROM work_routine_runs WHERE id = ?`).get(runId) as { routine_id?: string } | undefined
        return row?.routine_id ?? null
      } catch {
        return null
      }
    },
    rootOf,
    routineRunOf,
    whisper: (sessionId, text) => deps.registry.whisper(sessionId, maskGuestAddresses(text)),
    notify,
    earned,
    asked: (sessionId) => ctx.threads.asked(sessionId)
  })
  outbox.seals.set('addon.call', sealAddonMatcher as never)
  // An item that reached its end is no longer waiting: its row goes at once. Whatever else moved (a failed send, an
  // offer, an item decided on another device) is brought up to date a moment later, once for a burst of changes.
  outbox.onDecided((item) => {
    // One that still waits on him (a failed send, one out of date) is told again as it stands by the sync below.
    if (!needsHim(item)) ctx.tell.done(heldKey(item.ref))
  })
  let syncing: ReturnType<typeof setTimeout> | null = null
  outbox.onChange(() => {
    if (syncing) return
    syncing = setTimeout(() => {
      syncing = null
      syncTells(tells, {
        waiting: () => outbox.list({ show: 'waiting', limit: 500 }).items,
        offers: () => outbox.offers(),
        lifeosLoaded: () => outbox.lifeos?.loadedTables?.() ?? null
      })
    }, TELL_SYNC_MS)
    syncing.unref?.()
  })

  // ── the catch on every add-on call ──────────────────────────────────
  const addons: RuleAddons | null = deps.addons ?? null
  let farLifeos: OutboxHost['farLifeos']
  let runsNow: ((item: OutboxItem) => Promise<boolean>) | undefined
  if (addons && deps.addonHost) {
    // An unknown run is stamped as it is, so a LifeOS draft from such a thread takes no grant either (milestone 50's hold re-review, 13).
    const origin = (sessionId: string, of?: JobHint): LifeosOrigin | null => {
      const root = deps.registry.get(rootOf(sessionId))
      if (!root) return null
      const scope = ctx.scopeOf(root.id, of)
      const workspaceId = scope?.workspaceId ?? (root.projectId ? deps.registry.getProject(root.projectId)?.workspaceId : null) ?? root.workspaceId ?? null
      return { app: 'tempcode', threadId: root.id, host: ctx.host, ...(workspaceId ? { workspaceId } : {}), ...(routineRunOf(sessionId) ? { routineRunId: routineRunOf(sessionId)! } : {}) }
    }
    /** What a thread in a repo is to a job (catch.ts `CatchDeps.plain`). */
    const plain = (sessionId: string): 'job' | { refuse: string } | null => {
      const session = rowOf(deps.registry, sessionId)
      if (!session || fencedSession(session) || !ctx.enabled()) return null
      if (plainJobsOf(facts, session).length) return 'job'
      // A reviewer, and whatever works for one, reads text that is not his: it carries no job, and sends nothing past the hold of the thread it reviews for.
      for (let at: typeof session | null = session, hops = 0; at && hops < 32; hops++, at = at.parentId ? rowOf(deps.registry, at.parentId) : null)
        if (at.agentType === 'reviewer') return besideJob(facts, session) ? { refuse: REFUSED_REVIEWER } : null
      const asks = WORK_PROVIDERS.includes(session.provider) && deps.homeRoute?.ownHost?.()
      return asks && jobUnasked(facts, session) ? { refuse: REFUSED_JOB_UNASKED } : null
    }
    /**
     * The job a plain thread's call of an add-on no job owns is held under: the one the call names (its `job`,
     * `sector` or `workspace`), else the one the thread was opened from (its record), else the first by name. Null for
     * any other thread or add-on.
     */
    const jobFor = (session: SessionMeta, row: AddonRow, args: Record<string, unknown>): string | null => {
      if (fencedSession(session) || (row.workspaceId !== null && isWorkScope(row.workspaceId)) || isLifeosRow(addons, row, mcpUrl())) return null
      const jobs = ctx.enabled() ? plainJobsOf(facts, session) : []
      const said = [args.job, args.sector, args.workspace].flatMap((word) => (typeof word === 'string' && word.trim() ? [word.trim().toLowerCase()] : []))
      const named = jobs.find((job) => said.some((word) => word === job.name.toLowerCase() || word === job.sector || word === job.id.toLowerCase()))
      return (named ?? jobs.find((job) => job.id === facts.carried?.(session.id)) ?? jobs[0])?.id ?? null
    }
    const gate = makeAddonGate({ outbox, store, addons, sessions: deps.registry, mcpUrl, isWorkScope, originOf: origin, plain, modules: () => WORK_MODULES, ctx, log: ctx.log })
    // A linked scope names the workspace whose LifeOS row it reads and, for a code thread a job's thread started,
    // that thread's own job (addons/scope.ts `LINKED_JOB`). A repo may be linked to several jobs: the grant, the
    // home asked and the tool's rule are this thread's own job's, never another's.
    const jobIn = (scope: string | null) => {
      const named = scope?.startsWith(LINKED_SCOPE) ? linkedScopeOf(scope) : null
      const id = named ? named.workspace : scope
      return { named, job: (named?.job ? jobById(facts, named.job) : null) ?? facts.workspaces().find(w => w.id === id && w.kind === 'work') }
    }
    const authorize = async (sessionId: string, addon: AddonRow, tool: string, work: boolean, own = false) => {
      const session = rowOf(deps.registry, sessionId)
      if (!session) throw new Error('Cannot verify this thread for an add-on call.')
      const scope = addonScopeOf(deps.registry, session)
      if (scope === WORK_UNSCOPED) throw new Error('Cannot verify this workspace.')
      // A plain repo thread on this computer's own LifeOS key for a job another computer keeps (addons/scope.ts
      // `withJobKeys`): that home says at each call whether the repo is still the job's, as for the job's tools.
      // Where this computer has no key the call itself goes to that home, which checks the same (lifeos/far.ts).
      const carried = !!deps.addonHost?.carries(addon)
      const theirs = !fencedSession(session) && addon.workspaceId !== null && addon.workspaceId !== repoOfScope(scope)
      if (theirs && addons.workMarks(addon.id)?.role === 'lifeos') {
        if (!carried && !deps.registry.projectSites) throw new Error('Cannot verify this repo with the job’s home.')
        if (!carried) await deps.registry.projectSites!.confirmKey(session, addon.workspaceId!)
      } else if (theirs && isWorkScope(addon.workspaceId!) && (!scope?.startsWith('~') || scope.startsWith(REPO_SCOPE))) {
        // An add-on a job of its repo owns: his plain thread uses it as the job's own thread does, each held call for his
        // press alone. The repo is still that job's, by its home's word where another computer keeps it.
        const refused = new Error('This workspace cannot use that server.')
        const ids = [session.id, rootOf(session.id)]
        const mine = (): boolean => {
          const live = rowOf(deps.registry, sessionId)
          const now = addons.get(addon.id)
          return !!live && !!now && !!deps.addons && specDigest(now.spec) === specDigest(addon.spec) && visibleAddons(deps.addons, addonScopeOf(deps.registry, live)).some(r => r.id === addon.id)
        }
        const job = plainJobsOf(facts, session).find(j => j.id === addon.workspaceId)
        if (!job || !mine()) throw refused
        if (job.home) {
          if (!deps.registry.projectSites) throw new Error('Cannot verify this repo with the job’s home.')
          await asJob(ids, job.id, () => deps.registry.projectSites!.confirm(session))
          if (!mine()) throw refused
        }
        return { work: true, workspaceGrant: true, homeRule: undefined }
      } else if (!own && !fencedSession(session) && (scope?.startsWith(REPO_SCOPE) || actingJob(session.id)) && !isLifeosRow(addons, addon, mcpUrl())) {
        // Its repo's own add-on or a global one of his, in a plain thread that carries a job: judged as that job's own
        // thread's call is, under the job this act is for (`jobFor`), or the one it was held under at his press
        // (gone, once he removed that link).
        const job = plainJobsOf(facts, session).find(j => j.id === actingJob(session.id))
        const now = addons.get(addon.id)
        if (!job || !now || !deps.addons || specDigest(now.spec) !== specDigest(addon.spec) || !visibleAddons(deps.addons, scope).some(r => r.id === addon.id))
          throw new Error('This workspace cannot use that server.')
        // On a computer that stands in for the job his rule for the tool is the home's, as for the job's own threads
        // there. The thread's work in its repo needs nothing of that home: one that does not say leaves the rules kept here.
        const told = job.home && addon.workspaceId === null && !addons.workMarks(addon.id)?.forWork
          ? await soon(servers.check(job, addon, tool)) : undefined
        return { work: true, workspaceGrant: true, homeRule: told?.rule, homeUnset: told?.unset }
      }
      if (!work && !fencedSession(session) && !(scope && (isWorkScope(scope) || scope.startsWith(LINKED_SCOPE)))) return
      if (session.agentType === 'reviewer') throw new Error('Reviewers cannot use workspace grants.')
      const { named, job } = jobIn(scope)
      const granted = addon.workspaceId === null && !addons.workMarks(addon.id)?.forWork
      if (session.linkFrom?.projectSector && !carried) {
        if (!deps.registry.projectSites) throw new Error('Cannot verify this project with its home.')
        await deps.registry.projectSites.confirm(session)
      }
      // A started thread's job that lives elsewhere says, now, whether the repo is still linked to it (the mark outlives
      // an unlink), for the rows only that job gives it. The repo's own LifeOS row and a row marked for Work pass as before.
      if (granted && named?.job && job?.home && !(await deps.registry.confirmMarked?.(session, job))) throw new Error('This workspace cannot use that server.')
      const told = granted && job ? await servers.check(job, addon, tool) : undefined
      // A row marked for every job needs no grant, but he may have switched it off for this workspace at its home since
      // the thread started: a job that lives elsewhere is asked now (a silent home changes nothing: `refresh`).
      if (!granted && addon.workspaceId === null && job?.home) await servers.refresh(job)
      const current = addons.get(addon.id)
      const live = rowOf(deps.registry, sessionId)
      if (!scope || !current || !live || addonScopeOf(deps.registry, live) !== scope || !deps.addons ||
          specDigest(current.spec) !== specDigest(addon.spec) || !visibleAddons(deps.addons, scope).some(r => r.id === addon.id) ||
          (granted && !job))
        throw new Error('This workspace cannot use that server.')
      // A job's own row called across the link (a project thread, a code thread the job started) waits for his press
      // alone when held, as a granted global row does: no earned grant or automatic approval releases it there.
      const across = !!named && addon.workspaceId !== null && addons.workMarks(addon.id)?.role !== 'lifeos'
      return { work: true, workspaceGrant: granted || across, homeRule: told?.rule, homeUnset: told?.unset }
    }
    const door = deps.addonHost.setGate({ ...gate, async decide(call) {
      if (!call.sessionId) return gate.decide(call)
      const session = rowOf(deps.registry, call.sessionId)
      if (!session) throw new Error('Cannot verify this thread for an add-on call.')
      try {
        const under = jobFor(session, call.row, call.args)
        if (under) return await asJob([session.id, rootOf(session.id)], under, async () => gate.decide({ ...call, ...(await authorize(session.id, call.row, call.tool, call.work)) }))
        const scope = await authorize(call.sessionId, call.row, call.tool, call.work)
        // Held under the job that owns the add-on, where the thread's repo has several.
        const owner = call.row.workspaceId !== null && isWorkScope(call.row.workspaceId) ? call.row.workspaceId : null
        return await asJob([call.sessionId, rootOf(call.sessionId)], owner, () => gate.decide({ ...call, ...scope }))
      } catch (err) {
        return { run: false, result: errorResult(errorText(err)) }
      }
    }, async own(call) {
      const session = call.sessionId ? rowOf(deps.registry, call.sessionId) : null
      if (!session) throw new Error('Cannot verify this thread for an add-on call.')
      return gate.peek({ ...call, ...(await authorize(session.id, call.row, call.tool, call.work, true)), own: true })
    }, async reask(sessionId) {
      const session = rowOf(deps.registry, sessionId)
      const { job } = jobIn(session ? workspaceIdOf(deps.registry, session) : null)
      if (job?.home) await servers.refresh(job)
    } })
    farLifeos = (row, tool, args, origin, signal) => door.ungated(row.id, tool, stampOrigin(addons, { row, tool, args }, () => origin), { signal })
    deps.addonHost.observe((call, result) => {
      const { sessionId } = call
      if (!sessionId) return
      if (isLifeosRow(addons, call.row, mcpUrl())) {
        // What a Work subagent's LifeOS write made, read from LifeOS's own answer, kept by the subagent (work/working.ts).
        const report = call.work ? addonTouch(call.tool, result) : null
        if (report) ctx.working.touch(sessionId, report)
      } else if (!result.isError && (call.work || (call.row.workspaceId !== null && isWorkScope(call.row.workspaceId)) || plain(sessionId) === 'job')) {
        // The same call its thread left waiting has now run with no press (his rule or the default lets it): that item
        // is put away, never sent, and the thread hears it in one line.
        const args = canonical(call.args)
        const same = (p: AddonCallPayload): boolean => p.addonId === call.row.id && p.tool === call.tool && canonical(p.arguments) === args
        const away = requests.supersede(sessionId, 'addon.call', RAN_SINCE, (p) => same(p as AddonCallPayload))
        for (const row of away) deps.registry.whisper(row.sessionId!, ranSinceNote(row))
        if (away.length) requests.sweep()
      }
    })
    // Whether a call that waits would run if its thread made it again now: its card is not worth his press (requests.ts).
    runsNow = async (item) => {
      const p = item.payload as AddonCallPayload
      const row = addons.get(p.addonId)
      if (!row?.enabled || !item.sessionId || specDigest(row.spec) !== p.specDigest) return false
      const access = await asJob([item.sessionId, rootOf(item.sessionId)], item.workspaceId, () => authorize(item.sessionId!, row, p.tool, true)).catch(() => null)
      return !!access && gate.peek({ row, tool: p.tool, args: p.arguments, sessionId: item.sessionId, ...access }) === 'run'
    }
    kinds.register(addonCallKind({ addons, async check(row, tool, sessionId) {
      if (!sessionId) throw new ActStale('The thread is no longer available.')
      const access = await authorize(sessionId, row, tool, true).catch(() => {
        throw new ActStale('The thread no longer has access to this server.')
      })
      if (gate.peek({ row, tool, work: true, sessionId, ...access }) === 'refuse')
        throw new ActStale('This tool is now off.')
    }, ungated: (addonId, tool, args) => door.ungated(addonId, tool, args) }))
  }
  // The row that holds a LifeOS key keeps LifeOS's address, whoever writes it.
  configureLifeosRow((spec) => isLifeosSpec(spec, mcpUrl()))

  // ── the hold on a Work thread's computer acts ───────────────────────
  /** How to carry out each live act, by its row: the thread's own computer session, which a restart does not keep. */
  const carries = new Map<string, HeldComputerCall['carryOut']>()
  /** What each live act still needs open until its row ends (a page of the browser pane): told once. */
  const ended = new Map<string, () => void>()
  const letGo = (id: string): void => {
    carries.delete(id)
    const tell = ended.get(id)
    ended.delete(id)
    tell?.()
  }
  /** The thread is here and not archived (its undecorated row: a Work root's decoration reads the Outbox). */
  const alive = (sessionId: string): boolean => {
    const s = rowOf(deps.registry, sessionId)
    return !!s && !s.archived
  }
  const computerAct: ActKindDef<ComputerActPayload, ComputerActMatcher> = {
    kind: 'computer.act',
    store: 'host',
    payload: ComputerActPayloadSchema,
    matcher: ComputerActMatcherSchema,
    matches: computerGrantFits,
    words: (p) => ({ summary: p.title, verb: p.label }),
    async execute(p, act) {
      const id = act.item.ref.at === 'host' ? act.item.ref.id : ''
      // An archived thread's step is never carried out, kept in memory or not: his Ask again brings it back to look anew.
      if (act.item.sessionId && rowOf(deps.registry, act.item.sessionId)?.archived) throw new ActStale(THREAD_GONE, true)
      // A computer that cannot run now (the VM asleep, computer use off) sends nothing: a plain press tries again.
      const computer = heldComputer(p.via)
      const why = computer?.unavailable(p.mac) ?? null
      if (why) throw new ActNotSent(why)
      // Read with no word of what stood beside its button (before that was kept, or by an older Docket on that computer).
      const steps = p.tool === 'computer_apps' ? [] : ((p.args.actions ?? [p.args]) as ComputerAction[])
      if (lacksNear(p.label, p.targets) || lacksSelected(steps, p.targets, p.label, p.mark)) throw new ActStale(`${HELD_STALE}. Nothing was sent.`)
      let carry = carries.get(id)
      if (!carry) {
        // Nothing of the call is left in memory (a restart): it is made again from the row, through its thread's
        // computer queue, and reads the window first as every press does (run.ts `restage`).
        const sessionId = act.item.sessionId
        if (!sessionId || !alive(sessionId)) throw new ActStale(THREAD_GONE)
        if (!computer) throw new ActNotSent(NO_COMPUTER)
        // A step that says no window at all (an open of items into an app aside: it acts in none) cannot be placed.
        if (p.tool !== 'computer_apps' && !p.window) throw new ActStale(NO_WINDOW)
        // By the title the row kept from the window as it was read, whatever the call named it by (a `#id`, a part of
        // its title): the host then finds exactly one window that bears it, and acts in that one by its id (run.ts).
        const args = p.window ? { ...p.args, window: p.window } : p.args
        carry = () => computer.run(sessionId, p.tool, args, { mark: p.mark, targets: p.targets, rebuilt: true, ...(p.read ? { confirm: p.label } : {}) }, ...(p.mac ? [p.mac] : []))
      }
      const out = await carry()
      if (out.stale) throw new ActStale(`${HELD_STALE}. Nothing was sent.`)
      if (out.notSent) throw new ActNotSent(out.body ?? 'It was refused before anything ran.')
      if (out.isError) throw new Error(out.body ?? 'the computer call failed')
      return { summary: act.item.summary, ref: { text: outcomeText(out), ...(out.left ? { left: out.left } : {}) } }
    },
    wayBack: () => null
  }
  kinds.register(computerAct)
  kinds.register(mailSendKind)
  kinds.register(calendarOpKind)
  registerHeldKinds(deps.db, kinds)
  configureComputerHold({
    hold(call) {
      const payload: ComputerActPayload = {
        tool: call.tool,
        args: call.args,
        app: call.app,
        window: call.window,
        why: call.why,
        label: call.label,
        title: call.title,
        read: call.read,
        picture: call.picture,
        mark: call.mark,
        ...(rowsUnread(call.mark) ? { unread: ROWS_UNREAD } : {}),
        targets: call.targets,
        ...(call.via ? { via: call.via } : {}),
        ...(call.mac ? { mac: call.mac } : {}),
        thread: call.threadId
      }
      // Its way to run is kept before anything may run it: approved automatically, it goes as it is held.
      const { row } = outbox.hold({ kind: 'computer.act', sessionId: call.threadId, payload, why: call.why, origin: 'computer', state: 'live', onRow: (made) => {
        carries.set(made.id, call.carryOut)
        if (call.ended) ended.set(made.id, () => call.ended?.())
      } })
      return heldLine(row)
    },
    asked: (threadId) => ctx.threads.asked(threadId)
  })
  // A row that reached its end keeps no way to run again.
  store.onChange((row) => {
    if (row.state === 'sent' || row.state === 'discarded' || row.state === 'stale') letGo(row.id)
  })

  // ── LifeOS's own held items, while Work is on ───────────────────────
  const lifeos = new LifeosHeldItems({ ctx, outbox, session: (id) => rowOf(deps.registry, id) })
  // A cancel LifeOS still has to hear goes out with Work off too, and its drain runs from boot.
  outbox.cancelAnyway = (id) => lifeos.cancelMail(id)
  outbox.startDrain()
  deps.whileOn(() => {
    outbox.lifeos = lifeos
    const stop = lifeos.start()
    const stopSchedules = outbox.startSchedules()
    // Tasks a send owed while LifeOS was out of reach.
    void outbox.completeTasks()
    return () => {
      stop()
      stopSchedules()
      outbox.lifeos = null
    }
  })

  const requests = new OutboxRequests({
    ctx,
    outbox,
    store,
    rootOf,
    whisper: (sessionId, text) => deps.registry.whisper(sessionId, maskGuestAddresses(text)),
    zone: () => hisZone(ctx),
    atHome: async (sessionId, scope) => (await import('../lifeos/far')).waitingAtHome(ctx, deps.registry, sessionId, scope),
    // Its undecorated row (work/sessionRow.ts): `get` decorates a Work root, whose outcome reads the open requests, so a
    // request's placement read through it began the records' read again down to the stack's end (J82, 2026-12-03).
    alive,
    ...(runsNow ? { runsNow } : {})
  })
  // A request whose items were all decided elsewhere ends at once.
  outbox.onDecided(() => requests.sweep())
  // An upload held before uploads ran by themselves waits for nothing now: it is put away, never carried out from here,
  // and its thread hears it in one line. Its next try runs.
  try {
    const away = hadRows() ? store.closeLive('computer.act', UPLOAD_RUNS, (p) => waitsAsUpload(p as ComputerActPayload)) : []
    for (const row of away) if (row.sessionId) deps.registry.whisper(row.sessionId, uploadRunsNote(row))
    if (away.length) requests.sweep()
  } catch (err) {
    ctx.log(`outbox: the uploads that waited were not closed: ${errorText(err)}`)
  }
  hosts.set(ctx, {
    servers,
    requests,
    outbox,
    store,
    earned,
    addons,
    setForWork: (addonId, forWork) => deps.addons?.setWorkMarks(addonId, { forWork }) ?? false,
    mcpUrl,
    isWorkScope,
    linkedRepo: (id) => {
      const code = facts.workspaces().find((w) => w.id === id && workspaceKindOf(w) === 'code')
      return !!code && standingJobsOf(facts, code).size > 0
    },
    isLifeosRow: (row) => !!addons && isLifeosRow(addons, row, mcpUrl()),
    ...(farLifeos ? { farLifeos } : {}),
    forget(sessionIds) {
      for (const id of sessionIds) for (const row of store.liveOf(id)) letGo(row.id)
    }
  })

  /** The end of each act that went as it was held, while it runs, by its row. */
  const ends = new Map<string, Promise<HeldItem>>()
  return {
    held: {
      // Holds the act, or carries it out now when a standing grant of the owner's fits; the item says which by its state.
      create(act): HeldItem {
        const held = outbox.hold({ kind: act.kind, sessionId: act.sessionId, payload: act.payload, account: act.account ?? null, ...(act.inline ? { answers: true } : {}), ...(act.pressed ? { pressed: true } : {}), ...(act.waits ? { waits: true } : {}) })
        const item = outbox.wire(held.row)
        // An act that went as it was held: its end, for the caller that answers the thread itself.
        if (held.released) ends.set(item.ref.id, held.released.then((row) => outbox.wire(row)).finally(() => ends.delete(item.ref.id)))
        return item
      },
      ended: (id) => ends.get(id) ?? null,
      // By its id, or by the number its thread was told ("12", "#12").
      get: (id) => {
        const row = /^#?\d+$/.test(id) ? store.byNumber(Number(id.replace('#', ''))) : store.get(id)
        return row ? outbox.wire(row) : null
      },
      onDecided: (fn) => outbox.onDecided(fn),
      async withdraw(id, reason) {
        // One whose press failed still stands with its Try again.
        if (['held', 'failed'].includes(store.get(id)?.state ?? '')) await outbox.discard({ at: 'host', id }, 'host', { reason, quiet: () => true })
      }
    }
  }
}
