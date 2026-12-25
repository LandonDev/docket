import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { activityPayload, notificationCollapseId, notificationPayload, type ApnsActivityUpdate, type ApnsNotice } from './apnsPayload'

/**
 * Parity by shared fixtures: infra/hub/test/fixtures/apns/*.json holds one
 * case per notification kind and per activity phase, `{ input, payload }`.
 * The hub's test reads the same files against its own builders, so the two
 * sides cannot drift; each `payload` is also what the master pushes with
 * `xcrun simctl push` for the simulator pass.
 */
const DIR = join(__dirname, '../../../../infra/hub/test/fixtures/apns')
const fixtures = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((file) => ({ file, ...(JSON.parse(readFileSync(join(DIR, file), 'utf8')) as { input: unknown; payload: unknown }) }))

describe('the APNs payloads match the shared fixtures', () => {
  for (const f of fixtures.filter((f) => !f.file.startsWith('activity-'))) {
    it(`alert ${f.file}`, () => {
      expect(notificationPayload(f.input as ApnsNotice)).toEqual(f.payload)
    })
  }
  for (const f of fixtures.filter((f) => f.file.startsWith('activity-'))) {
    it(`activity ${f.file}`, () => {
      const update = f.input as ApnsActivityUpdate
      expect(activityPayload(update, update.ts)).toEqual(f.payload)
    })
  }
})

describe('the rules the fixtures rest on', () => {
  const base: ApnsNotice = { event: 'finished', hostId: 'box', title: 'T', body: 'b', ts: 1_000 }
  it('collapses Work alerts by environment and key and thread alerts by thread and event', () => {
    const work = { ...base, event: 'needs_you' as const, work: { key: 'meeting:ev1', tell: 'prep:ev1' } }
    expect(notificationCollapseId({ ...work, environmentId: 'env_mac' })).toBe('work:env_mac:meeting:ev1')
    expect(notificationCollapseId({ ...work, environmentId: 'env_mac', work: { key: 'held:h9', tell: 'outbox:h9' } })).toBe('work:env_mac:held:h9')
    expect(notificationCollapseId({ ...work, environmentId: 'env_box' })).toBe('work:env_box:meeting:ev1')
    expect(notificationCollapseId(work)).toBe('work:box:meeting:ev1')
    expect(notificationCollapseId({ ...base, threadId: 't' })).toBe('t:finished')
    expect(notificationCollapseId(base)).toBe('box:finished')
  })
  it('Run now and Skip only on an approval that carries them: any other kind keeps its category', () => {
    const category = (n: Partial<ApnsNotice>) => (notificationPayload({ ...base, threadId: 't', ...n }) as { aps: Record<string, unknown> }).aps.category
    expect(category({ kind: 'approval', choices: 'run-skip' })).toBe('tc.run-skip')
    expect(category({ kind: 'approval' })).toBe('tc.approval')
    expect(category({ kind: 'waiting', choices: 'run-skip' })).toBe('tc.thread')
    expect((notificationPayload({ ...base, threadId: 't', kind: 'approval', choices: 'run-skip' }) as { tc: Record<string, unknown> }).tc).not.toHaveProperty('choices')
  })
  it('a held act carries its item as tc.held and keeps the Open category: no Send from the lock screen', () => {
    const held = { at: 'lifeos' as const, table: 'outbox' as const, id: 'ob_1' }
    const payload = notificationPayload({ ...base, event: 'needs_you', threadId: 't', kind: 'waiting', held }) as { aps: Record<string, unknown>; tc: Record<string, unknown> }
    expect(payload.tc.held).toEqual(held)
    expect(payload.aps.category).toBe('tc.thread')
    expect(notificationPayload(base) as { tc: object }).not.toHaveProperty('tc.held')
  })
  it("an agent's act on a server carries its wait and asks for Allow and Deny", () => {
    const payload = notificationPayload({ ...base, event: 'needs_you', threadId: 't', kind: 'waiting', serverAsk: 'wait_1' }) as { aps: Record<string, unknown>; tc: Record<string, unknown> }
    expect([payload.tc.serverAsk, payload.aps.category]).toEqual(['wait_1', 'tc.server-ask'])
    expect((notificationPayload(base) as { tc: object }).tc).not.toHaveProperty('serverAsk')
  })
  it("a master's needs-you item rides as tc.need; every other notice has none", () => {
    const payload = notificationPayload({ ...base, event: 'needs_you', threadId: 'm', kind: 'waiting', need: 'n_7' }) as { aps: Record<string, unknown>; tc: Record<string, unknown> }
    expect(payload.tc.need).toBe('n_7')
    expect(payload.aps.category).toBe('tc.thread')
    expect((notificationPayload(base) as { tc: object }).tc).not.toHaveProperty('need')
  })
})
