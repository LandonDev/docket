import { describe, expect, it } from 'vitest'
import { FleetRequestSchemas, WantTargetSchema, docketBefore, planUpdate, wantRefusal, type PlanApp, type PlanComputer } from './fleetWant'

const app = (id: PlanApp['id'], over: Partial<PlanApp> = {}): PlanApp => ({ id, name: id, version: '1.0.0', newest: '1.1.0', behind: true, canUpdate: true, ...over })

const computer = (environmentId: string, over: Partial<PlanComputer> = {}): PlanComputer => ({
  environmentId,
  name: environmentId,
  kind: 'own',
  online: true,
  here: false,
  docket: { version: '1.0.512', newer: '1.0.515', canUpdate: true },
  apps: [app('claude')],
  running: 0,
  ...over
})

describe('wantRefusal', () => {
  it('lets the giver and the phone want for any computer', () => {
    for (const caller of ['giver', 'phone'] as const) for (const target of ['giver', 'own', 'given', 'managed', 'box'] as const) expect(wantRefusal(caller, target, { docket: { when: 'idle' } })).toBeNull()
  })

  it("refuses an own computer's want for the box or the giver", () => {
    expect(wantRefusal('own', 'box', { docket: { when: 'now' } })).toMatch(/giver or the phone/)
    expect(wantRefusal('own', 'giver', { docket: { when: 'now' } })).toMatch(/giver or the phone/)
    expect(wantRefusal('own', 'own', { docket: { when: 'now' }, apps: ['codex'] })).toBeNull()
  })

  it('refuses everyone else', () => {
    for (const caller of ['given', 'managed', 'admin', 'thread', 'box'] as const) expect(wantRefusal(caller, 'own', { docket: { when: 'idle' } })).toMatch(/forbidden/)
    expect(wantRefusal(null, 'own', { docket: { when: 'idle' } })).toMatch(/forbidden/)
  })

  it("gives a managed or given computer Docket alone, never its agent apps", () => {
    expect(wantRefusal('giver', 'managed', { docket: { when: 'idle' } })).toBeNull()
    expect(wantRefusal('giver', 'managed', { apps: ['claude'] })).toMatch(/agent apps/)
    expect(wantRefusal('giver', 'given', { apps: ['claude'] })).toMatch(/agent apps/)
    expect(wantRefusal('giver', 'box', { apps: ['claude'] })).toBeNull()
  })

  it('refuses a want that names nothing', () => {
    expect(wantRefusal('giver', 'own', {})).toMatch(/name Docket/)
  })
})

describe('no way to name a version', () => {
  it('refuses a version on a target and on the press', () => {
    expect(WantTargetSchema.safeParse({ environmentId: 'a', docket: { when: 'now', version: '1.0.1' } }).success).toBe(false)
    expect(WantTargetSchema.safeParse({ environmentId: 'a', version: '1.0.1' }).success).toBe(false)
    expect(WantTargetSchema.safeParse({ environmentId: 'a', apps: ['claude@2.0.0'] }).success).toBe(false)
    const run = FleetRequestSchemas[1]
    expect(run.safeParse({ id: '1', method: 'fleet.update.run', params: { targets: [{ environmentId: 'a', docket: { when: 'idle' } }], version: '1' } }).success).toBe(false)
    expect(run.safeParse({ id: '1', method: 'fleet.update.run', params: { targets: [{ environmentId: 'a', docket: { when: 'idle' } }] } }).success).toBe(true)
  })
})

describe('planUpdate', () => {
  it('orders the others first, then the box, then this window', () => {
    const plan = planUpdate(
      [computer('here', { here: true }), computer('box', { kind: 'box', docket: { version: 'master', canUpdate: true, behind: 2 } }), computer('mini'), computer('pc')],
      { caller: 'giver', when: 'idle' }
    )
    expect(plan.rows.map((r) => r.environmentId)).toEqual(['mini', 'pc', 'box', 'here'])
    expect(plan.targets.map((t) => t.environmentId)).toEqual(['mini', 'pc', 'box', 'here'])
  })

  it('says what changes, and counts the threads that pause and where', () => {
    const plan = planUpdate([computer('mini', { running: 3 }), computer('pc', { running: 1, docket: { version: '1.0.515', canUpdate: true } })], { caller: 'giver', when: 'now' })
    expect(plan.rows[0]).toMatchObject({ changes: [{ item: 'docket', from: '1.0.512', to: '1.0.515' }, { item: 'claude', from: '1.0.0', to: '1.1.0' }], pauses: 3 })
    // pc runs the newest: only its app changes, and nothing restarts.
    expect(plan.rows[1]).toMatchObject({ changes: [{ item: 'claude' }], pauses: 0 })
    expect(plan.pauses).toBe(3)
    expect(plan.targets[0]).toEqual({ environmentId: 'mini', docket: { when: 'now' }, apps: ['claude'] })
    expect(plan.targets[1]).toEqual({ environmentId: 'pc', apps: ['claude'] })
  })

  it('writes an offline computer a want it takes when it is back', () => {
    const plan = planUpdate([computer('mini', { online: false, apps: null, running: 4, docket: { version: '1.0.500', canUpdate: true } })], { caller: 'giver', when: 'idle' })
    expect(plan.rows[0]).toMatchObject({ later: true, pauses: 0, changes: [{ item: 'docket', from: '1.0.500' }] })
    expect(plan.targets[0].docket).toEqual({ when: 'idle' })
    expect(plan.targets[0].apps).toEqual(['claude', 'codex', 'muse', 'antigravity', 'cursor'])
  })

  it('skips a manual install with its command, and one past the range with its words', () => {
    const plan = planUpdate(
      [computer('mini', { docket: { version: '1.0.515', canUpdate: true }, apps: [app('codex', { canUpdate: false, command: 'npm i -g @openai/codex', why: 'Installed by hand' }), app('antigravity', { canUpdate: false, why: 'Docket does not support Antigravity 2 yet' })] })],
      { caller: 'giver', when: 'idle' }
    )
    expect(plan.rows[0].skipped).toEqual([
      { item: 'codex', why: 'Installed by hand', command: 'npm i -g @openai/codex' },
      { item: 'antigravity', why: 'Docket does not support Antigravity 2 yet' }
    ])
    expect(plan.targets).toEqual([])
  })

  it("keeps to a managed computer's limits: Docket, never its agent apps", () => {
    const plan = planUpdate([computer('purdue', { kind: 'managed' })], { caller: 'giver', when: 'idle' })
    expect(plan.rows[0].changes.map((c) => c.item)).toEqual(['docket'])
    expect(plan.rows[0].skipped).toEqual([{ item: 'claude', why: 'Agent apps stay as its admins keep them' }])
    expect(plan.targets).toEqual([{ environmentId: 'purdue', docket: { when: 'idle' } }])
  })

  it("skips the box and the giver for an own computer's press", () => {
    const plan = planUpdate([computer('giver', { kind: 'giver' }), computer('box', { kind: 'box', docket: { version: 'master', canUpdate: true, behind: 1 } }), computer('mini')], { caller: 'own', when: 'idle' })
    expect(plan.rows.find((r) => r.environmentId === 'giver')?.skipped).toEqual([{ item: 'docket', why: 'Pressed from the giver or the phone' }])
    expect(plan.rows.find((r) => r.environmentId === 'box')?.skipped).toEqual([{ item: 'docket', why: 'Pressed from the giver or the phone' }])
    expect(plan.targets.map((t) => t.environmentId)).toEqual(['mini'])
  })

  it('holds a version that failed elsewhere', () => {
    const plan = planUpdate([computer('mini'), computer('pc')], { caller: 'giver', when: 'idle', holds: [{ item: 'docket', version: '1.0.515', failedOn: 'mini', at: 1 }] })
    expect(plan.rows[1].skipped[0]).toEqual({ item: 'docket', why: 'Held: 1.0.515 failed on mini' })
    expect(plan.targets.every((t) => !t.docket)).toBe(true)
  })

  it('leaves the box alone when it is not behind, and one computer for a row press', () => {
    const plan = planUpdate([computer('box', { kind: 'box', apps: [], docket: { version: 'master', canUpdate: true, behind: 0 } }), computer('mini')], { caller: 'giver', when: 'idle', only: 'box' })
    expect(plan.rows.map((r) => r.environmentId)).toEqual(['box'])
    expect(plan.targets).toEqual([])
  })
})

describe('docketBefore', () => {
  const asker = { caller: 'giver' as const, env: 'here' }
  const wants = { here: { docket: { when: 'now' as const }, asker }, box: { docket: { when: 'now' as const }, asker }, mini: { docket: { when: 'now' as const }, asker }, pc: { asker } }
  it('lets the others go first, then the box, then the computer pressed in', () => {
    expect(docketBefore('mini', wants, 'box')).toEqual([])
    expect(docketBefore('box', wants, 'box')).toEqual(['mini'])
    expect(docketBefore('here', wants, 'box').sort()).toEqual(['box', 'mini'])
    expect(docketBefore('pc', wants, 'box')).toEqual([])
  })
})
