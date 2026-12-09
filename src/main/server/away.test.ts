import { afterEach, describe, expect, it, vi } from 'vitest'
import { requiredCapability } from '@shared/capabilities'
import { AWAY_DECIDED_SETTING, AWAY_DOUBT_MS, AWAY_MARKS_SETTING, AWAY_SETTING, AWAY_SYNCED_SETTING, AWAY_TALLY_MS, AwayService } from './away'
import { AWAY_APPROVAL_REPLY, AWAY_ON, MAC_AWAY_REFUSAL, MAC_AWAY_REFUSAL_LEGACY, isMacAwayRefusal } from './awayPrompts'

const settingsStore = () => {
  const rows = new Map<string, string>()
  return {
    rows,
    getSetting: (key: string) => rows.get(key) ?? null,
    setSetting: (key: string, value: string | null) => {
      if (value === null) rows.delete(key)
      else rows.set(key, value)
    }
  }
}

const make = (now = () => 1_000) => {
  const settings = settingsStore()
  const away = new AwayService({ ...settings, environmentId: 'env_mac', now })
  return { away, settings }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('AwayService', () => {
  it("a kind another host may have turned off is not on after a boot until a peer's state or his flip here confirms it, and its confirmation is heard as a flip", () => {
    const { away, settings } = make()
    expect(away.confirmed()).toBe(true)
    away.apply({ ...away.get().state, enabled: true, code: true, work: true, at: 2_000, codeAt: 2_000, workAt: 2_000, by: 'env_box' })
    expect(settings.rows.get(AWAY_SYNCED_SETTING)).toBe('1')
    expect(away.on('code')).toBe(true)
    // A boot on the saved "on": nothing is decided from it.
    const booted = new AwayService({ ...settings, environmentId: 'env_mac', now: () => 3_000 })
    expect(booted.confirmed()).toBe(false)
    expect(booted.on('code')).toBe(false)
    const heard: string[][] = []
    booted.onChange((_s, changed) => heard.push([...changed]))
    // The peer still says on (an older stamp): confirmed, and heard as the kinds turning on.
    booted.apply({ ...booted.get().state, at: 1_500, codeAt: 1_500, workAt: 1_500, by: 'env_box' })
    expect(booted.on('code')).toBe(true)
    expect(heard).toEqual([['code', 'work']])
    // His own word on one kind, the same value again, confirms that kind alone.
    const again = new AwayService({ ...settings, environmentId: 'env_mac', now: () => 4_000 })
    again.set({ code: true })
    expect([again.on('code'), again.on('work')]).toEqual([true, false])
  })

  it('an upgrade from a build that kept no mark: a saved "on" is not on until confirmed, whoever wrote it; a later boot reads the marks', () => {
    const settings = settingsStore()
    settings.setSetting(AWAY_SETTING, JSON.stringify({ enabled: true, code: true, work: true, at: 1_000, codeAt: 1_000, workAt: 1_000, by: 'env_box' }))
    expect(new AwayService({ ...settings, environmentId: 'env_mac' }).on('code')).toBe(false)
    // On a later boot, one set here and never synced is current.
    settings.setSetting(AWAY_SETTING, JSON.stringify({ enabled: true, code: true, work: true, at: 1_000, codeAt: 1_000, workAt: 1_000, by: 'env_mac' }))
    expect(new AwayService({ ...settings, environmentId: 'env_mac' }).on('code')).toBe(true)
  })

  it('a linked host\'s first boot on the build: its own saved "on" waits; the peer\'s newer off is taken; his press here confirms (R3-S2)', () => {
    const settings = settingsStore()
    // He turned Code on from the box on the old build; it stamped itself.
    settings.setSetting(AWAY_SETTING, JSON.stringify({ enabled: false, code: true, work: false, at: 1_000, codeAt: 1_000, workAt: 1_000, by: 'env_box' }))
    const box = new AwayService({ ...settings, environmentId: 'env_box' })
    expect(box.on('code')).toBe(false)
    // The Mac's newer off, made while the box was down, reaches it: off, and current.
    box.apply({ enabled: false, code: false, work: false, at: 2_000, codeAt: 2_000, workAt: 2_000, by: 'env_mac' })
    expect([box.on('code'), box.confirmed()]).toEqual([false, true])
    // Another first boot with the same saved on, and no peer: his own press confirms it.
    const alone = settingsStore()
    alone.setSetting(AWAY_SETTING, JSON.stringify({ enabled: false, code: true, work: false, at: 1_000, codeAt: 1_000, workAt: 1_000, by: 'env_box' }))
    const solo = new AwayService({ ...alone, environmentId: 'env_box' })
    expect(solo.on('code')).toBe(false)
    solo.set({ code: true })
    expect(solo.on('code')).toBe(true)
  })

  it('each kind is judged by its own writer: the Mac\'s Code on is not the box\'s after the box changed Work, in either order (R4-S2)', async () => {
    vi.useFakeTimers()
    // He turned Code on at the Mac, the box took it; later he turned Work off at the box, so the state's one `by`
    // is the box. The box restarts with the Mac out of reach: Code's on was the Mac's word and stays in doubt for
    // as long as the Mac says nothing (he may have turned it off there); two minutes do not make it the box's own.
    const store = settingsStore()
    store.setSetting(AWAY_MARKS_SETTING, '1')
    store.setSetting(AWAY_SYNCED_SETTING, '1')
    const live = new AwayService({ ...store, environmentId: 'env_box', now: () => 5_000 })
    live.apply({ enabled: false, code: true, work: true, at: 1_000, codeAt: 1_000, workAt: 1_000, by: 'env_mac' })
    live.set({ work: false })
    live.dispose()
    const saved = JSON.parse(store.getSetting(AWAY_SETTING)!)
    expect(saved).toMatchObject({ code: true, work: false, by: 'env_box', codeBy: 'env_mac', workBy: 'env_box' })
    const box = new AwayService({ ...store, environmentId: 'env_box' })
    expect(box.on('code')).toBe(false)
    await vi.advanceTimersByTimeAsync(AWAY_DOUBT_MS * 2)
    expect(box.on('code')).toBe(false)
    // The Mac's newer off settles it; had it said nothing new, its sync would have confirmed the on.
    box.apply({ enabled: false, code: false, work: false, at: 6_000, codeAt: 6_000, workAt: 1_000, by: 'env_mac', codeBy: 'env_mac', workBy: 'env_mac' })
    expect(box.on('code')).toBe(false)
    box.dispose()
    // The other order, the night case: Code on written at the box, then a newer Work change from the Mac, so the
    // state's one `by` is the Mac. The box is deployed while the Mac sleeps: Code's on is the box's own and stands
    // after the doubt, where one writer for both left every question waiting until morning.
    const night = settingsStore()
    night.setSetting(AWAY_MARKS_SETTING, '1')
    night.setSetting(AWAY_SYNCED_SETTING, '1')
    const before = new AwayService({ ...night, environmentId: 'env_box', now: () => 1_000 })
    before.set({ code: true })
    before.apply({ enabled: false, code: false, work: true, at: 2_000, codeAt: 0, workAt: 2_000, by: 'env_mac', codeBy: 'env_mac', workBy: 'env_mac' })
    before.dispose()
    expect(JSON.parse(night.getSetting(AWAY_SETTING)!)).toMatchObject({ code: true, work: true, by: 'env_mac', codeBy: 'env_box', workBy: 'env_mac' })
    const boot = new AwayService({ ...night, environmentId: 'env_box' })
    expect(boot.on('code')).toBe(false)
    expect(boot.on('work')).toBe(false)
    await vi.advanceTimersByTimeAsync(AWAY_DOUBT_MS)
    expect(boot.on('code')).toBe(true)
    // Work's on was the Mac's word: it waits for the Mac.
    expect(boot.on('work')).toBe(false)
    boot.dispose()
    // A state saved before each kind kept a writer: the one `by` stands for both.
    const old = settingsStore()
    old.setSetting(AWAY_MARKS_SETTING, '1')
    old.setSetting(AWAY_SETTING, JSON.stringify({ enabled: true, code: true, work: true, at: 1_000, codeAt: 1_000, workAt: 1_000, by: 'env_box' }))
    const alone = new AwayService({ ...old, environmentId: 'env_box' })
    expect(alone.on('code') && alone.on('work')).toBe(true)
    alone.dispose()
    vi.useRealTimers()
  })

  it('a saved on this host wrote, on a linked host: a peer\'s sync inside the doubt wins; with none, it stands after AWAY_DOUBT_MS; with no linked peer, at once', async () => {
    vi.useFakeTimers()
    const ownOn = JSON.stringify({ enabled: false, code: true, work: false, at: 1_000, codeAt: 1_000, workAt: 1_000, by: 'env_box' })
    // Linked (a peer has synced here), and the peer's newer off arrives in seconds: off.
    const linked = settingsStore()
    linked.setSetting(AWAY_SETTING, ownOn)
    linked.setSetting(AWAY_MARKS_SETTING, '1')
    linked.setSetting(AWAY_SYNCED_SETTING, '1')
    const box = new AwayService({ ...linked, environmentId: 'env_box' })
    expect(box.on('code')).toBe(false)
    await vi.advanceTimersByTimeAsync(5_000)
    box.apply({ enabled: false, code: false, work: false, at: 2_000, codeAt: 2_000, workAt: 2_000, by: 'env_mac' })
    await vi.advanceTimersByTimeAsync(AWAY_DOUBT_MS)
    expect(box.on('code')).toBe(false)
    box.dispose()
    // Linked, and no sync comes (his Mac asleep while a batch deployed the box): the saved on stands after the doubt, heard as a flip.
    const asleep = settingsStore()
    asleep.setSetting(AWAY_SETTING, ownOn)
    asleep.setSetting(AWAY_MARKS_SETTING, '1')
    asleep.setSetting(AWAY_SYNCED_SETTING, '1')
    const night = new AwayService({ ...asleep, environmentId: 'env_box' })
    const heard: string[][] = []
    night.onChange((_s, changed) => heard.push([...changed]))
    expect(night.on('code')).toBe(false)
    await vi.advanceTimersByTimeAsync(AWAY_DOUBT_MS - 1)
    expect(night.on('code')).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(night.on('code')).toBe(true)
    expect(heard).toEqual([['code']])
    night.dispose()
    // No linked peer ever (the marks kept, nothing synced): the saved on stands at once.
    const alone = settingsStore()
    alone.setSetting(AWAY_SETTING, ownOn)
    alone.setSetting(AWAY_MARKS_SETTING, '1')
    expect(new AwayService({ ...alone, environmentId: 'env_box' }).on('code')).toBe(true)
    // Written by another host: no doubt that ends by itself.
    const other = settingsStore()
    other.setSetting(AWAY_SETTING, ownOn)
    other.setSetting(AWAY_MARKS_SETTING, '1')
    const mac = new AwayService({ ...other, environmentId: 'env_mac' })
    await vi.advanceTimersByTimeAsync(AWAY_DOUBT_MS * 2)
    expect(mac.on('code')).toBe(false)
    mac.dispose()
  })

  it('starts off and stamps a flip with the time and this host', () => {
    let t = 5_000
    const { away, settings } = make(() => t)
    expect(away.get().state).toMatchObject({ enabled: false, code: false, work: false, at: 0, by: '' })
    expect(away.set({ enabled: true })).toMatchObject({ enabled: true, code: true, work: true, at: 5_000, by: 'env_mac' })
    expect(JSON.parse(settings.rows.get(AWAY_SETTING)!)).toMatchObject({ enabled: true, code: true, work: true, at: 5_000, by: 'env_mac' })
    t = 6_000
    // A flip to the value it already has changes nothing, not even the stamp.
    expect(away.set({ enabled: true }).at).toBe(5_000)
  })

  it('reads the state back from the settings table', () => {
    const settings = settingsStore()
    settings.setSetting(AWAY_SETTING, JSON.stringify({ enabled: true, at: 9, by: 'env_box' }))
    const away = new AwayService({ ...settings, environmentId: 'env_mac' })
    expect(away.kinds()).toEqual({ code: true, work: true })
    expect(away.get().state.by).toBe('env_box')
  })

  it('applies a peer state only when it is newer', () => {
    const { away } = make(() => 2_000)
    away.set({ enabled: true })
    expect(away.apply({ enabled: false, at: 1_500, by: 'env_box' })).toBe(false)
    expect(away.kinds()).toEqual({ code: true, work: true })
    expect(away.apply({ enabled: false, at: 2_000, by: 'env_box' })).toBe(false)
    expect(away.kinds()).toEqual({ code: true, work: true })
    expect(away.apply({ enabled: false, at: 2_500, by: 'env_box' })).toBe(true)
    expect(away.get().state).toMatchObject({ enabled: false, code: false, work: false, at: 2_500, by: 'env_box' })
  })

  it('takes a newer stamp of the same value without telling anyone', () => {
    const { away } = make(() => 2_000)
    away.set({ enabled: true })
    const heard = vi.fn()
    away.onChange(heard)
    expect(away.apply({ enabled: true, at: 3_000, by: 'env_box' })).toBe(false)
    expect(away.get().state.at).toBe(3_000)
    expect(heard).not.toHaveBeenCalled()
  })

  it('tells its listeners on every change of the state', () => {
    let t = 1_000
    const { away } = make(() => t)
    const heard = vi.fn()
    away.onChange(heard)
    away.set({ enabled: true })
    t = 2_000
    away.set({ enabled: false })
    away.set({ enabled: false })
    expect(heard).toHaveBeenCalledTimes(2)
    expect(heard.mock.calls[0][0].state.enabled).toBe(true)
    expect(heard.mock.calls[0][1]).toEqual(['code', 'work'])
    expect(heard.mock.calls[1][0].state.enabled).toBe(false)
  })

  it('writes the tally a second after its counts and pushes it', () => {
    vi.useFakeTimers()
    const { away, settings } = make()
    away.set({ enabled: true })
    const heard = vi.fn()
    away.onChange(heard)
    away.count('a')
    away.count('a')
    away.count('b')
    expect(away.get().decided.threads).toEqual([
      { sessionId: 'a', count: 2 },
      { sessionId: 'b', count: 1 }
    ])
    expect(JSON.parse(settings.rows.get(AWAY_DECIDED_SETTING)!).threads).toEqual([])
    expect(heard).not.toHaveBeenCalled()
    vi.advanceTimersByTime(AWAY_TALLY_MS)
    expect(JSON.parse(settings.rows.get(AWAY_DECIDED_SETTING)!).threads).toHaveLength(2)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(heard.mock.calls[0][1]).toEqual([])
  })

  it('starts a new tally when away turns on and keeps it when it turns off', () => {
    let t = 1_000
    const { away } = make(() => t)
    away.set({ enabled: true })
    away.count('a')
    t = 2_000
    away.set({ enabled: false })
    expect(away.get().decided.threads).toEqual([{ sessionId: 'a', count: 1 }])
    t = 3_000
    away.set({ enabled: true })
    expect(away.get().decided).toEqual({ since: 3_000, threads: [] })
  })

  it('holds the four states: none, Code only, Work only, both', () => {
    let t = 1_000
    const { away } = make(() => t)
    expect(away.kinds()).toEqual({ code: false, work: false })
    t = 2_000
    expect(away.set({ code: true })).toMatchObject({ enabled: false, code: true, work: false })
    expect([away.on('code'), away.on('work')]).toEqual([true, false])
    t = 3_000
    expect(away.set({ code: false, work: true })).toMatchObject({ enabled: false, code: false, work: true })
    expect([away.on('code'), away.on('work')]).toEqual([false, true])
    t = 4_000
    // `enabled` is what an old reader sees: true only once both kinds are away.
    expect(away.set({ code: true })).toMatchObject({ enabled: true, code: true, work: true })
  })

  it('flips one kind and leaves the other, telling only the kind that changed', () => {
    const { away } = make()
    const heard = vi.fn()
    away.onChange(heard)
    away.set({ work: true })
    expect(heard.mock.calls[0][1]).toEqual(['work'])
    away.set({ code: true, work: true })
    expect(heard.mock.calls[1][1]).toEqual(['code'])
    // The same kinds again: nothing changes, nobody hears.
    away.set({ code: true })
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it("an old client's set true sets both, false clears both", () => {
    const { away } = make()
    away.set({ work: true })
    expect(away.set({ enabled: true })).toMatchObject({ enabled: true, code: true, work: true })
    expect(away.set({ enabled: false })).toMatchObject({ enabled: false, code: false, work: false })
  })

  it("an old client's get reads away only while both kinds are", () => {
    const { away } = make()
    away.set({ code: true })
    expect(away.get().state.enabled).toBe(false)
    away.set({ work: true })
    expect(away.get().state.enabled).toBe(true)
  })

  it('a flip that names a kind ignores `enabled`: a window that missed a flip never sets the other kind back', () => {
    const { away } = make()
    away.set({ code: true, work: true })
    // Another window turned Work off; this one still saw both on and turns Code off, sending its stale "both".
    away.set({ work: false })
    expect(away.set({ enabled: true, code: true })).toMatchObject({ code: true, work: false })
    expect(away.set({ enabled: false, code: false })).toMatchObject({ code: false, work: false })
  })

  it('migrates a row an older build wrote: on is both kinds, off is neither', () => {
    const on = settingsStore()
    on.setSetting(AWAY_SETTING, JSON.stringify({ enabled: true, at: 9, by: 'env_box' }))
    expect(new AwayService({ ...on, environmentId: 'env_mac' }).kinds()).toEqual({ code: true, work: true })
    const off = settingsStore()
    off.setSetting(AWAY_SETTING, JSON.stringify({ enabled: false, at: 9, by: 'env_box' }))
    expect(new AwayService({ ...off, environmentId: 'env_mac' }).kinds()).toEqual({ code: false, work: false })
  })

  it("takes an older peer's state as both kinds, and gives one `enabled` as both", () => {
    const { away } = make(() => 1_000)
    away.set({ code: true })
    expect(away.apply({ enabled: true, at: 2_000, by: 'env_box' })).toBe(true)
    expect(away.kinds()).toEqual({ code: true, work: true })
    expect(away.apply({ enabled: false, at: 3_000, by: 'env_box' })).toBe(true)
    expect(away.kinds()).toEqual({ code: false, work: false })
    // A newer peer's Work-only state stays Work only.
    expect(away.apply({ enabled: false, code: false, work: true, at: 4_000, by: 'env_box' })).toBe(true)
    expect(away.kinds()).toEqual({ code: false, work: true })
  })

  it('keeps one stretch while any kind is away', () => {
    let t = 1_000
    const { away } = make(() => t)
    away.set({ code: true })
    away.count('a')
    t = 2_000
    away.set({ work: true })
    away.set({ code: false })
    expect(away.get().decided).toEqual({ since: 1_000, threads: [{ sessionId: 'a', count: 1 }] })
    t = 3_000
    away.set({ work: false })
    away.set({ code: true })
    expect(away.get().decided).toEqual({ since: 3_000, threads: [] })
  })

  it('flushes a pending tally on dispose', () => {
    vi.useFakeTimers()
    const { away, settings } = make()
    away.set({ enabled: true })
    away.count('a')
    away.dispose()
    expect(JSON.parse(settings.rows.get(AWAY_DECIDED_SETTING)!).threads).toEqual([{ sessionId: 'a', count: 1 }])
  })
})

describe('away capabilities', () => {
  it('reads with read, flips with approve, applies a peer state with admin', () => {
    expect(requiredCapability({ method: 'away.get' })).toBe('read')
    expect(requiredCapability({ method: 'away.set', params: { enabled: true } })).toBe('approve')
    expect(requiredCapability({ method: 'away.apply', params: { state: { enabled: true, at: 1, by: 'x' } } })).toBe('admin')
  })
})

describe('what the thread hears', () => {
  it('says approvals are allowed while away, names pay and subscribe as the one denial and the code card as the one wait', () => {
    expect(AWAY_ON).toContain('is allowed, and each one is recorded')
    expect(AWAY_ON).toContain('a computer act flagged pay or subscribe is denied')
    // Away never answers a sign-in code's card (computer/codeAsk.ts): the thread is told to finish around it
    expect(AWAY_ON).toContain('a sign-in code asked on a card (computer_act with code) waits for them')
    expect(AWAY_ON).not.toContain('are denied while they are away')
    expect(AWAY_APPROVAL_REPLY).toContain('spends money')
  })

  it('knows a Mac refusal of either build', () => {
    expect(isMacAwayRefusal(MAC_AWAY_REFUSAL)).toBe(true)
    expect(isMacAwayRefusal(`mac.run: ${MAC_AWAY_REFUSAL_LEGACY}`)).toBe(true)
    expect(isMacAwayRefusal('refused: the thread is paused')).toBe(false)
  })
})
