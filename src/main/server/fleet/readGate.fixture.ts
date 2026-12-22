import type { DatabaseSync } from 'node:sqlite'
import type { Store } from '../db'
import { narrowedAbove } from '../work/narrowing'
import { CLEAN_START_PREFIX } from '../remote/crossHostThreads'
import { KeptJobs, setReadGate, type KeptJobsDeps } from './keptJobs'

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
    startedClean: (id) => store.getSetting(`${CLEAN_START_PREFIX}${id}`) !== null,
    ...over
  })
  setReadGate(gate)
  return gate
}
