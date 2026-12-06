import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { MEET_ORIGIN_SETTING } from '../service/config'
import { meetOrigin, setMeetOrigin } from './origin'

/* Where the public meeting pages are served: one setting, taken only from a name that reaches this very service. */

function rig(o: { mark?: string | null; answers?: Record<string, { ok: boolean; text: string } | 'throws'> } = {}) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)')
  const pushes: unknown[] = []
  const asked: string[] = []
  let refreshed = 0
  const service = () => ({ mark: () => (o.mark === undefined ? 'mark-1' : o.mark), refreshOrigins: () => void refreshed++ })
  const fetchFn = (async (url: string) => {
    asked.push(url)
    const a = o.answers?.[url]
    if (!a || a === 'throws') throw new Error('unreachable')
    return { ok: a.ok, text: async () => a.text }
  }) as unknown as typeof fetch
  const ctx = { db, push: (p: unknown) => void pushes.push(p) } as never
  return { db, ctx, pushes, asked, refreshed: () => refreshed, set: (origin: string | null) => setMeetOrigin(ctx, origin, { service, fetchFn }) }
}

const MEET = 'https://meet.landonhale.com'

describe('work.meet.setOrigin', () => {
  it('takes a name once it answers as this very service, tells the running service and the windows', async () => {
    const r = rig({ answers: { [`${MEET}/w/healthz`]: { ok: true, text: 'mark-1\n' } } })
    expect(meetOrigin(r.db)).toBeNull()
    expect(await r.set(`${MEET}/`)).toEqual({ origin: MEET })
    expect(meetOrigin(r.db)).toBe(MEET)
    expect(r.refreshed()).toBe(1)
    expect(r.pushes).toEqual([{ push: 'work.meet', workspaceId: null }])
    expect(r.asked).toEqual([`${MEET}/w/healthz`])
  })

  it('refuses a name that reaches nothing, another machine, or a service that is not running, and changes nothing', async () => {
    const other = rig({ answers: { [`${MEET}/w/healthz`]: { ok: true, text: 'another-mark' } } })
    await expect(other.set(MEET)).rejects.toThrow("does not reach this computer's Work service")
    const down = rig({ answers: { [`${MEET}/w/healthz`]: 'throws' } })
    await expect(down.set(MEET)).rejects.toThrow('Nothing changed')
    const refused = rig({ answers: { [`${MEET}/w/healthz`]: { ok: false, text: 'mark-1' } } })
    await expect(refused.set(MEET)).rejects.toThrow('Nothing changed')
    const stopped = rig({ mark: null })
    await expect(stopped.set(MEET)).rejects.toThrow('The Work service is not running')
    for (const r of [other, down, refused, stopped]) {
      expect(meetOrigin(r.db)).toBeNull()
      expect(r.refreshed()).toBe(0)
      expect(r.pushes).toEqual([])
    }
  })

  it('refuses anything that is not a bare https origin before asking it', async () => {
    const r = rig()
    for (const bad of ['http://meet.landonhale.com', 'meet.landonhale.com', `${MEET}/p/x`, `${MEET}?x=1`, 'https://user:pw@meet.landonhale.com', 'javascript:alert(1)', ''])
      await expect(r.set(bad), bad).rejects.toThrow('An origin is https:// and a name')
    expect(r.asked).toEqual([])
  })

  it('null puts it back to none', async () => {
    const r = rig({ answers: { [`${MEET}/w/healthz`]: { ok: true, text: 'mark-1' } } })
    await r.set(MEET)
    expect(await r.set(null)).toEqual({ origin: null })
    expect(meetOrigin(r.db)).toBeNull()
    expect(r.db.prepare('SELECT COUNT(*) AS n FROM settings WHERE key = ?').get(MEET_ORIGIN_SETTING)).toEqual({ n: 0 })
    expect(r.refreshed()).toBe(2)
  })
})
