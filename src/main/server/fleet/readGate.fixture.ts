import type { DatabaseSync } from 'node:sqlite'
import type { Store } from '../db'
import { narrowedAbove } from '../work/narrowing'
import { keptLineOf, KeptJobs, LINE_PREFIX, setReadGate, type KeptJobsDeps } from './keptJobs'

/** A test's read gate over its own database, as server/index.ts wires the app's: one computer with no box unless `over` says so. */
export function gateFor(environmentId: string, store: Store, db: DatabaseSync, over: Partial<KeptJobsDeps> = {}): KeptJobs {
  const gate = new KeptJobs({
    environmentId,
    isBox: () => false,
    box: () => null,
    workspaces: () => store.listWorkspaces(),
    settings: (id) => store.getWorkspaceWorkSettings(id),
    kindOf: () => null,
    ask: () => Promise.reject(new Error('no such computer')),
    mailChat: (id) => narrowedAbove(id, db),
    lineKept: (id) => keptLineOf(store.getSetting(`${LINE_PREFIX}${id}`)),
    ...over
  })
  setReadGate(gate)
  return gate
}
