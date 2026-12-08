import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { DriverCtx } from './types'

// One run of Google's real, SIGNED-OUT `agy` through the driver. Opt-in: name
// the binary in TEMP_CODE_AGY_REAL (on the box, the probe's copy):
//
//   TEMP_CODE_AGY_REAL=/tmp/agy-probe/bin/antigravity NODE_ENV=test bunx vitest run src/main/server/drivers/antigravity.real.test.ts
//
// It runs in a scratch profile under a scratch HOME, so it finds no sign-in on
// Linux whatever the computer holds. Never run it on a Mac with a Google
// account in the login Keychain: until the live proof shows the profile keeps
// agy out of the Keychain there, a signed-in agy would open a real session.
const BIN = process.env.TEMP_CODE_AGY_REAL ?? ''
const scratch = mkdtempSync(join(tmpdir(), 'agy-real-'))

vi.mock('./binaries', () => ({
  AGY_NO_UPDATE: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  resolveAgyBinary: async () => ({ path: BIN, version: 'real' }),
  harnessEnv: async () => ({ PATH: '/usr/bin:/bin', HOME: join(scratch, 'home') })
}))

describe.skipIf(!BIN)('the real signed-out agy through the driver', () => {
  it('ends in the signed-out failure kind', async () => {
    const { antigravityDriver } = await import('./antigravity')
    const { configureAntigravityProfiles, profileDir } = await import('../antigravityProfiles')
    const { classifyFailure } = await import('../failureKind')
    mkdirSync(join(scratch, 'home'))
    mkdirSync(join(scratch, 'work'))
    configureAntigravityProfiles({ root: join(scratch, 'antigravity-accounts') })
    profileDir('probe')
    const events: AgentEvent[] = []
    const nativeIds: string[] = []
    const ctx: DriverCtx = {
      session: { id: 'agy-real', cwd: join(scratch, 'work'), provider: 'antigravity', model: '', reasoning: 'high', permission: 'safe', nativeId: null } as unknown as SessionMeta,
      emit: (e) => events.push(e),
      setNativeId: (id) => nativeIds.push(id),
      requestApproval: async () => false
    }
    const error = await antigravityDriver.start(ctx).then(
      async (handle) => {
        await handle.dispose()
        return null
      },
      (e: Error) => e
    )
    // ACP -32000, in agy's own words.
    expect(error?.message).toBe('Antigravity is not signed in on this computer: Authentication required')
    expect(nativeIds).toEqual([])
    const failure = classifyFailure({ message: error!.message, provider: 'antigravity', model: null, account: null, accountKnown: null, modelVisible: true })
    expect(failure).toMatchObject({ kind: 'oauth_expired', summary: 'Not signed in to Antigravity' })
    console.log(`[agy real] ${error!.message}\n[agy real] → ${failure.kind}: ${failure.summary}`)
  }, 60_000)
})
