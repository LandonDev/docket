import { AsyncLocalStorage } from 'node:async_hooks'
import type { WorkspaceWorkSettings } from '@shared/work'

/** A single operation may consult its reply synchronously. Inherited timers
 * and callbacks lose the answer when that operation returns. */
const current = new AsyncLocalStorage<{ id: string; settings?: WorkspaceWorkSettings }>()
export const settingsFor = (id: string) => current.getStore()?.id === id ? current.getStore()?.settings : undefined
export async function withSettings<T>(id: string, settings: WorkspaceWorkSettings, run: () => T): Promise<Awaited<T>> {
  const held: { id: string; settings?: WorkspaceWorkSettings } = { id, settings }
  try { return await current.run(held, run) }
  finally { delete held.settings }
}
