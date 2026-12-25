import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Store } from './store'

it('keeps why a command failed, finds it by that, and opens a record begun without it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'servers-store-'))
  const row = { at: 1, by: { who: 'service' as const }, act: 'servers.run', serverId: null, what: 'uptime' }
  try {
    const old = new Store(dir)
    old.note({ ...row, outcome: 'ok' })
    old.db.exec('ALTER TABLE record DROP COLUMN why')
    old.close()
    const store = new Store(dir)
    store.note({ ...row, outcome: 'failed', why: 'Exit 3' })
    expect(store.record({ limit: 9 }).rows.map((r) => r.why)).toEqual(['Exit 3', undefined])
    expect(store.record({ limit: 9, find: 'exit 3' }).rows).toHaveLength(1)
    expect(store.record({ limit: 9, find: 'UPTIME' }).rows).toHaveLength(2)
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
