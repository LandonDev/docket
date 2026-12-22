import { actingKind, mayAct, type Caller, type HostKind, type Target } from '@shared/computerKind'
import {
  CROSS_HOST_OWNER_PROTOCOL,
  FLEET_LIST_MAX,
  FleetReaderSchema,
  type CrossHostCaller,
  type FleetAnswer,
  type LinkCatalog,
  type FleetArgs,
  type FleetReadArgs,
  type FleetHit,
  type FleetMissed,
  type FleetReader,
  type FleetThreadRow
} from '@shared/contract-crosshost'
import type { SessionMeta } from '@shared/events'
import { materialLineOf } from '@shared/forward'
import { fencedSession, sessionScopeOf } from '@shared/work/ids'
import { oncePass, pullOnce, readAnswer, readerJob, readRefusal, routineMayRun, workHomeOfSession, type ReadAnswer, type Reach, type ScopeFacts } from '../work/scope'
import { canPropose, linkRows, refusesProposal } from '../linkProposal'
import { cappedHits, hitsOf, liveFirst } from './find'
import { readGate, type KeptJob } from './keptJobs'

/**
 * Threads see the fleet (lane N2, docs/agents/several-computers.md "Threads see the fleet"): a thread lists, searches
 * and reads the threads of his other computers through the box. The box answers its own and asks each other computer
 * the reader may read (`mayAct`'s threads row: never a given or managed one); each thread's own host judges what
 * the reader sees by `fleetSees`.
 */

/** A far ask may take this long; a computer that has not answered by then is named as missed. */
export const FLEET_CALL_MS = 20_000

/**
 * What a reader on another computer sees of a thread here, by the one read rule (work/scope.ts `readAnswer`) asked on
 * this host: this host's rows say what the thread is, whose job it carries and whether that job keeps its threads. Of
 * the reader it takes its computer (the box named it by its link) and what that computer stamped of it: its fence, the
 * job it carries, its workspace, and whether a routine may run above it. An older computer that leaves one out is given
 * the less.
 */
export async function fleetSees(
  facts: ScopeFacts,
  reader: FleetReader,
  thread: SessionMeta,
  pull: ((host: string) => Promise<readonly { host: string }[] | null>) | null
): Promise<ReadAnswer> {
  if (reader.fenced && reader.scope === 'work' && sessionScopeOf(thread) === 'work' && reader.workspace?.linkId) {
    // One Work workspace linked across computers is one job, with a sector or without.
    const home = workHomeOfSession(facts, thread)
    if (typeof home !== 'string' && home.linkId === reader.workspace.linkId) return { reach: 'words' }
  }
  const job = reader.job ?? (reader.scope === 'work' && reader.sector ? { host: reader.host, workspaceId: null, sector: reader.sector } : null)
  return readAnswer(facts, { host: reader.host, fenced: reader.fenced, job, ...(reader.workspace ? { workspace: reader.workspace } : {}), ...(reader.routine !== undefined ? { routine: reader.routine } : {}) }, thread, pull)
}

/** What a list or a search leaves out, a line a job and never a thread: the job and why its threads are not there (work/scope.ts `readRefusal`). A reader whose own job has its own rules (Purdue) is left most of the list: one line says so, and names no job. */
export function keptLines(answers: readonly ReadAnswer[]): string[] {
  const jobs = new Map<string, { n: number; line: string }>()
  const own = answers.filter((a) => a.reach === 'state' && a.why === 'own-rules').length
  if (own) jobs.set('', { n: own, line: readRefusal({ why: 'own-rules' }) })
  for (const a of answers) {
    if (a.reach !== 'state' || (a.why !== 'kept' && a.why !== 'unasked')) continue
    const had = jobs.get(a.job)
    if (had) had.n++
    else jobs.set(a.job, { n: 1, line: readRefusal(a) })
  }
  return [...jobs.values()].map(({ n, line }) => `${n === 1 ? '1 thread' : `${n} threads`} left out: each ${line}.`)
}

/** The column a reader reads in: a box thread is his, as the giver's window is. */
const columnCaller = (kind: FleetReader['kind']): Caller => (kind === 'box' ? 'giver' : kind)

/** Whether `reader` may read the threads of a computer of kind `target`. */
export function mayRead(reader: Pick<FleetReader, 'kind'>, target: Target): boolean {
  return mayAct(columnCaller(reader.kind), target, 'threads')
}

/** A link as `boundBoxOf` reads it. */
export interface BoxCandidate {
  id: string
  connected: boolean
  headless: boolean
}

/**
 * The box by its binding (index.ts `boundBox`): on a given or own computer the box it was set up with; on the giver its
 * full key to a headless host. Never just a Linux or admin link, and two that both qualify are none. The box has none.
 */
export function boundBoxOf(links: readonly BoxCandidate[], here: { isBox: boolean; given: boolean; setUpWith(id: string): boolean; givesOn(id: string): boolean }): string | null {
  if (here.isBox) return null
  const bound = links.filter((l) => l.connected && (here.given ? here.setUpWith(l.id) : here.givesOn(l.id) && l.headless))
  return bound.length === 1 ? bound[0].id : null
}

/** A peer as the box knows it: its kind on the bindings and whether its link is up. */
export interface FleetPeer {
  id: string
  name: string
  kind: HostKind | null
  online: boolean
}

export interface FleetDeps {
  environmentId: string
  hostName(envId: string): string
  /** This host's threads, every one. */
  sessions(): SessionMeta[]
  session(id: string): SessionMeta | null
  facts(): ScopeFacts
  /** The job's own host, asked whether a link still stands (`reachConfirmed`); null: not asked, so not granted. */
  pull(): ((host: string) => Promise<readonly { host: string }[] | null>) | null
  /** A project's link id across hosts; null when it has none. */
  projectLinkId(projectId: string | null | undefined): string | null
  /** Best row a thread, only these threads. */
  search(query: string, sessionIds: readonly string[]): Promise<{ sessionId: string; snippet: string; ts: number }[]>
  digest(meta: SessionMeta, seq?: number): { digest: string }
  /** Another computer's ask whether a job keeps its threads to itself (keptJobs.ts `answer`). */
  keptJob?(from: string, job: KeptJob): Promise<boolean>
  /** What this host is to a reader: the box, the giver, or one set up from the giver (own, or given and managed). */
  selfTarget(): Target
  /** The box only: each registered computer and the kind its binding says. */
  peers?(): FleetPeer[]
  /** A thread.fleet call to another host: down a registered computer's link, or up this host's link to the box. */
  call<T>(envId: string, caller: CrossHostCaller, args: FleetArgs, deadlineMs: number): Promise<T>
  /** This host's link to the box, by its binding, when it has one. */
  box?(): string | null
  /** The asking thread's workspace and job, as this host stamps them. */
  workspaceOf?(session: SessionMeta): { id: string; linkId: string | null } | null
  sectorOf?(session: SessionMeta): string | null
}

export class FleetThreads {
  constructor(private readonly deps: FleetDeps) {}

  // ── the asking side: a thread's tool ─────────────────────────────────

  /** The reader's own fence and job, as its host says them. */
  private self(session: SessionMeta): Pick<FleetReader, 'scope' | 'fenced' | 'sector' | 'job' | 'workspace' | 'routine'> {
    const workspace = this.deps.workspaceOf?.(session) ?? null
    return {
      scope: sessionScopeOf(session),
      fenced: fencedSession(session),
      sector: this.deps.sectorOf?.(session) ?? null,
      ...(fencedSession(session) ? { job: readerJob(this.deps.facts(), session) } : {}),
      ...(workspace ? { workspace } : {}),
      routine: routineMayRun({ session: (id) => this.deps.session(id) }, session.id)
    }
  }

  private callerOf(session: SessionMeta): CrossHostCaller {
    const s = this.self(session)
    return { environmentId: this.deps.environmentId, sessionId: session.id, title: session.title, permission: session.permission, protocol: CROSS_HOST_OWNER_PROTOCOL, fenced: s.fenced, ...(s.workspace ? { workspace: s.workspace } : {}), routine: s.routine }
  }

  /**
   * A thread's ask of the fleet, this host's own threads left out (its tool lists those): from a computer, through
   * its link to the box; on the box, the box's fan-out to the others.
   */
  async ask(session: SessionMeta, args: FleetReadArgs): Promise<FleetAnswer> {
    // Said here, where its mark is kept: no other computer can know a reader is a mail chat.
    if (readGate()?.mailChat(session.id)) throw new Error('refused: a mail chat reads no other thread')
    const box = this.deps.box?.() ?? null
    const self = this.self(session)
    if (box) return this.deps.call<FleetAnswer>(box, this.callerOf(session), { ...args, reader: { scope: self.scope, sector: self.sector ?? null, ...(self.job !== undefined ? { job: self.job } : {}) } }, FLEET_CALL_MS * 2)
    if (!this.deps.peers) throw new Error('this computer is linked to no box, so it reaches no other computer')
    const reader: FleetReader = { host: this.deps.environmentId, kind: 'box', ...self }
    return this.fan(reader, args, this.deps.environmentId, this.callerOf(session), false)
  }

  ownsComputer(): boolean {
    return ['box', 'giver', 'own'].includes(this.deps.selfTarget())
  }

  async proposalRows(session: SessionMeta): Promise<LinkCatalog> {
    if (!this.ownsComputer() || !canPropose(session)) throw new Error(refusesProposal)
    const caller = this.callerOf(session)
    if (this.deps.peers) return this.collectRows(caller)
    const box = this.deps.box?.()
    const here = linkRows(this.deps.environmentId, this.deps.facts())
    if (!box) return { op: 'linkRows', hosts: [here], missed: ['other computers'] }
    const result = await this.deps.call<LinkCatalog>(box, caller, { op: 'linkRows' }, FLEET_CALL_MS)
    if (result.op !== 'linkRows') throw new Error('Update the box to propose links.')
    return { ...result, hosts: [...result.hosts, here] }
  }

  private async collectRows(caller: CrossHostCaller): Promise<LinkCatalog> {
    const here = this.deps.environmentId
    const peers = this.deps.peers!().filter(p => p.id !== caller.environmentId && (p.kind === 'own' || p.kind === 'giver'))
    const missed: string[] = []
    const rows = await Promise.all(peers.map(async peer => {
      try {
        if (peer.online) {
          const result = await this.deps.call<LinkCatalog>(peer.id, { ...caller, environmentId: here }, { op: 'linkRows' }, 5000)
          if (result.op === 'linkRows' && result.hosts.length === 1 && result.hosts[0].host === peer.id)
            return result.hosts
        }
      } catch { /* report missing rows without a peer's error text */ }
      missed.push(peer.name)
      return []
    }))
    return { op: 'linkRows', hosts: [linkRows(here, this.deps.facts()), ...rows.flat()], missed }
  }

  /** A search of this host's own threads, held to `sessionIds` (the caller's fence here). */
  searchHere(query: string, sessionIds: readonly string[]): Promise<{ sessionId: string; snippet: string; ts: number }[]> {
    return sessionIds.length ? this.deps.search(query, sessionIds) : Promise.resolve([])
  }

  // ── the answering side: thread.fleet on this host ───────────────────

  /**
   * thread.fleet from `from`. On the box, the reader is the computer behind the socket, its kind from the bindings,
   * its fence from the call; the box answers its own threads and asks the others. On a computer, the call comes from
   * the box, which names the reader, and from its own box alone (`box`, by its binding): another computer's link that
   * named a reader would choose its own fence. The computer judges its own threads alone.
   */
  async serve(caller: CrossHostCaller, args: FleetArgs, from: string): Promise<FleetAnswer> {
    if (args.op === 'linkRows') {
      if (caller.environmentId !== from || caller.fenced !== false || !this.ownsComputer()) throw new Error(refusesProposal)
      if (this.deps.peers) {
        const kind = this.deps.peers().find(p => p.id === from)?.kind
        if (kind !== 'own' && kind !== 'giver') throw new Error(refusesProposal)
        return this.collectRows(caller)
      }
      if (from !== this.deps.box?.()) throw new Error(refusesProposal)
      return { op: 'linkRows', hosts: [linkRows(this.deps.environmentId, this.deps.facts())], missed: [] }
    }
    if (args.op === 'keptJob') {
      if (!this.deps.keptJob) throw new Error('refused: this computer keeps no job')
      if (caller.environmentId !== from) throw new Error('refused: the ask names another computer as its caller')
      return { op: 'keptJob', kept: await this.deps.keptJob(from, args.job) }
    }
    if (this.deps.peers) {
      const peer = this.deps.peers().find((p) => p.id === from)
      const said = args.reader ?? {}
      const scope = said.scope === 'work' ? 'work' : 'code'
      const reader: FleetReader = {
        host: from,
        kind: peer?.kind ?? 'admin',
        scope,
        // Fenced by its host's stamp, or by being Work by its own word: either one fences it.
        fenced: caller.fenced === true || scope === 'work',
        sector: said.sector ?? null,
        ...(said.job !== undefined ? { job: said.job } : {}),
        // A workspace and a clean line count only beside a fence stamp: a reader whose fence its host left unsaid is given the least.
        ...(caller.workspace && caller.fenced !== undefined ? { workspace: caller.workspace } : {}),
        ...(caller.routine !== undefined && caller.fenced !== undefined ? { routine: caller.routine } : {})
      }
      if (!mayRead(reader, 'box')) throw new Error(`refused: ${this.deps.hostName(from)} does not read the threads of his other computers`)
      return this.fan(reader, args, from, caller, true)
    }
    if (from !== this.deps.box?.()) throw new Error('refused: this computer answers the fleet only for its own box')
    const reader = FleetReaderSchema.parse(args.reader)
    if (!mayRead(reader, this.deps.selfTarget())) throw new Error('refused: this computer keeps its threads to itself')
    return this.own(reader, args)
  }

  /** This host's own answer for `reader`. */
  async own(reader: FleetReader, args: FleetReadArgs): Promise<FleetAnswer> {
    if (args.op === 'read') {
      const meta = this.deps.session(args.sessionId)
      if (!meta) throw new Error(`refused: no thread "${args.sessionId}" on ${this.deps.hostName(this.deps.environmentId)}`)
      const sees = await fleetSees(this.deps.facts(), reader, meta, this.deps.pull())
      if (sees.reach === 'state') throw new Error(`refused: thread "${args.sessionId}" ${readRefusal(sees)}.`)
      return { op: 'read', title: meta.title, digest: this.deps.digest(meta, args.seq).digest, ...(typeof sees.reach === 'object' ? { material: materialLineOf(sees.reach.job) } : {}) }
    }
    if (args.op === 'list') {
      const { seen, kept } = await this.seen(reader, args.linkId, FLEET_LIST_MAX)
      return { op: 'list', rows: seen.map(([s, r]) => this.row(s, r)), missed: [], ...(kept.length ? { kept } : {}) }
    }
    const { seen, kept } = await this.seen(reader, null)
    const reach = new Map(seen.map(([s, r]) => [s.id, r]))
    const found = reach.size ? await this.deps.search(args.query, [...reach.keys()]) : []
    const hits = hitsOf(args.query, seen.map(([s]) => s), found).map(({ thread: s, snippet, ts }): FleetHit => {
      const r = reach.get(s.id)
      return { threadId: this.id(s), host: this.deps.environmentId, hostName: this.deps.hostName(this.deps.environmentId), title: s.title, snippet, at: new Date(ts).toISOString(), ...(typeof r === 'object' ? { job: materialLineOf(r.job) } : {}) }
    })
    return { op: 'search', hits, missed: [], ...(kept.length ? { kept } : {}) }
  }

  /**
   * The threads `reader` sees here, live ones and then the newest first: top-level and not archived, of one linked project or every one, the
   * first `limit` alone, and a line for each job whose limit left some out. A job's host is asked once whether its links
   * stand, however many of its threads are judged.
   */
  private async seen(reader: FleetReader, linkId: string | null, limit = Infinity): Promise<{ seen: (readonly [SessionMeta, Reach])[]; kept: string[] }> {
    const facts = oncePass(this.deps.facts())
    const pull = pullOnce(this.deps.pull())
    const seen: (readonly [SessionMeta, Reach])[] = []
    const out: ReadAnswer[] = []
    const candidates = this.deps
      .sessions()
      .filter((s) => !s.parentId && !s.archived && (linkId === null || this.deps.projectLinkId(s.projectId) === linkId))
      .sort(liveFirst)
    // A page at a time, judged together: a home that does not answer holds a page once, not each of its threads.
    const page = Math.min(limit, candidates.length)
    for (let at = 0; at < candidates.length && seen.length < limit; at += page) {
      const some = candidates.slice(at, at + page)
      const answers = await Promise.all(some.map((s) => fleetSees(facts, reader, s, pull)))
      answers.forEach((r, i) => (r.reach === 'state' ? out.push(r) : seen.length < limit && seen.push([some[i]!, r.reach])))
    }
    return { seen, kept: keptLines(out) }
  }

  private id(s: SessionMeta): string {
    return `${this.deps.environmentId}:${s.id}`
  }

  private row(s: SessionMeta, r: Reach): FleetThreadRow {
    return {
      threadId: this.id(s),
      host: this.deps.environmentId,
      hostName: this.deps.hostName(this.deps.environmentId),
      title: s.title,
      threadType: s.threadType,
      status: s.status,
      model: `${s.provider} · ${s.model}`,
      updated: new Date(s.updatedAt).toISOString(),
      ...(typeof r === 'object' ? { job: materialLineOf(r.job) } : {})
    }
  }

  /**
   * The box: its own answer (when the reader is on another computer) and each other computer's that the reader may
   * read, the asker's own left out. A given or managed computer is not asked, nor named: the reader sees none of it.
   */
  private async fan(reader: FleetReader, args: FleetReadArgs, except: string, caller: CrossHostCaller, withOwn: boolean): Promise<FleetAnswer> {
    const peers = (this.deps.peers?.() ?? []).filter((p) => p.id !== except && p.kind && mayRead(reader, actingKind(p.kind)))
    const relayed: CrossHostCaller = { ...caller, environmentId: this.deps.environmentId }
    if (args.op === 'read') {
      if (args.host === this.deps.environmentId) return this.own(reader, args)
      const peer = peers.find((p) => p.id === args.host)
      if (!peer) throw new Error(`refused: no computer "${args.host}" whose threads this thread may read`)
      if (!peer.online) throw new Error(`failed: ${peer.name} is offline`)
      return this.deps.call<FleetAnswer>(peer.id, relayed, { ...args, reader }, FLEET_CALL_MS)
    }
    const missed: FleetMissed[] = []
    const answers = await Promise.all([
      withOwn ? this.own(reader, args) : null,
      ...peers.map(async (p) => {
        if (!p.online) {
          missed.push({ host: p.id, hostName: p.name, why: 'offline' })
          return null
        }
        try {
          return await this.deps.call<FleetAnswer>(p.id, relayed, { ...args, reader }, FLEET_CALL_MS)
        } catch (err) {
          missed.push({ host: p.id, hostName: p.name, why: err instanceof Error ? err.message : String(err) })
          return null
        }
      })
    ])
    const kept = [...new Set(answers.flatMap((a) => (a?.op === 'list' || a?.op === 'search' ? (a.kept ?? []) : [])))]
    if (args.op === 'list') {
      const rows = answers.flatMap((a) => (a?.op === 'list' ? a.rows : []))
      return { op: 'list', rows: rows.sort((a, b) => b.updated.localeCompare(a.updated)), missed, ...(kept.length ? { kept } : {}) }
    }
    const hits = answers.flatMap((a) => (a?.op === 'search' ? a.hits : []))
    return { op: 'search', hits: cappedHits(args.query, hits.sort((a, b) => b.at.localeCompare(a.at))), missed, ...(kept.length ? { kept } : {}) }
  }
}
