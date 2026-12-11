import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_RULES, modelApproved, type OrchestrationRules } from '@shared/rules'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'

vi.mock('./drivers', () => ({ BUILT_IN_DRIVERS: {} }))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-new-rows-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const NEW = 'codex:gpt-6.3-astra'
const beforeRow = (): OrchestrationRules => {
  const models = { ...DEFAULT_RULES.models }
  delete models[NEW]
  return { ...DEFAULT_RULES, models, seen: undefined }
}

it('a copy saved before GPT-6.3 Astra approves it on read and keeps a later Off through an older peer', () => {
  // Saved before the row and before the seen list: written out whole, explicit.
  store.setSetting('orchestration-rules', JSON.stringify(beforeRow()))
  store.setSetting('orchestration-rules:explicit', '1')
  const read = registry.getOrchestrationRules(null)!
  expect(modelApproved(read, 'codex', 'gpt-6.3-astra')).toBe(true)
  // The read writes nothing back.
  expect(JSON.parse(store.getSetting('orchestration-rules')!).models[NEW]).toBeUndefined()

  // He turns it off on the page, which saves what it read.
  registry.setOrchestrationRules(null, { ...read, models: { ...read.models, [NEW]: { approved: false } } })
  expect(JSON.parse(store.getSetting('orchestration-rules')!).seen).toContain(NEW)

  // An older peer forwards a save without the field and without the row's entry.
  const { [NEW]: _dropped, ...older } = read.models
  registry.setOrchestrationRules(null, { ...beforeRow(), models: older })
  expect(JSON.parse(store.getSetting('orchestration-rules')!).seen).toContain(NEW)
  expect(modelApproved(registry.getOrchestrationRules(null)!, 'codex', 'gpt-6.3-astra')).toBe(false)
})
