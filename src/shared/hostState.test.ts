import { describe, expect, it } from 'vitest'
import { clockWords } from './etaWords'
import { awaySentence, hostState, hostWords, nameInLine, takesWork, type HostStateInput } from './hostState'

const ZONE = 'America/Chicago'
// 2026-12-10 9:14 AM Central.
const NINE14 = Date.UTC(2026, 11, 10, 15, 14)
const NOW = NINE14 + 60 * 60_000

const up = { link: 'up', since: 1, screen: 'unlocked', power: 'awake', platform: 'darwin' } as const
const base: HostStateInput = { id: 'env_mini', name: 'Mac mini' }
const threads = { at: 1, running: 2, waiting: 0, cap: 8, free: 6 }

describe('hostState: the fold', () => {
  it.each<[string, HostStateInput, ReturnType<typeof hostState>['link']]>([
    ['this computer, whatever the box or the network says', { ...base, own: true, link: { transport: 'open' }, presence: { ...up, link: 'down', since: 3 }, online: false }, { is: 'online' }],
    ['this computer while its own server restarts', { ...base, own: true, link: { transport: 'reconnecting' } }, { is: 'trying', first: false, retryAt: null }],
    ['an open link with no presence (the box)', { ...base, link: { transport: 'open' } }, { is: 'online' }],
    ['a refused key, whatever the box says', { ...base, link: { transport: 'unauthorized' }, presence: up }, { is: 'refused' }],
    ['no network here', { ...base, link: { transport: 'reconnecting', downSince: 5 }, online: false }, { is: 'offline', since: 5, why: 'no-network' }],
    ['another machine answered', { ...base, link: { transport: 'offline', wrongHost: true } }, { is: 'offline', since: null, why: 'wrong-host' }],
    ['the box saw it go, though this link still tries', { ...base, link: { transport: 'reconnecting' }, presence: { ...up, link: 'down', since: NINE14 } }, { is: 'offline', since: NINE14 }],
    ['asleep at the box', { ...base, link: { transport: 'reconnecting' }, presence: { ...up, power: 'asleep' } }, { is: 'asleep' }],
    ['this link tries again', { ...base, link: { transport: 'reconnecting', retryAt: 9 }, presence: up }, { is: 'trying', first: false, retryAt: 9 }],
    ['a first connect', { ...base, link: { transport: 'connecting' } }, { is: 'trying', first: true, retryAt: null }],
    ['this link stopped', { ...base, link: { transport: 'offline', downSince: 7 } }, { is: 'offline', since: 7 }],
    ['locked but up', { ...base, link: { transport: 'open' }, presence: { ...up, screen: 'locked' } }, { is: 'locked' }],
    ['up at the box, open here', { ...base, link: { transport: 'open' }, presence: up }, { is: 'online' }]
  ])('%s', (_, input, link) => {
    expect(hostState(input).link).toEqual(link)
  })

  it('keeps the parts it has, and the live ones only while the computer is up', () => {
    const facts = { here: { at: 1, here: true }, threads, docket: { at: 1, version: '1.0.509', sha: 'abc' } }
    const live = hostState({ ...base, link: { transport: 'open' }, presence: { ...up, kind: 'own' }, facts })
    expect(live).toMatchObject({ platform: 'darwin', kind: 'own', at: true, threads, docket: facts.docket })
    const gone = hostState({ ...base, link: { transport: 'offline' }, facts })
    expect(gone.at).toBeUndefined()
    expect(gone.threads).toBeUndefined()
    expect(gone.docket).toEqual(facts.docket)
    // An older Docket says nothing: nothing is drawn.
    expect(hostState({ ...base, link: { transport: 'open' } })).toEqual({ id: 'env_mini', name: 'Mac mini', own: false, link: { is: 'online' } })
  })

  it("says its sync as the worst of the records it keeps of itself, off only when all are (L1a)", () => {
    const r = (host: string, state: string) => ({ kind: 'memory', host, state, at: 1, tried: 1, pending: null, detail: null })
    const sync = (records: unknown[]) => hostState({ ...base, presence: up, facts: { sync: { at: 1, records } } }).sync
    expect(sync([r('env_mini', 'in-step'), r('env_mini', 'behind'), r('env_pc', 'failed')])).toBe('behind')
    expect(sync([r('env_mini', 'off'), r('env_mini', 'conflict')])).toBe('conflict')
    expect(sync([r('env_mini', 'off')])).toBe('off')
    expect(sync([r('env_pc', 'failed'), r('env_mini', 'new-state')])).toBeUndefined()
    expect(hostState({ ...base, presence: up }).sync).toBeUndefined()
  })

  it('takes work while online or locked', () => {
    expect([{ is: 'online' }, { is: 'locked' }, { is: 'asleep' }, { is: 'refused' }].map((l) => takesWork(l as never))).toEqual([true, true, false, false])
  })
})

describe('hostWords: the one wording', () => {
  const say = (input: HostStateInput, now?: number) => hostWords(hostState(input), now, now === undefined ? undefined : (at) => clockWords(at, now, ZONE))
  it.each<[string, HostStateInput, number | undefined, { word: string | null; sentence: string; detail: string | null; tone: string }]>([
    ['online', { ...base, link: { transport: 'open' } }, NOW, { word: null, sentence: 'Online', detail: null, tone: 'quiet' }],
    ['he is at it', { ...base, link: { transport: 'open' }, facts: { here: { at: 1, here: true } } }, NOW, { word: 'In use', sentence: 'Mac mini is in use', detail: 'In use', tone: 'quiet' }],
    ['this Mac', { id: 'local', name: 'This Mac', own: true, platform: 'darwin' }, NOW, { word: 'This Mac', sentence: 'Online', detail: 'This Mac', tone: 'quiet' }],
    ['this PC', { id: 'local', name: 'This PC', own: true, platform: 'win32' }, NOW, { word: 'This PC', sentence: 'Online', detail: 'This PC', tone: 'quiet' }],
    ['reconnecting, counting', { ...base, link: { transport: 'reconnecting', retryAt: NOW + 3_200 } }, NOW, { word: 'Reconnecting…', sentence: 'Reconnecting to Mac mini in 4 s', detail: null, tone: 'amber' }],
    ['reconnecting, still', { ...base, link: { transport: 'reconnecting', retryAt: NOW + 3_200 } }, undefined, { word: 'Reconnecting…', sentence: 'Reconnecting to Mac mini…', detail: null, tone: 'amber' }],
    ['connecting to the box', { id: 'box', name: 'The box', link: { transport: 'connecting' } }, NOW, { word: 'Connecting…', sentence: 'Connecting to the box…', detail: null, tone: 'amber' }],
    ['offline since', { ...base, presence: { ...up, link: 'down', since: NINE14 } }, NOW, { word: 'Offline', sentence: 'Mac mini is offline', detail: 'Offline since 9:14 AM', tone: 'faint' }],
    ['offline, no time', { ...base, link: { transport: 'offline' } }, NOW, { word: 'Offline', sentence: 'Mac mini is offline', detail: null, tone: 'faint' }],
    ['no network', { ...base, link: { transport: 'offline' }, online: false }, NOW, { word: 'Offline', sentence: 'This computer is offline', detail: null, tone: 'faint' }],
    ['another machine', { id: 'box', name: 'The box', link: { transport: 'offline', wrongHost: true } }, NOW, { word: 'Offline', sentence: 'The box is not the host this computer paired with', detail: null, tone: 'faint' }],
    ['asleep', { ...base, presence: { ...up, power: 'asleep' } }, NOW, { word: 'Asleep', sentence: 'Mac mini is asleep', detail: null, tone: 'faint' }],
    ['locked', { ...base, presence: { ...up, screen: 'locked' } }, NOW, { word: 'Locked', sentence: 'Mac mini is locked', detail: null, tone: 'quiet' }],
    ['signed out', { id: 'box', name: 'The box', link: { transport: 'unauthorized' } }, NOW, { word: 'Signed out', sentence: 'The box no longer lets this computer in', detail: null, tone: 'red' }]
  ])('%s', (_, input, now, words) => {
    expect(say(input, now)).toEqual(words)
  })

  it('says a day gone by with its date', () => {
    expect(say({ ...base, presence: { ...up, link: 'down', since: NINE14 - 24 * 3_600_000 } }, NOW).detail).toBe('Offline since Dec 9, 9:14 AM')
  })

  it('names a host mid-line in lower case only when it is not a proper noun', () => {
    expect(['The box', 'This Mac', 'The Purdue Office', 'MacBook'].map(nameInLine)).toEqual(['the box', 'this Mac', 'The Purdue Office', 'MacBook'])
  })
})

describe('awaySentence', () => {
  it('says several computers that cannot take work as one sentence: plain offline ones together, any other state its own', () => {
    expect(awaySentence([])).toBeNull()
    expect(awaySentence([{ name: 'The box' }])).toBe('The box is offline')
    expect(awaySentence([{ name: 'The box' }, { name: 'Studio', word: 'Offline', sentence: 'Studio is offline' }])).toBe('The box and Studio are offline')
    expect(awaySentence([{ name: 'Mac mini', word: 'Asleep', sentence: 'Mac mini is asleep' }])).toBe('Mac mini is asleep')
    expect(awaySentence([{ name: 'Studio' }, { name: 'Mac mini', word: 'Asleep', sentence: 'Mac mini is asleep' }, { name: 'The box', word: 'Signed out', sentence: 'The box no longer lets this computer in' }])).toBe(
      'Studio is offline, Mac mini is asleep and the box no longer lets this computer in'
    )
  })
})
