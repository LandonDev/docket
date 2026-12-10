import { describe, expect, it } from 'vitest'
import { CHECK_EVERY_MS, IDLE_INSTALL_MS, IdleClock, UPDATE_IDLE_KEY, decideFetch, idleVerdict, planHostUpdate, updatePhaseLine, updatesWhenIdle, docketUpdateOf, waitingOf, type IdleFacts, type UpdaterHolds, type UpdaterStatus } from './updateTrigger'

describe('decideFetch', () => {
  it('ignores a version no newer than the one running, or one that is not a version', () => {
    expect(decideFetch('1.0.283', '1.0.283', { phase: 'idle', latest: null })).toBe('current')
    expect(decideFetch('1.0.282', '1.0.283', { phase: 'idle', latest: null })).toBe('current')
    expect(decideFetch('1.0.9', '1.0.10', { phase: 'idle', latest: null })).toBe('current')
    expect(decideFetch('v1.0.284', '1.0.283', { phase: 'idle', latest: null })).toBe('current')
    expect(decideFetch('', '1.0.283', { phase: 'idle', latest: null })).toBe('current')
  })

  it('fetches a newer version unless it is already downloaded or downloading', () => {
    expect(decideFetch('1.0.284', '1.0.283', { phase: 'idle', latest: null })).toBe('fetch')
    expect(decideFetch('1.0.284', '1.0.283', { phase: 'idle', latest: '1.0.284' })).toBe('fetch')
    expect(decideFetch('1.0.284', '1.0.283', { phase: 'error', latest: '1.0.284' })).toBe('fetch')
    expect(decideFetch('1.0.284', '1.0.283', { phase: 'checking', latest: null })).toBe('fetch')
    expect(decideFetch('1.0.284', '1.0.283', { phase: 'downloading', latest: '1.0.284' })).toBe('already')
    expect(decideFetch('1.0.284', '1.0.283', { phase: 'ready', latest: '1.0.284' })).toBe('already')
    expect(decideFetch('1.0.284', '1.0.283', { phase: 'ready', latest: '1.0.285' })).toBe('already')
    // A download of an older release waiting for its restart: the newer one is fetched over it.
    expect(decideFetch('1.0.285', '1.0.283', { phase: 'ready', latest: '1.0.284' })).toBe('fetch')
  })

  it('polls every five minutes', () => {
    expect(CHECK_EVERY_MS).toBe(300_000)
  })
})

describe('updatePhaseLine', () => {
  const fmt = (ms: number): string => `${Math.round(ms / 1000)}s`
  it('spells the outcome the way the script spells its phases', () => {
    expect(updatePhaseLine('ready', 31_000, fmt)).toBe('phase ✓ update 31s')
    expect(updatePhaseLine('current', 0, fmt)).toBe('phase – update skipped (current)')
    expect(updatePhaseLine('unavailable', 0, fmt)).toBe('phase – update skipped (unavailable)')
    expect(updatePhaseLine('error', 5_000, fmt)).toBe('phase ✗ update 5s error')
    expect(updatePhaseLine('timeout', 240_000, fmt)).toBe('phase ✗ update 240s timeout')
  })
})

describe('the idle rule', () => {
  const quiet: IdleFacts = { waiting: 'release', threads: 0, bridge: 0, computer: 0, here: false, front: false }
  it.each<[string, Partial<IdleFacts>, ReturnType<typeof idleVerdict>]>([
    ['a release waits and nothing runs', {}, 'install'],
    ['staged code waits and nothing runs', { waiting: 'code' }, 'install'],
    ['nothing waits', { waiting: null }, 'nothing'],
    ['a thread runs', { threads: 1 }, 'busy'],
    ['a Mac-bridge call runs or asks', { bridge: 1 }, 'busy'],
    ['a computer-use session is live', { computer: 1 }, 'busy'],
    ['he is at it with Docket in front', { here: true, front: true }, 'front'],
    ['he is at it with another app in front', { here: true, front: false }, 'install'],
    ['Docket is in front with nobody at it', { here: false, front: true }, 'install'],
    ['nothing waits, whatever runs', { waiting: null, threads: 3 }, 'nothing']
  ])('%s', (_, facts, verdict) => {
    expect(idleVerdict({ ...quiet, ...facts })).toBe(verdict)
  })

  it('installs only after two quiet minutes, and starts the two minutes again when anything runs', () => {
    const clock = new IdleClock()
    expect(IDLE_INSTALL_MS).toBe(120_000)
    expect(clock.observe(quiet, true, 0)).toBe('quiet')
    expect(clock.observe(quiet, true, 119_999)).toBe('quiet')
    expect(clock.observe({ ...quiet, threads: 1 }, true, 120_000)).toBe('busy')
    expect(clock.observe(quiet, true, 125_000)).toBe('quiet')
    expect(clock.observe(quiet, true, 244_999)).toBe('quiet')
    expect(clock.observe(quiet, true, 245_000)).toBe('install')
  })

  it('never installs unarmed, and the quiet clock does not run while it is off', () => {
    const clock = new IdleClock()
    expect(clock.observe(quiet, false, 0)).toBe('off')
    expect(clock.observe(quiet, false, 500_000)).toBe('off')
    expect(clock.observe(quiet, true, 500_001)).toBe('quiet')
  })

  it('he in front with Docket holds it, as a running thread does', () => {
    const clock = new IdleClock()
    clock.observe(quiet, true, 0)
    expect(clock.observe({ ...quiet, here: true, front: true }, true, 200_000)).toBe('front')
    expect(clock.observe(quiet, true, 210_000)).toBe('quiet')
  })

  it('is on by default for one of his own computers alone; a stored choice wins', () => {
    expect(UPDATE_IDLE_KEY).toBe('updates.idle')
    expect(updatesWhenIdle(null, 'own')).toBe(true)
    expect(updatesWhenIdle(null, null)).toBe(false)
    expect(updatesWhenIdle(null, 'given')).toBe(false)
    expect(updatesWhenIdle(null, 'managed')).toBe(false)
    expect(updatesWhenIdle('0', 'own')).toBe(false)
    expect(updatesWhenIdle('1', null)).toBe(true)
  })
})

describe('planHostUpdate', () => {
  it.each<[string, 'now' | 'idle', UpdaterHolds, ReturnType<typeof planHostUpdate>]>([
    ['now with a release waiting installs it', 'now', { waiting: 'release', downloading: false, canApply: true }, 'install'],
    ['now with staged code waiting restarts into it', 'now', { waiting: 'code', downloading: false, canApply: true }, 'install'],
    ['idle with something waiting installs at the next idle moment', 'idle', { waiting: 'release', downloading: false, canApply: true }, 'idle'],
    ['now with nothing waiting fetches the newest first', 'now', { waiting: null, downloading: false, canApply: true }, 'fetch'],
    ['idle with nothing waiting fetches the newest first', 'idle', { waiting: null, downloading: true, canApply: true }, 'fetch'],
    ['a build that cannot update says so', 'now', { waiting: 'release', downloading: false, canApply: false }, 'unavailable']
  ])('%s', (_, when, holds, plan) => {
    expect(planHostUpdate(when, holds)).toBe(plan)
  })
})

describe('docketUpdateOf', () => {
  const base: UpdaterStatus = { latest: null, phase: 'idle' }
  const offer = (phase: 'downloading' | 'ready') => ({ offer: { commit: 'abc', release: 512, subject: 'Fix', phase } })
  it.each<[string, UpdaterStatus, ReturnType<typeof docketUpdateOf>]>([
    ['nothing known', base, undefined],
    ['a check with nothing newer', { ...base, phase: 'checking' }, undefined],
    ['a release downloading', { latest: '1.0.512', phase: 'downloading' }, { phase: 'downloading', version: '1.0.512' }],
    ['a release waiting for the restart', { latest: '1.0.512', phase: 'ready' }, { phase: 'waiting', version: '1.0.512' }],
    ['a quick update on its way', { ...base, code: offer('downloading') }, { phase: 'downloading', version: 'release 512', quick: true }],
    ['a quick update waiting', { ...base, code: offer('ready') }, { phase: 'waiting', version: 'release 512', quick: true }],
    ['the restart begun', { latest: '1.0.512', phase: 'ready', installing: true }, { phase: 'installing', version: '1.0.512' }],
    ['an install that did not land', { ...base, latest: '1.0.512', installFailure: { version: '1.0.512', reason: 'The signature did not match' } }, { phase: 'failed', version: '1.0.512', why: 'The signature did not match' }],
    ['a download that failed', { latest: '1.0.512', phase: 'error', error: 'net::ERR_TIMED_OUT' }, { phase: 'failed', version: '1.0.512', why: 'net::ERR_TIMED_OUT' }],
    ['a failed check (no version) is no failed update', { ...base, phase: 'error', error: 'offline' }, undefined]
  ])('%s', (_, status, fact) => {
    expect(docketUpdateOf(status)).toEqual(fact)
  })

  it('names a downloaded release before staged code as what waits', () => {
    expect(waitingOf({ phase: 'ready', code: offer('ready') })).toBe('release')
    expect(waitingOf({ phase: 'idle', code: offer('ready') })).toBe('code')
    expect(waitingOf({ phase: 'idle', code: offer('downloading') })).toBe(null)
  })
})
