import { describe, expect, it } from 'vitest'
import type { AgentAppId } from '@shared/agentApps'
import type { DoctorReport } from '@shared/contract'
import type { FleetWants, Hold, Want } from '@shared/fleetWant'
import { Converge, MAX_TRIES, type DocketPort } from './converge'
import type { WantReport } from './wants'

function memStore() {
  const map = new Map<string, string>()
  return { getSetting: (k: string) => map.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? map.delete(k) : map.set(k, v)) }
}

const row = (over: Partial<DoctorReport> & { behind?: boolean; canUpdate?: boolean; newest?: string } = {}): DoctorReport => ({
  found: true,
  version: '1.0.0',
  ...over,
  update: { installer: 'npm', newest: over.newest ?? '1.1.0', behind: over.behind ?? true, canUpdate: over.canUpdate ?? true, ...over.update }
})

function rig(want: Partial<Want> | null, opts: { holds?: Hold[]; docket?: Partial<DocketPort> | null; rows?: Partial<Record<AgentAppId, DoctorReport>>; after?: Partial<Record<AgentAppId, DoctorReport>>; boot?: string; store?: ReturnType<typeof memStore> } = {}) {
  const reports: WantReport[] = []
  const started: string[] = []
  const updated: string[] = []
  let current: Want | null = want ? { id: 'w1', asker: { caller: 'giver', env: 'giver' }, at: 1, ...want } : null
  const rows: Partial<Record<AgentAppId, DoctorReport>> = { ...opts.rows }
  let target: string | null = '1.0.515'
  const docket: DocketPort | null =
    opts.docket === null
      ? null
      : {
          target: async () => target,
          failure: () => null,
          start: async (when) => {
            started.push(when)
            return 'started'
          },
          ...opts.docket
        }
  const store = opts.store ?? memStore()
  const make = (boot: string) =>
    new Converge({
      environmentId: 'mini',
      store,
      boot,
      read: async (): Promise<FleetWants> => ({ wants: current ? { mini: current } : {}, holds: opts.holds ?? [] }),
      report: async (r) => {
        reports.push(r)
        if (!current) return
        if (r.item === 'docket') delete current.docket
        else current.apps = current.apps?.filter((a) => a !== r.item)
      },
      docket,
      apps: {
        row: async (id) => rows[id] ?? { found: false },
        update: async (id) => {
          updated.push(id)
          return opts.after?.[id] ?? (rows[id]!.error ? rows[id]! : row({ behind: false }))
        }
      },
      log: () => {}
    })
  const c = make(opts.boot ?? 'boot1')
  return {
    c,
    make,
    reports,
    started,
    updated,
    rows,
    setTarget: (v: string | null) => void (target = v),
    setWant: (w: Want | null) => void (current = w),
    done: () => c.stop()
  }
}

describe('Converge', () => {
  it('asks for Docket once, and reports it met when the newest runs', async () => {
    const r = rig({ docket: { when: 'idle' } })
    await r.c.kick()
    await r.c.kick()
    expect(r.started).toEqual(['idle'])
    expect(r.reports).toEqual([])
    // After the restart into the new release: nothing newer.
    r.setTarget(null)
    const after = r.make('boot2')
    await after.kick()
    expect(r.reports).toEqual([{ wantId: 'w1', item: 'docket', outcome: 'met' }])
    r.done()
    after.stop()
  })

  it('waits while the box holds Docket back for the computers before it', async () => {
    const r = rig({ docket: { when: 'now' }, gated: true } as Partial<Want>)
    await r.c.kick()
    expect(r.started).toEqual([])
    r.done()
  })

  it('reports the failure of what it asked, with the version, so the rest hold it', async () => {
    let failed: { version?: string; why?: string } | null = null
    const r = rig({ docket: { when: 'now' } }, { docket: { failure: () => failed } })
    await r.c.kick()
    failed = { version: '1.0.515', why: 'code signature invalid' }
    await r.c.kick()
    expect(r.reports).toEqual([{ wantId: 'w1', item: 'docket', outcome: 'failed', version: '1.0.515', why: 'code signature invalid' }])
    r.done()
  })

  it('reports failed when it never took after MAX_TRIES boots', async () => {
    const store = memStore()
    const r = rig({ docket: { when: 'now' } }, { store })
    for (let boot = 1; boot <= MAX_TRIES; boot++) {
      const c = r.make(`boot${boot}`)
      await c.kick()
      c.stop()
    }
    expect(r.started).toHaveLength(MAX_TRIES)
    const last = r.make('boot-last')
    await last.kick()
    last.stop()
    expect(r.reports).toEqual([{ wantId: 'w1', item: 'docket', outcome: 'failed', version: '1.0.515', why: 'It did not install' }])
    r.done()
  })

  it('leaves a held version alone until he presses again', async () => {
    const r = rig({ docket: { when: 'idle' }, apps: ['codex'] }, { holds: [{ item: 'docket', version: '1.0.515', failedOn: 'pc', at: 1 }, { item: 'codex', version: '1.1.0', failedOn: 'pc', at: 1 }], rows: { codex: row() } })
    await r.c.kick()
    expect(r.started).toEqual([])
    expect(r.updated).toEqual([])
    expect(r.reports).toEqual([])
    r.done()
  })

  it('skips Docket where this build cannot update itself, and where it says so', async () => {
    const a = rig({ docket: { when: 'idle' } }, { docket: null })
    await a.c.kick()
    expect(a.reports[0]).toMatchObject({ item: 'docket', outcome: 'skipped' })
    a.done()
    const b = rig({ docket: { when: 'idle' } }, { docket: { start: async () => 'unavailable' } })
    await b.c.kick()
    expect(b.reports[0]).toMatchObject({ item: 'docket', outcome: 'skipped' })
    b.done()
  })

  it('updates each agent app that is behind and reports each', async () => {
    const r = rig(
      { apps: ['claude', 'codex', 'muse', 'cursor', 'antigravity'] },
      { rows: { claude: row(), codex: row({ behind: false }), muse: row({ canUpdate: false, update: { installer: 'unknown', behind: true, canUpdate: false, why: 'Installed by hand' } }), cursor: row({ error: 'npm ERR! 404' }) }, after: { cursor: { found: false, error: 'npm ERR! 404' } } }
    )
    await r.c.kick()
    expect(r.updated).toEqual(['claude', 'cursor'])
    expect(r.reports).toEqual([
      { wantId: 'w1', item: 'claude', outcome: 'met' },
      { wantId: 'w1', item: 'codex', outcome: 'met' },
      { wantId: 'w1', item: 'muse', outcome: 'skipped', why: 'Installed by hand' },
      { wantId: 'w1', item: 'cursor', outcome: 'failed', version: '1.1.0', why: 'npm ERR! 404' },
      { wantId: 'w1', item: 'antigravity', outcome: 'skipped', why: 'Not installed' }
    ])
    r.done()
  })

  it("an updated app whose row keeps a standing note (managed settings) is met, not failed", async () => {
    const note = "This computer's managed Claude Code settings set ANTHROPIC_BASE_URL"
    const r = rig({ apps: ['claude'] }, { rows: { claude: row({ error: note }) }, after: { claude: row({ behind: false, error: note }) } })
    await r.c.kick()
    expect(r.updated).toEqual(['claude'])
    expect(r.reports).toEqual([{ wantId: 'w1', item: 'claude', outcome: 'met' }])
    r.done()
    // still behind: the note is no reason for that
    const s = rig({ apps: ['claude'] }, { rows: { claude: row({ error: note }) }, after: { claude: row({ error: note }) } })
    await s.c.kick()
    expect(s.reports).toEqual([{ wantId: 'w1', item: 'claude', outcome: 'failed', version: '1.1.0', why: 'It is still behind' }])
    s.done()
  })

  it("waits on Windows for an app's threads, asking once", async () => {
    const r = rig({ apps: ['codex'] }, { rows: { codex: row() } })
    let calls = 0
    const c = new Converge({
      environmentId: 'mini',
      store: memStore(),
      boot: 'b',
      read: async () => ({ wants: { mini: { id: 'w1', apps: ['codex'], asker: { caller: 'giver', env: null }, at: 1 } }, holds: [] }),
      report: async (x) => void r.reports.push(x),
      docket: null,
      apps: {
        row: async () => (calls > 1 ? row({ behind: false }) : row()),
        update: async () => {
          calls++
          return row({ update: { installer: 'npm', behind: true, canUpdate: true, waitingOn: 2 } })
        }
      },
      log: () => {}
    })
    await c.kick()
    await c.kick()
    expect(calls).toBe(1)
    expect(r.reports).toEqual([])
    calls = 2
    await c.kick()
    expect(r.reports).toEqual([{ wantId: 'w1', item: 'codex', outcome: 'met' }])
    c.stop()
    r.done()
  })

  it('does nothing with no want, and hears the box', async () => {
    const r = rig(null)
    expect(r.c.onPeerPush({ push: 'fleet.want' })).toBe(true)
    expect(r.c.onPeerPush({ push: 'sync.policy' })).toBe(false)
    await r.c.kick()
    expect(r.started).toEqual([])
    r.done()
  })
})
