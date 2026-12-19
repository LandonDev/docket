import { describe, expect, it } from 'vitest'
import type { ProviderId } from '@shared/catalog'
import type { ModelNow } from '@shared/modelsNow'
import { forcedLimitedFrom, seatCanRun, type CanRunDeps } from './canRun'

const known = (over: Partial<ModelNow> = {}): ModelNow => ({ provider: 'claude', model: 'm', accounts: 1, room: 0.5, limited: false, until: null, ...over })
const deps = (over: Partial<CanRunDeps> = {}): CanRunDeps => ({
  offered: () => true,
  runs: () => true,
  approved: () => true,
  room: () => true,
  opensAt: () => null,
  now: () => known(),
  ...over
})

describe('seatCanRun: a seat skipped by itself, and why', () => {
  it('runs a seat that is offered, run here, approved and has room, fenced for Claude and Codex', () => {
    expect(seatCanRun(deps(), 'claude', 'claude-opus-5-5', false)).toEqual({ ok: true, fence: 'fenced' })
    expect(seatCanRun(deps(), 'codex', 'gpt-6.3-astra', false)).toEqual({ ok: true, fence: 'fenced' })
    expect(seatCanRun(deps(), 'muse', 'muse-wonder-full-1.0', false)).toEqual({ ok: true, fence: 'by-rule' })
  })

  it('is not installed when the provider is not offered here, or this host does not run the model', () => {
    expect(seatCanRun(deps({ offered: () => false }), 'antigravity', 'gemini-4-neon', false)).toMatchObject({ ok: false, why: 'not-installed' })
    expect(seatCanRun(deps({ runs: () => false }), 'codex', 'gpt-6.3-astra', false)).toMatchObject({ ok: false, why: 'not-installed' })
  })

  it('is not signed in when agy is installed with no Google account', () => {
    const d = deps({ offered: (p) => p !== 'antigravity', installedNotSignedIn: (p) => p === 'antigravity' })
    expect(seatCanRun(d, 'antigravity', 'gemini-4-neon', false)).toMatchObject({ ok: false, why: 'not-signed-in', fence: 'by-rule' })
  })

  it('is not approved when his rules leave the model out', () => {
    expect(seatCanRun(deps({ approved: () => false }), 'claude', 'claude-opus-5-5', false)).toMatchObject({ ok: false, why: 'not-approved' })
  })

  it('is limited when no account has room, with the reset the gateway knows, else the reports', () => {
    expect(seatCanRun(deps({ room: () => false, opensAt: () => 5_000 }), 'claude', 'claude-fable-5-2', false)).toEqual({ ok: false, why: 'limited', until: 5_000, fence: 'fenced' })
    expect(seatCanRun(deps({ room: () => false, now: () => known({ limited: true, until: 7_000 }) }), 'claude', 'claude-fable-5-2', false)).toMatchObject({ why: 'limited', until: 7_000 })
    expect(seatCanRun(deps({ room: () => false, now: () => known({ limited: true }) }), 'claude', 'claude-fable-5-2', false)).toMatchObject({ why: 'limited', until: null })
  })

  it('reads the reports when the gateway cannot say, and tries when neither can', () => {
    expect(seatCanRun(deps({ room: () => null, now: () => known({ limited: true, until: 9 }) }), 'codex', 'gpt-6.3-astra', false)).toMatchObject({ why: 'limited', until: 9 })
    expect(seatCanRun(deps({ room: () => null, now: () => known({ room: null }) }), 'codex', 'gpt-6.3-astra', false)).toEqual({ ok: true, fence: 'fenced' })
  })

  it('refuses a reviewer read-only by rule alone for a thread holding Work material, before anything else', () => {
    const d = deps({ offered: () => false })
    expect(seatCanRun(d, 'muse', 'muse-wonder-full-1.0', true)).toMatchObject({ ok: false, why: 'not-fenced' })
    expect(seatCanRun(d, 'antigravity', 'gemini-4-neon', true)).toMatchObject({ ok: false, why: 'not-fenced' })
    expect(seatCanRun(deps(), 'claude', 'claude-opus-5-5', true)).toEqual({ ok: true, fence: 'fenced' })
  })

  it('takes a proof\'s forced limit after the install and approval checks', () => {
    const forced = forcedLimitedFrom('codex:gpt-6.3-astra@4242, muse:muse-wonder-full-1.0', () => 1_000)!
    expect(forced('codex' as ProviderId, 'gpt-6.3-astra')).toEqual({ until: 4242 })
    expect(forced('muse' as ProviderId, 'muse-wonder-full-1.0')).toEqual({ until: 1_000 + 3_600_000 })
    expect(forced('claude' as ProviderId, 'claude-opus-5-5')).toBeNull()
    expect(seatCanRun(deps({ forcedLimited: forced }), 'codex', 'gpt-6.3-astra', false)).toMatchObject({ why: 'limited', until: 4242 })
    expect(seatCanRun(deps({ forcedLimited: forced, approved: () => false }), 'codex', 'gpt-6.3-astra', false)).toMatchObject({ why: 'not-approved' })
    expect(forcedLimitedFrom(undefined)).toBeUndefined()
    expect(forcedLimitedFrom('  ')).toBeUndefined()
  })
})
