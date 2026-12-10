import { describe, expect, it } from 'vitest'
import { UpdateIdle, type UpdaterPort } from './updateIdle'

function setup(over: { waiting?: 'release' | 'code' | null; newest?: string | null; canApply?: boolean; setting?: boolean } = {}) {
  let now = 0
  const calls: string[] = []
  let waiting: 'release' | 'code' | null = over.waiting === undefined ? 'release' : over.waiting
  const activity = { threads: 0, bridge: 0, computer: 0, here: false, front: false }
  let fetched: (outcome: 'ready' | 'error') => void = () => {}
  const updater: UpdaterPort = {
    canApply: () => over.canApply ?? true,
    waiting: () => waiting,
    downloading: () => false,
    fact: () => undefined,
    install: () => {
      calls.push(`install ${waiting}`)
      return waiting !== null
    },
    newest: async () => (over.newest === undefined ? '1.0.600' : over.newest),
    fetch: (version) => {
      calls.push(`fetch ${version}`)
      return new Promise((resolve) => (fetched = resolve))
    },
    restart: () => calls.push('restart')
  }
  const engine = new UpdateIdle({ updater, activity: () => activity, setting: () => over.setting ?? true, now: () => now, log: () => {}, answerMs: 0 })
  return {
    engine,
    calls,
    activity,
    at: (ms: number) => ((now = ms), engine.tick()),
    download: (outcome: 'ready' | 'error') => {
      if (outcome === 'ready') waiting = 'release'
      fetched(outcome)
    },
    setWaiting: (w: 'release' | 'code' | null) => (waiting = w)
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('UpdateIdle', () => {
  it('installs a waiting release two quiet minutes after the last thing ran, on the 15 s tick', () => {
    const t = setup()
    t.activity.threads = 1
    t.at(0)
    t.activity.threads = 0
    t.at(15_000)
    t.at(120_000)
    expect(t.calls).toEqual([])
    t.at(135_000)
    expect(t.calls).toEqual(['install release'])
  })

  it('installs staged code the same way', () => {
    const t = setup({ waiting: 'code' })
    t.at(0)
    t.at(120_000)
    expect(t.calls).toEqual(['install code'])
  })

  it('waits while a Mac-bridge call or a computer session runs, or he is at it with Docket in front', () => {
    const t = setup()
    t.activity.bridge = 1
    t.at(0)
    t.at(200_000)
    t.activity.bridge = 0
    t.activity.computer = 1
    t.at(400_000)
    t.activity.computer = 0
    t.activity.here = true
    t.activity.front = true
    t.at(600_000)
    expect(t.calls).toEqual([])
    t.activity.front = false
    t.at(700_000)
    t.at(820_000)
    expect(t.calls).toEqual(['install release'])
  })

  it('never installs by itself with the setting off', () => {
    const t = setup({ setting: false })
    t.at(0)
    t.at(1_000_000)
    expect(t.calls).toEqual([])
  })

  it('a build that cannot update does nothing and says so', async () => {
    const t = setup({ canApply: false })
    t.at(0)
    t.at(1_000_000)
    expect(t.engine.state()).toEqual({ offered: false, on: true })
    expect(await t.engine.update('now')).toBe('unavailable')
    expect(t.calls).toEqual([])
  })

  describe('host.update', () => {
    it('now: installs what waits, after the answer leaves', async () => {
      const t = setup()
      expect(await t.engine.update('now')).toBe('installing')
      expect(t.calls).toEqual([])
      await flush()
      expect(t.calls).toEqual(['install release'])
    })

    it('idle: arms the next idle moment even with the setting off, once', async () => {
      const t = setup({ setting: false })
      expect(await t.engine.update('idle')).toBe('idle')
      t.at(0)
      t.at(120_000)
      expect(t.calls).toEqual(['install release'])
      t.at(240_000)
      t.at(360_000)
      expect(t.calls).toEqual(['install release'])
    })

    it('now with nothing downloaded: fetches the newest, then installs it', async () => {
      const t = setup({ waiting: null })
      expect(await t.engine.update('now')).toBe('fetching')
      expect(t.calls).toEqual(['fetch 1.0.600'])
      t.download('ready')
      await flush()
      expect(t.calls).toEqual(['fetch 1.0.600', 'install release'])
    })

    it('idle with nothing downloaded: fetches the newest, then waits for the idle moment', async () => {
      const t = setup({ waiting: null, setting: false })
      expect(await t.engine.update('idle')).toBe('fetching')
      t.download('ready')
      await flush()
      expect(t.calls).toEqual(['fetch 1.0.600'])
      t.at(0)
      t.at(120_000)
      expect(t.calls).toEqual(['fetch 1.0.600', 'install release'])
    })

    it('a failed download installs nothing', async () => {
      const t = setup({ waiting: null })
      await t.engine.update('now')
      t.download('error')
      await flush()
      expect(t.calls).toEqual(['fetch 1.0.600'])
    })

    it('says current when nothing newer is out', async () => {
      const t = setup({ waiting: null, newest: null })
      expect(await t.engine.update('now')).toBe('current')
      expect(t.calls).toEqual([])
    })
  })

  it('host.restart restarts after the answer leaves', async () => {
    const t = setup()
    t.engine.restart()
    expect(t.calls).toEqual([])
    await flush()
    expect(t.calls).toEqual(['restart'])
  })
})
