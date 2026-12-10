import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FreshOutcome } from './freshMove'

/**
 * Make This Its Own Computer (docs/agents/several-computers.md "A copied install"): write the ask into the data
 * folder and start again. boot.ts reads it before Electron opens anything and moves everything copied aside
 * (freshMove.ts), so the app comes up as a fresh install. Nothing is sent anywhere.
 *
 * The mark's name is freshMove.ts's `FRESH_MARK`, held equal by freshMove.test.ts: boot.ts shares no module with
 * the app, so the type alone is imported here.
 */
export const START_FRESH_MARK = 'start-fresh.json'

/** What boot.ts did at this launch: null when nothing asked, or in a process boot.js did not start. */
export function startFreshBoot(): FreshOutcome | null {
  return (globalThis as { __tempcodeStartFresh?: FreshOutcome | null }).__tempcodeStartFresh ?? null
}

/** doctor.get's `startFresh`: present only on the launch that set a copy aside, so the window opens the setup screen. */
export function doctorStartFresh(fresh = startFreshBoot()): { startFresh?: { aside: string; left: string[] } } {
  return fresh?.aside && !fresh.held ? { startFresh: { aside: fresh.aside, left: fresh.left } } : {}
}

/** Why the vault cannot move now: Aliax holds it (aliax-core's lock, aliax/vaultMode.ts). Null when it can. */
export function vaultBusy(vault: string | null, alive: (pid: number) => boolean): string | null {
  if (!vault) return null
  try {
    const held = JSON.parse(readFileSync(join(vault, 'vault.key.lock'), 'utf8')) as { pid?: unknown }
    if (typeof held.pid === 'number' && held.pid !== process.pid && alive(held.pid)) return 'Aliax is open. Quit Aliax, then choose again.'
  } catch {
    // no lock: free
  }
  return null
}

export interface StartFreshDeps {
  userData: string
  pid: number
  now: number
  /** app.relaunch with this process's own arguments, then app.exit. */
  restart: () => void
  write?: (path: string, body: string) => void
}

/** Ask boot.ts to set everything copied aside, and start again. */
export function startFresh(deps: StartFreshDeps): void {
  const write = deps.write ?? ((path, body) => writeFileSync(path, body, { mode: 0o600 }))
  write(join(deps.userData, START_FRESH_MARK), JSON.stringify({ v: 1, pid: deps.pid, at: deps.now }) + '\n')
  deps.restart()
}
