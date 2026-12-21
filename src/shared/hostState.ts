import type { HostPresence } from './contract-relay'
import type { HostKind } from './computerKind'
import type { DocketFact, HostFacts, LoadFact, ThreadsFact } from './hostFacts'
import { ownSyncState, type SyncState } from './syncState'

// A computer's one state (plan-CX-KHTVYn5-u "Status: one state, every surface"; docs/DESIGN.md "A computer's state"):
// the box's presence of it joined with its facts and this window's own link, folded by `hostState`, said by
// `hostWords`. Every surface that names a computer's state reads these two and nothing else. Every part is optional:
// a part no lane has built yet, or an older Docket does not send, is absent and draws nothing.

/** This window's own link to the computer, as its registry says it, the degraded grace already applied (a drop inside it
 *  reads `open`). */
export type OwnLink = {
  transport: 'connecting' | 'open' | 'reconnecting' | 'offline' | 'unauthorized'
  /** When the next try is, while reconnecting. */
  retryAt?: number | null
  /** When the link left open. */
  downSince?: number | null
  /** The host answered as another machine than the one this computer paired with. */
  wrongHost?: boolean
}

export type HostLink =
  | { is: 'online' }
  /** `first`: no link has opened yet (connecting), else it dropped and is tried again. */
  | { is: 'trying'; first: boolean; retryAt: number | null }
  /** `why`: this computer has no network, or the host is not the one paired. */
  | { is: 'offline'; since: number | null; why?: 'no-network' | 'wrong-host' }
  | { is: 'asleep' }
  | { is: 'locked' }
  /** It no longer lets this computer in (its key was refused). */
  | { is: 'refused' }

export type HostState = {
  id: string
  name: string
  /** This window's own computer. */
  own: boolean
  platform?: string
  kind?: HostKind
  link: HostLink
  /** He is at it: awake, unlocked, touched in the last two minutes. Only while it is online. */
  at?: boolean
  docket?: DocketFact
  load?: LoadFact
  threads?: ThreadsFact
  /** Its sync with the box, the worst state of its own records (syncState.ts `ownSyncState`). */
  sync?: SyncState
}

export type HostStateInput = {
  id: string
  name: string
  own?: boolean
  platform?: string
  /** This window's own link (for this computer itself, its link to its own server). */
  link?: OwnLink
  /** The box's presence of the computer, while the link that told it is open; absent for the box itself. */
  presence?: Pick<HostPresence, 'link' | 'since' | 'screen' | 'power' | 'platform' | 'kind'>
  facts?: HostFacts
  /** This computer has a network (navigator.onLine). */
  online?: boolean
}

function linkOf(input: HostStateInput): HostLink {
  const { link } = input
  // This window's own computer: no box speaks for it and no network stands between, only its own server's link.
  const presence = input.own ? undefined : input.presence
  if (link?.transport === 'unauthorized') return { is: 'refused' }
  if (!input.own && input.online === false) return { is: 'offline', since: link?.downSince ?? null, why: 'no-network' }
  if (link?.transport === 'offline' && link.wrongHost) return { is: 'offline', since: link.downSince ?? null, why: 'wrong-host' }
  // The box sees the machine itself: gone or asleep there is so whatever this window's link says.
  if (presence?.link === 'down') return { is: 'offline', since: presence.since }
  if (presence?.power === 'asleep') return { is: 'asleep' }
  if (link?.transport === 'connecting' || link?.transport === 'reconnecting')
    return { is: 'trying', first: link.transport === 'connecting', retryAt: link.retryAt ?? null }
  if (link?.transport === 'offline') return { is: 'offline', since: link.downSince ?? null }
  if (presence?.screen === 'locked') return { is: 'locked' }
  return { is: 'online' }
}

const syncOf = (id: string, facts: HostFacts): SyncState | undefined => ownSyncState(id, facts.sync)

/** The fold: one computer's state from what this window knows of it. */
export function hostState(input: HostStateInput): HostState {
  const link = linkOf(input)
  const { facts = {} } = input
  const platform = input.platform ?? (input.presence?.platform && input.presence.platform !== 'unknown' ? input.presence.platform : undefined)
  const live = link.is === 'online' || link.is === 'locked'
  const sync = syncOf(input.id, facts)
  return {
    id: input.id,
    name: input.name,
    own: !!input.own,
    ...(platform ? { platform } : {}),
    ...(input.presence?.kind ? { kind: input.presence.kind } : {}),
    link,
    ...(live && facts.here ? { at: facts.here.here } : {}),
    ...(facts.docket ? { docket: facts.docket } : {}),
    ...(facts.load ? { load: facts.load } : {}),
    ...(live && facts.threads ? { threads: facts.threads } : {}),
    ...(sync ? { sync } : {})
  }
}

/** One dot rule everywhere: quiet grey online, faint offline or asleep, amber while trying, red refused. */
export type HostTone = 'quiet' | 'faint' | 'amber' | 'red'

export type HostWords = {
  /** The one word beside a name ("Offline", "Reconnecting…"); null where a quiet dot says it (online). */
  word: string | null
  /** The state as a sentence that names the computer: a tooltip, a held control's reason, the line over the composer. */
  sentence: string
  /** "Offline since 9:14 AM", where the time is known; else the word. */
  detail: string | null
  tone: HostTone
}

/** The headless host's display name, independent of its network hostname. */
export const BOX_NAME = 'The box'

/** A computer's name as it reads mid-line (docs/DESIGN.md, one name a thing): "The box" is "the box" and "This Mac"
 *  is "this Mac", a host's name and not a proper noun; "MacBook" and "The Purdue Office" stay. */
export const nameInLine = (name: string): string => (/^(The [a-z]|This )/.test(name) ? `t${name.slice(1)}` : name)
const atStart = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1)}`

/** What this window's own computer is called where a word stands for it. */
export const ownWord = (platform?: string): string => (platform === 'win32' ? 'This PC' : platform === 'darwin' || !platform ? 'This Mac' : 'This computer')

/**
 * The one set of words for a computer's state. `now` adds the retry countdown to a trying sentence; without it the
 * words hold still (a tooltip, a held control). `time` says an instant ("9:14 AM": the renderer's `clockTime`, or
 * etaWords.ts `clockWords` with its day) and lets a detail say since when; without it there is none. It is passed in
 * so this file, which the window's first paint reads, holds no clock of its own.
 */
export function hostWords(state: Pick<HostState, 'name' | 'own' | 'platform' | 'link' | 'at'>, now?: number, time?: (at: number) => string): HostWords {
  const name = state.name
  const { link } = state
  const since = (word: string, at: number | null): string | null => (at !== null && time ? `${word} since ${time(at)}` : null)
  switch (link.is) {
    case 'online': {
      const word = state.own ? ownWord(state.platform) : state.at ? 'In use' : null
      return { word, sentence: state.at && !state.own ? `${atStart(name)} is in use` : 'Online', detail: word, tone: 'quiet' }
    }
    case 'trying': {
      if (link.first) return { word: 'Connecting…', sentence: `Connecting to ${nameInLine(name)}…`, detail: null, tone: 'amber' }
      const wait = now !== undefined && link.retryAt ? Math.max(0, Math.ceil((link.retryAt - now) / 1000)) : 0
      const sentence = wait > 0 ? `Reconnecting to ${nameInLine(name)} in ${wait} s` : `Reconnecting to ${nameInLine(name)}…`
      return { word: 'Reconnecting…', sentence, detail: null, tone: 'amber' }
    }
    case 'offline': {
      const sentence =
        link.why === 'no-network'
          ? 'This computer is offline'
          : link.why === 'wrong-host'
            ? `${atStart(name)} is not the host this computer paired with`
            : `${atStart(name)} is offline`
      return { word: 'Offline', sentence, detail: link.why ? null : since('Offline', link.since), tone: 'faint' }
    }
    case 'asleep':
      return { word: 'Asleep', sentence: `${atStart(name)} is asleep`, detail: null, tone: 'faint' }
    case 'locked':
      return { word: 'Locked', sentence: `${atStart(name)} is locked`, detail: null, tone: 'quiet' }
    case 'refused':
      return { word: 'Signed out', sentence: `${atStart(name)} no longer lets this computer in`, detail: null, tone: 'red' }
  }
}

/** A computer that cannot take work, as a list of them says it: its name, and its one state's word and sentence
 *  (`hostWords`); with no words, or the word "Offline", it is plain offline. */
export type AwayHost = { name: string; word?: string | null; sentence?: string }

/**
 * Several computers that cannot take work, said as one sentence: the plain offline ones share one "is offline" or "are
 * offline" ("The box and Studio are offline"), and any other state says its own ("Mac mini is asleep"), joined with
 * "and", each after the first named mid-line. Null for none.
 */
export function awaySentence(hosts: readonly AwayHost[]): string | null {
  const plain = hosts.filter((h) => !h.sentence || !h.word || h.word === 'Offline').map((h) => h.name)
  const parts = [
    plain.length > 0 ? `${andList(plain)} ${plain.length === 1 ? 'is' : 'are'} offline` : null,
    ...hosts.filter((h) => h.sentence && h.word && h.word !== 'Offline').map((h) => h.sentence!)
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? andList(parts.map((part, i) => (i === 0 ? part : nameInLine(part)))) : null
}

const andList = (items: readonly string[]): string => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

/** Whether a computer can take work now: a thread started or moved there would run. */
export const takesWork = (link: HostLink): boolean => link.is === 'online' || link.is === 'locked'

/** Retired wordings for a computer's state (lib/hostWordsGuard.test.ts refuses them where a surface has moved). */
export const RETIRED_HOST_WORDS: readonly RegExp[] = [/Out of reach/, /Not connected to/, /No link to/, /unreachable since/i, /no longer accepts this key/i]
