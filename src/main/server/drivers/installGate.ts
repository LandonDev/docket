import type { ProviderId } from '@shared/catalog'
import { agentApp, type AgentAppId } from '@shared/agentApps'

/**
 * The launch gate (plan-CX-KHTVYn5-u "One click, every machine: updates"):
 * while an agent app's installer runs on this computer, every new launch of
 * that app waits, so no thread boots a half-replaced binary. Threads already
 * running keep the binary they started with. The wait ends with the
 * installer, or at its limit, so a hung installer cannot hold every launch
 * for longer than the installer itself may run (binaries.ts INSTALL_LIMIT_MS).
 */

/** How long an installer may run, and so the longest a launch waits on one. */
export const INSTALL_LIMIT_MS = 30 * 60_000

interface Install {
  done: Promise<unknown>
  startedAt: number
}

const running = new Map<AgentAppId, Install>()

/** The app whose installer is running right now, by the provider that launches it; null when none is. */
export function installingNow(provider: ProviderId): AgentAppId | null {
  const app = agentApp(provider)
  return app && running.has(app.id) ? app.id : null
}

/**
 * Hold the gate for `app` while `install` runs. A press while one already runs
 * joins it: the second caller gets the first one's result.
 */
export function whileInstalling<T>(app: AgentAppId, install: () => Promise<T>, now = Date.now): Promise<T> {
  const held = running.get(app)
  if (held) return held.done as Promise<T>
  // The gate is held before the install's first line runs: what it puts down first is taken up by no launch.
  const done = Promise.resolve().then(install)
  const entry: Install = { done, startedAt: now() }
  running.set(app, entry)
  const open = (): void => {
    if (running.get(app) === entry) running.delete(app)
  }
  done.then(open, open)
  return done
}

/**
 * Resolves once no installer of the provider's app runs, or once the one that
 * runs has had its limit. A provider outside the table never waits.
 */
export async function launchGate(provider: ProviderId, opts: { limitMs?: number; now?: () => number; log?: (line: string) => void } = {}): Promise<void> {
  const app = agentApp(provider)
  const held = app ? running.get(app.id) : undefined
  if (!app || !held) return
  const limit = opts.limitMs ?? INSTALL_LIMIT_MS
  const left = held.startedAt + limit - (opts.now ?? Date.now)()
  if (left <= 0) return
  ;(opts.log ?? console.log)(`[install-gate] ${app.id}: a launch waits for the installer`)
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([held.done.then(() => {}, () => {}), new Promise<void>((resolve) => (timer = setTimeout(resolve, left)))])
  clearTimeout(timer)
}
