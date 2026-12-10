import { z } from 'zod'
import type { HostEntry, HostsAnswer } from './hostFacts'
import { inHisOrder } from './hostFacts'

/**
 * One status a sync kind (plan two, "One click sync, with options"; docs/agents/several-computers.md "What syncs
 * today"). Each leg fills a `SyncStatus` where it runs, from what it already keeps in a setting, and the records ride
 * the computer's host facts as the `sync` part. The box folds every computer's part into `sync.status`: one record a
 * computer and kind, the worst one winning, and a computer whose link is down reads offline. `sync.now` asks the
 * computers that keep the named records to run those legs.
 */

/** The kinds that keep a record. L1b adds the rest (rules, links, away, code-only updates, add-on rows); a reader
 *  keeps a kind it does not know and names it as it came. */
export const SYNC_KINDS = ['harness', 'memory', 'accounts', 'skills', 'projects'] as const
export type KnownSyncKind = (typeof SYNC_KINDS)[number]
export type SyncKind = KnownSyncKind | (string & {})

export const SYNC_STATES = ['in-step', 'behind', 'syncing', 'conflict', 'failed', 'off', 'offline', 'not-allowed'] as const
export type SyncState = (typeof SYNC_STATES)[number]

export const SyncStatusSchema = z.object({
  kind: z.string().min(1).max(40),
  /** The computer whose sync this is (environment id): the one that runs the leg, or for a given computer's accounts
   *  the computer that holds them. */
  host: z.string().min(1).max(64),
  state: z.enum(SYNC_STATES),
  /** The last round that went through, by the keeper's clock. */
  at: z.number().nullable(),
  /** The last round tried. */
  tried: z.number().nullable(),
  /** Items known to differ, where the leg can count them (notes in conflict, letters not applied, projects behind). */
  pending: z.number().int().nullable(),
  /** His words for what is wrong: the error, "Paused: its lease ran out". */
  detail: z.string().max(500).nullable()
})
export type SyncStatus = z.infer<typeof SyncStatusSchema>

/** The host-facts part: every record this computer keeps. A record that does not read (a later kind's new state) is
 *  dropped alone. */
export const SyncFactSchema = z.object({
  at: z.number(),
  records: z.array(z.unknown()).transform((items) =>
    items.flatMap((item) => {
      const read = SyncStatusSchema.safeParse(item)
      return read.success ? [read.data] : []
    })
  )
})
export type SyncFact = z.infer<typeof SyncFactSchema>

/** A refusal by the far side's capability check (capabilities.ts `capabilityRefusal`): the key may not do this. */
export const isNotAllowed = (error: string): boolean => /\bforbidden: \S+ (needs \w+|is not for a given computer|waits for Allow)/.test(error)

/** What a leg that dials a peer knows of one link, as harness and memory keep it. */
export interface LegRead {
  host: string
  kind: SyncKind
  /** The leg is on here. */
  on: boolean
  connected: boolean
  running: boolean
  at: number | null
  tried: number | null
  error: string | null
  conflicts?: number
  pending?: number | null
}

/**
 * A dialing leg's record: off, offline, syncing, refused, failed, in conflict, behind (never synced, or the last try
 * did not go through, or items still differ), else in step.
 */
export function legStatus(r: LegRead): SyncStatus {
  const base = { kind: r.kind, host: r.host, at: r.at, tried: r.tried, pending: r.pending ?? null, detail: null }
  if (!r.on) return { ...base, state: 'off' }
  if (!r.connected) return { ...base, state: 'offline' }
  if (r.running) return { ...base, state: 'syncing' }
  if (r.error) return { ...base, state: isNotAllowed(r.error) ? 'not-allowed' : 'failed', detail: r.error }
  if (r.conflicts) return { ...base, state: 'conflict', pending: r.conflicts }
  if (r.at === null || (r.tried !== null && r.tried > r.at) || (r.pending ?? 0) > 0) return { ...base, state: 'behind' }
  return { ...base, state: 'in-step' }
}

/** A given computer's accounts as the giver or the box knows them (devices/giverDevices.ts, devices/mailbox.ts). */
export interface GivenAccountsRead {
  host: string
  /** Stopped by him on the giver, or its binding stopped. */
  stopped: boolean
  /** The newest letter's seq. */
  seq: number | null
  /** The seq its newest signed ack applied; undefined where it is not known (the giver's own record). */
  ackSeq?: number | null
  /** When its newest ack was made. */
  ackAt?: number | null
  /** Its lease ran out and the accounts there are paused. */
  paused?: boolean
  /** The giver's last post failed. */
  error?: string | null
  /** A letter the giver holds that the box has not taken. */
  unsent?: boolean
  /** The giver's last post. */
  tried?: number | null
}

export function givenAccountsStatus(r: GivenAccountsRead): SyncStatus {
  const at = r.ackAt ?? null
  const base = { kind: 'accounts', host: r.host, at, tried: r.tried ?? null, pending: null, detail: null }
  if (r.stopped) return { ...base, state: 'off' }
  if (r.error) return { ...base, state: isNotAllowed(r.error) ? 'not-allowed' : 'failed', detail: r.error }
  if (r.unsent) return { ...base, state: 'behind', detail: 'A letter waits to be sent' }
  if (r.paused) return { ...base, state: 'behind', detail: 'Paused: its lease ran out' }
  if (r.ackSeq !== undefined && r.seq !== null && (r.ackSeq ?? -1) < r.seq) {
    return { ...base, state: 'behind', pending: r.ackSeq === null ? null : r.seq - r.ackSeq }
  }
  return { ...base, state: 'in-step' }
}

/** The box's record of each given computer's accounts, from its bindings: the newest verified letter against the
 *  newest signed ack. A pending, removing or retired binding keeps none. */
export function bindingsStatus(
  bindings: readonly { envId: string; state: string; seq: number | null; ack: { seq: number; at: number; paused?: boolean } | null }[]
): SyncStatus[] {
  return bindings
    .filter((b) => b.state === 'active' || b.state === 'stopped')
    .map((b) =>
      givenAccountsStatus({ host: b.envId, stopped: b.state === 'stopped', seq: b.seq, ackSeq: b.ack?.seq ?? null, ackAt: b.ack?.at ?? null, paused: !!b.ack?.paused })
    )
}

/** Which of two records of one computer and kind says more: off, then a refusal or a failure, down to in step. */
const WORST_FIRST: readonly SyncState[] = ['off', 'not-allowed', 'failed', 'conflict', 'offline', 'behind', 'syncing', 'in-step']
const rank = (s: SyncState): number => WORST_FIRST.indexOf(s)

/** One record a computer and kind: the worst of those kept for it (a computer with two links, the giver's view and the
 *  box's of a given computer's accounts). */
export function foldRecords(records: readonly SyncStatus[]): SyncStatus[] {
  const out = new Map<string, SyncStatus>()
  for (const r of records) {
    const key = `${r.host}\0${r.kind}`
    const had = out.get(key)
    if (!had || rank(r.state) < rank(had.state)) out.set(key, r)
  }
  return [...out.values()]
}

/** A computer in `sync.status`: its presence, and its records in `SYNC_KINDS` order, later kinds after. */
export interface SyncComputer {
  environmentId: string
  name: string
  link: HostEntry['link']
  own?: true
  records: SyncStatus[]
}
/** `sync.status`: every computer the box knows, in his order. */
export interface SyncAnswer {
  computers: SyncComputer[]
}

const kindOrder = (k: string): number => {
  const i = (SYNC_KINDS as readonly string[]).indexOf(k)
  return i < 0 ? SYNC_KINDS.length : i
}

/** The records each computer's facts carry, as `sync.status` answers them on the box. */
export function recordsOf(entry: Pick<HostEntry, 'facts'>): SyncStatus[] {
  const read = SyncFactSchema.safeParse(entry.facts.sync)
  return read.success ? read.data.records : []
}

/**
 * The box's answer from its hosts table: every computer's records gathered from whoever keeps them, one a kind, and
 * offline where the keeper's link or the computer's own is down (an off leg stays off).
 */
export function syncAnswer(hosts: HostsAnswer): SyncAnswer {
  const up = new Map(hosts.hosts.map((h) => [h.environmentId, h.link === 'up']))
  const all: SyncStatus[] = []
  for (const keeper of hosts.hosts) {
    for (const r of recordsOf(keeper)) {
      const down = !up.get(keeper.environmentId) || up.get(r.host) === false
      all.push(down && r.state !== 'off' ? { ...r, state: 'offline' } : r)
    }
  }
  const folded = foldRecords(all)
  const ordered = inHisOrder(hosts.hosts, (h) => h.environmentId, hosts.order)
  return {
    computers: ordered.map((h) => ({
      environmentId: h.environmentId,
      name: h.name,
      link: h.link,
      ...(h.own ? { own: true as const } : {}),
      records: folded.filter((r) => r.host === h.environmentId).sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind))
    }))
  }
}

/** The computers `sync.now {host?, kind?}` asks: each keeper of a matching record, once. */
export function keepersFor(hosts: readonly Pick<HostEntry, 'environmentId' | 'facts'>[], ask: { host?: string; kind?: string }): string[] {
  return hosts.filter((h) => recordsOf(h).some((r) => matches(r, ask))).map((h) => h.environmentId)
}

export const matches = (r: Pick<SyncStatus, 'host' | 'kind'>, ask: { host?: string; kind?: string }): boolean =>
  (ask.host === undefined || r.host === ask.host) && (ask.kind === undefined || r.kind === ask.kind)

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

const SyncAskSchema = z.object({ host: z.string().min(1).max(64).optional(), kind: z.string().min(1).max(40).optional() })

export const SyncRequestSchemas = [
  /** → SyncAnswer: the box's, through this computer's link to it when it has one. */
  request('sync.status', z.object({}).optional()),
  /** → SyncAnswer once this computer's own legs ran; the others are asked and report through their facts. */
  request('sync.now', SyncAskSchema.optional())
] as const

/** The box's ask down a computer's link: run the legs that keep these records. */
export interface SyncNowPush {
  push: 'sync.now'
  host?: string
  kind?: string
}

/** The kinds in his words. */
export function syncKindWords(kind: SyncKind): string {
  switch (kind) {
    case 'harness':
      return 'Agent settings'
    case 'memory':
      return "Agents' memory"
    case 'accounts':
      return 'Accounts'
    case 'skills':
      return 'Skills'
    case 'projects':
      return 'Project settings'
    default:
      return kind.charAt(0).toUpperCase() + kind.slice(1)
  }
}

/** A state in one or two words. */
export function syncStateWords(state: SyncState): string {
  switch (state) {
    case 'in-step':
      return 'In step'
    case 'behind':
      return 'Behind'
    case 'syncing':
      return 'Syncing…'
    case 'conflict':
      return 'Conflict copies'
    case 'failed':
      return 'Failed'
    case 'off':
      return 'Off'
    case 'offline':
      return 'Offline'
    case 'not-allowed':
      return 'Not allowed'
  }
}
