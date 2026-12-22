import { AsyncLocalStorage } from 'node:async_hooks'
import type { WorkspaceWorkSettings } from '@shared/work'

type Held = { id: string; settings?: WorkspaceWorkSettings; outer?: Held }
/** A single operation may consult its reply synchronously. Inherited timers
 * and callbacks lose the answer when that operation returns. The nearest reply for a job is the one that counts: a
 * thread of several jobs starts inside each home's (sessions.ts `plainJobsAtSpawn`). */
const current = new AsyncLocalStorage<Held>()
export const settingsFor = (id: string) => {
  let held = current.getStore()
  while (held && held.id !== id) held = held.outer
  return held?.settings
}
export async function withSettings<T>(id: string, settings: WorkspaceWorkSettings, run: () => T): Promise<Awaited<T>> {
  const held: Held = { id, settings, outer: current.getStore() }
  try { return await current.run(held, run) }
  finally { delete held.settings }
}
