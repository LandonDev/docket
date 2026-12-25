import { PassThrough } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BoxChromium, BRIEF_STOP_MS, HEADED_BLOCKED, IDLE_STOP_MS, chromiumArgs, clearHeadedPrefs, findChromium, headedPrefs, mergePrefs, treePids, treeRssMb, withoutPrefs, writeHeadedPrefs } from './chromium'
import type { BoxWindowManager } from './xwm'

const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'm38-chr-'))
  dirs.push(d)
  return d
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })))

/** The browser can exit outside the test runner's timeout. Bound the event wait so finally can stop it. */
async function waitForStop(stopped: Promise<string>): Promise<string> {
  const timer = new AbortController()
  try {
    return await Promise.race([
      stopped,
      delay(10_000, undefined, { signal: timer.signal }).then(() => { throw new Error('Chromium did not report a stop') })
    ])
  } finally {
    timer.abort()
  }
}

describe('the box browser', () => {
  it('finds the newest Playwright Chromium when none is named or on PATH', () => {
    const home = tmp()
    for (const rev of ['1200', '1248']) {
      mkdirSync(join(home, '.cache/ms-playwright', `chromium-${rev}`, 'chrome-linux64'), { recursive: true })
      writeFileSync(join(home, '.cache/ms-playwright', `chromium-${rev}`, 'chrome-linux64', 'chrome'), '')
    }
    expect(findChromium({ HOME: home, PATH: '' })).toBe(join(home, '.cache/ms-playwright/chromium-1248/chrome-linux64/chrome'))
    expect(findChromium({ HOME: home, PATH: '', TEMP_CODE_BOX_CHROMIUM: '/nope' })).toBeNull()
    expect(findChromium({ HOME: tmp(), PATH: '' })).toBeNull()
  })

  it('keeps DevTools on a pipe, its own profile, headless, and the sandbox on', () => {
    const args = chromiumArgs('/p')
    expect(args).toContain('--remote-debugging-pipe')
    expect(args).toContain('--user-data-dir=/p')
    expect(args).toContain('--headless=new')
    expect(args.some((a) => /no-sandbox/.test(a))).toBe(false)
  })

  it('headed, it draws on a display: a covered window keeps painting, nothing offers to restore pages, and the sandbox stays on', () => {
    const args = chromiumArgs('/p', { testing: false })
    expect(args.some((a) => a.startsWith('--headless'))).toBe(false)
    expect(args).toContain('--window-position=0,0')
    expect(args).toContain('--window-size=1280,800')
    expect(args).toContain('--disable-backgrounding-occluded-windows')
    expect(args).toContain('--hide-crash-restore-bubble')
    expect(args).toContain('--remote-debugging-pipe')
    expect(args.some((a) => /no-sandbox/.test(a))).toBe(false)
    // only a Chrome for Testing build gets the switch that hides its bar
    expect(args.some((a) => a.startsWith('--test-type'))).toBe(false)
    expect(chromiumArgs('/p', { testing: true })).toContain('--test-type=gpu')
    expect(chromiumArgs('/p').some((a) => a.startsWith('--test-type'))).toBe(false)
    // it draws at the display's scale; the page still lays out at 1280×800
    expect(args).toContain('--force-device-scale-factor=1')
    expect(chromiumArgs('/p', { testing: false, scale: 2 })).toEqual(expect.arrayContaining(['--force-device-scale-factor=2', '--window-size=1280,800']))
    expect(chromiumArgs('/p').some((a) => a.startsWith('--force-device-scale-factor'))).toBe(false)
  })

  it('headed on a display of twice the pixels, draws at scale 2 and says so; headless, its scale is 1', async () => {
    const fake = fakeBrowser()
    const display = fakeDisplay(false, 2)
    const b = new BoxChromium({ root: tmp(), bin: () => '/bin/chromium', spawn: fake.spawn, video: () => TOOLS, makeDisplay: display.make, manage: async () => ({ close: () => {} }) as unknown as BoxWindowManager, testing: async () => false })
    expect(b.scale).toBe(1)
    await b.endpoint()
    expect(fake.calls[0].args).toContain('--force-device-scale-factor=2')
    expect(b.scale).toBe(2)
    await b.stop()
    expect(b.scale).toBe(1)
  })

  it('headed, the profile saves no password, fills nothing, refuses every prompt and keeps what else it held', () => {
    const prefs = headedPrefs('/box/downloads')
    expect(prefs).toMatchObject({
      credentials_enable_service: false,
      credentials_enable_autosignin: false,
      autofill: { profile_enabled: false, credit_card_enabled: false },
      download: { prompt_for_download: false, default_directory: '/box/downloads' },
      signin: { allowed: false },
      profile: { exit_type: 'Normal', exited_cleanly: true }
    })
    const blocked = (prefs.profile as { default_content_setting_values: Record<string, number> }).default_content_setting_values
    for (const name of ['notifications', 'geolocation', 'media_stream_mic', 'media_stream_camera', 'clipboard']) expect(blocked[name]).toBe(2)
    expect(Object.keys(blocked).sort()).toEqual([...HEADED_BLOCKED].sort())

    // what the profile already holds beside those stays: his sign-ins live in other files, and its own state is kept
    const profile = tmp()
    mkdirSync(join(profile, 'Default'), { recursive: true })
    writeFileSync(
      join(profile, 'Default', 'Preferences'),
      JSON.stringify({ credentials_enable_service: true, profile: { name: 'Person 1', exit_type: 'Crashed', default_content_setting_values: { notifications: 1, cookies: 1 } }, intl: { accept_languages: 'en-US' } })
    )
    writeHeadedPrefs(profile, join(profile, 'downloads'))
    const written = JSON.parse(readFileSync(join(profile, 'Default', 'Preferences'), 'utf8'))
    expect(written.credentials_enable_service).toBe(false)
    expect(written.profile.name).toBe('Person 1')
    expect(written.profile.exit_type).toBe('Normal')
    expect(written.profile.default_content_setting_values).toMatchObject({ notifications: 2, cookies: 1 })
    expect(written.intl).toEqual({ accept_languages: 'en-US' })
    expect(statSync(join(profile, 'Default', 'Preferences')).mode & 0o777).toBe(0o600)
    // a file cut short by a kill is replaced, not a reason to fail
    writeFileSync(join(profile, 'Default', 'Preferences'), '{"credentials_enable_ser')
    writeHeadedPrefs(profile, join(profile, 'downloads'))
    expect(JSON.parse(readFileSync(join(profile, 'Default', 'Preferences'), 'utf8')).credentials_enable_service).toBe(false)
    expect(mergePrefs({ a: { b: 1, c: 2 }, d: [1] }, { a: { b: 9 }, d: [2], e: 3 })).toEqual({ a: { b: 9, c: 2 }, d: [2], e: 3 })
  })

  it('a headless start after a headed one takes back what the headed start wrote, and nothing else', () => {
    const profile = tmp()
    mkdirSync(join(profile, 'Default'), { recursive: true })
    const file = join(profile, 'Default', 'Preferences')
    const own = { profile: { name: 'Person 1', default_content_setting_values: { cookies: 1 } }, intl: { accept_languages: 'en-US' } }
    writeFileSync(file, JSON.stringify(own))
    // a profile no headed start wrote into is left as it is, byte for byte
    clearHeadedPrefs(profile)
    expect(readFileSync(file, 'utf8')).toBe(JSON.stringify(own))
    writeHeadedPrefs(profile, join(profile, 'downloads'))
    expect(JSON.parse(readFileSync(file, 'utf8')).credentials_enable_service).toBe(false)
    clearHeadedPrefs(profile)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(own)
    // once: the next headless start has nothing to take back
    writeFileSync(file, JSON.stringify({ ...own, credentials_enable_service: false }))
    clearHeadedPrefs(profile)
    expect(JSON.parse(readFileSync(file, 'utf8')).credentials_enable_service).toBe(false)
    expect(withoutPrefs({ a: { b: 1, c: 2 }, d: 1, e: { f: 1 } }, { a: { b: 0 }, e: { f: 0 }, g: 0 })).toEqual({ a: { c: 2 }, d: 1 })
  })

  /** A browser that never runs: it answers the version probe, and remembers what it was started with. */
  function fakeBrowser() {
    const calls: { args: string[]; env?: NodeJS.ProcessEnv }[] = []
    const spawn = ((_cmd: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => {
      calls.push({ args, env: options.env })
      const input = new PassThrough()
      const output = new PassThrough()
      input.on('data', (b) => output.write(JSON.stringify({ id: JSON.parse(String(b).slice(0, -1)).id, result: {} }) + '\0'))
      const child = new EventEmitter() as never as { pid: number; exitCode: number | null; signalCode: string | null; kill(): boolean; emit(e: string): void }
      Object.assign(child, { stdio: [null, null, null, input, output], pid: 2 ** 22 - 7, exitCode: null, signalCode: null })
      child.kill = () => {
        child.exitCode = 0
        child.emit('exit')
        return true
      }
      return child
    }) as never
    return { calls, spawn }
  }
  const TOOLS = { engine: '/t/pkg/relay-engine', xorg: '/t/xorg', xclip: '/t/xclip', sys: '/t/sys', viewer: '/t/viewer' }
  const fakeDisplay = (fail = false, scale = 1) => {
    const state = { started: 0, stopped: 0 }
    const pair = { DISPLAY: ':41', XAUTHORITY: '/d/Xauthority' }
    let up = false
    return {
      state,
      make: () => ({
        start: async () => {
          if (fail) throw new Error('no X here')
          state.started++
          up = true
          return pair
        },
        stop: async () => {
          state.stopped++
          up = false
        },
        get env() {
          return up ? pair : null
        },
        scale
      })
    }
  }

  it('with the tools and the setting on, starts headed on its own display and is handed nothing of the host’s', async () => {
    const before = { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY }
    process.env.DISPLAY = ':99'
    process.env.XAUTHORITY = '/run/the-servers-own'
    try {
      const fake = fakeBrowser()
      const display = fakeDisplay()
      const root = tmp()
      // the display is taken in hand before the browser is started on it
      const managed: string[] = []
      let closed = 0
      const wm = { close: () => void closed++ } as unknown as BoxWindowManager
      const manage = async (pair: { DISPLAY: string }): Promise<BoxWindowManager> => (managed.push(`${pair.DISPLAY} with ${fake.calls.length} browsers started`), wm)
      const b = new BoxChromium({ root, bin: () => '/bin/chromium', spawn: fake.spawn, video: () => TOOLS, makeDisplay: display.make, manage, testing: async () => true })
      await b.endpoint()
      expect(managed).toEqual([':41 with 0 browsers started'])
      expect(b.display).toEqual({ DISPLAY: ':41', XAUTHORITY: '/d/Xauthority' })
      expect(b.tools).toBe(TOOLS)
      expect(b.wm).toBe(wm)
      const call = fake.calls[0]
      expect(call.env?.DISPLAY).toBe(':41')
      expect(call.env?.XAUTHORITY).toBe('/d/Xauthority')
      expect(Object.values(call.env ?? {})).not.toContain(':99')
      expect(Object.values(call.env ?? {})).not.toContain('/run/the-servers-own')
      expect(call.args).not.toContain('--headless=new')
      expect(call.args).toContain('--test-type=gpu')
      // the profile was written before the browser read it
      expect(JSON.parse(readFileSync(join(b.profile, 'Default', 'Preferences'), 'utf8')).credentials_enable_service).toBe(false)
      // the display lives exactly as long as the browser
      await b.stop()
      expect(display.state).toEqual({ started: 1, stopped: 1 })
      expect(b.display).toBeNull()
      expect(b.tools).toBeNull()
      expect(b.wm).toBeNull()
      expect(closed).toBe(1)
    } finally {
      for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v)
    }
  })

  it('launches nothing when it is stopped while it asks the binary what it is, and leaves no display behind', async () => {
    const fake = fakeBrowser()
    const display = fakeDisplay()
    const asked = Promise.withResolvers<void>()
    const answer = Promise.withResolvers<boolean>()
    const b = new BoxChromium({ root: tmp(), bin: () => '/bin/chromium', spawn: fake.spawn, video: () => TOOLS, makeDisplay: display.make, manage: async () => ({ close: () => {} }) as unknown as BoxWindowManager, testing: () => { asked.resolve(); return answer.promise } })
    const starting = b.endpoint()
    const failed = expect(starting).rejects.toThrow('stopped as it started')
    try {
      await Promise.race([asked.promise, starting])
    } finally {
      await b.stop()
      answer.resolve(true)
    }
    await failed
    expect(fake.calls).toEqual([])
    expect(display.state).toEqual({ started: 1, stopped: 1 })
  })

  it('without the tools, with the setting off, or when its display will not start or cannot be managed, it starts headless exactly as before', async () => {
    for (const how of ['no tools', 'the display fails', 'the display is not ours to manage'] as const) {
      const fake = fakeBrowser()
      const display = fakeDisplay(how === 'the display fails')
      const logs: string[] = []
      const manage = async (): Promise<BoxWindowManager> => {
        if (how === 'the display is not ours to manage') throw new Error('another client manages the display')
        return { close: () => {} } as unknown as BoxWindowManager
      }
      const b = new BoxChromium({ root: tmp(), bin: () => '/bin/chromium', spawn: fake.spawn, video: () => (how === 'no tools' ? null : TOOLS), makeDisplay: display.make, manage, log: (l) => logs.push(l) })
      await b.endpoint()
      if (how === 'the display is not ours to manage') {
        // a display with no window manager would show whatever the browser raised: it is stopped, never drawn on
        expect(display.state).toEqual({ started: 1, stopped: 1 })
        expect(logs.join('\n')).toContain('its display did not start (another client manages the display); it runs headless')
      }
      expect(b.display, how).toBeNull()
      expect(fake.calls[0].args, how).toEqual(chromiumArgs(b.profile))
      // a headless browser inherits what it always did: no environment is made for it
      expect(fake.calls[0].env, how).toBeUndefined()
      expect(existsSync(join(b.profile, 'Default', 'Preferences')), how).toBe(false)
      if (how === 'the display fails') expect(logs.join('\n')).toContain('its display did not start (no X here); it runs headless')
      await b.stop()
    }
  })

  it('is gone 6 minutes after its last use with no viewer; a viewer or a held step (busy) and each use put the stop off (a fake clock)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    try {
      const MIN = 60_000
      expect(IDLE_STOP_MS).toBe(5 * MIN)
      let busy = false
      const fake = fakeBrowser()
      const b = new BoxChromium({ root: tmp(), bin: () => '/bin/chromium', spawn: fake.spawn, video: () => null, rssMb: () => 100, busy: () => busy, testing: async () => false })
      const stops: string[] = []
      b.onStop((why) => stops.push(why))
      // left alone after one use: up at 4 minutes, gone by 6, once, for idleness
      await b.endpoint()
      await vi.advanceTimersByTimeAsync(4 * MIN)
      expect(b.running).toBe(true)
      await vi.advanceTimersByTimeAsync(2 * MIN)
      expect(b.running).toBe(false)
      expect(stops).toEqual(['idle'])
      // a use at 3 minutes puts it off: up at 7, gone at 9
      await b.endpoint()
      await vi.advanceTimersByTimeAsync(3 * MIN)
      await b.endpoint()
      await vi.advanceTimersByTimeAsync(4 * MIN)
      expect(b.running).toBe(true)
      await vi.advanceTimersByTimeAsync(2 * MIN)
      expect(b.running).toBe(false)
      // a viewer or a held step holds it up for as long as it lasts; once it ends, five more minutes and it is gone
      await b.endpoint()
      busy = true
      await vi.advanceTimersByTimeAsync(45 * MIN)
      expect(b.running).toBe(true)
      busy = false
      await vi.advanceTimersByTimeAsync(6 * MIN)
      expect(b.running).toBe(false)
      expect(stops).toEqual(['idle', 'idle', 'idle'])
      // one start for each use after a stop, never one for a tick of the clock
      expect(fake.calls).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a brief use leaves the browser it started 90 s, never less while something holds it, and any other use puts the five minutes back (a fake clock)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    try {
      const MIN = 60_000
      expect(BRIEF_STOP_MS).toBe(90_000)
      let busy = false
      const b = new BoxChromium({ root: tmp(), bin: () => '/bin/chromium', spawn: fakeBrowser().spawn, video: () => null, rssMb: () => 100, busy: () => busy })
      const brief = async (): Promise<void> => {
        b.touchBriefly()
        await b.endpoint()
        b.touchBriefly()
      }
      /** how long it stays up from now, to the second */
      const left = async (): Promise<number> => {
        let s = 0
        while (b.running && s < 1_000) await vi.advanceTimersByTimeAsync(1_000).then(() => s++)
        return s
      }
      await brief()
      expect(await left()).toBe(90)
      // held for ten minutes, it is not stopped; the hold's end leaves it the brief wait at most
      await brief()
      busy = true
      await vi.advanceTimersByTimeAsync(10 * MIN)
      expect(b.running).toBe(true)
      busy = false
      expect(await left()).toBeLessThanOrEqual(90)
      // another use after it, and a brief use after that one: five minutes from the last
      await brief()
      b.touch()
      await vi.advanceTimersByTimeAsync(MIN)
      await brief()
      expect(await left()).toBe(300)
      // another use that comes while the browser is still starting
      b.touchBriefly()
      const starting = b.endpoint()
      b.touch()
      await starting
      b.touchBriefly()
      expect(await left()).toBe(300)
      // one that something else started
      b.touch()
      await b.endpoint()
      await brief()
      expect(await left()).toBe(300)
    } finally {
      vi.useRealTimers()
    }
  })

  it('adds up a process tree from /proc', async () => {
    const proc = tmp()
    const add = (pid: number, ppid: number, kb: number) => {
      mkdirSync(join(proc, String(pid)))
      writeFileSync(join(proc, String(pid), 'status'), `Name:\tx\nPPid:\t${ppid}\nVmRSS:\t${kb} kB\n`)
    }
    add(10, 1, 1024)
    add(11, 10, 2048)
    add(12, 11, 1024)
    add(13, 1, 99_999)
    expect(await treeRssMb(10, proc)).toBe(4)
  })

  it("counts each process's share of the memory they share, not each process's whole resident set", async () => {
    const proc = tmp()
    // Three renderers mapping the same 600 MB: VmRSS says 600 each, Pss says each holds a third of it.
    const add = (pid: number, ppid: number, rssKb: number, pssKb: number) => {
      mkdirSync(join(proc, String(pid)))
      writeFileSync(join(proc, String(pid), 'status'), `Name:\tx\nPPid:\t${ppid}\nVmRSS:\t${rssKb} kB\n`)
      writeFileSync(join(proc, String(pid), 'smaps_rollup'), `00400000-ffffffff ---p 00000000 00:00 0 [rollup]\nRss:\t${rssKb} kB\nPss:\t${pssKb} kB\n`)
    }
    add(10, 1, 200 * 1024, 100 * 1024)
    for (const pid of [11, 12, 13]) add(pid, 10, 600 * 1024, 200 * 1024)
    expect(await treeRssMb(10, proc)).toBe(700)
  })

  it('reads only its own tree, with no synchronous read: 12 of 1,200 processes', async () => {
    // A box of 1,200 processes; the browser (pid 5000) has 11 under it, three of them started from a launcher thread.
    const tree = new Map<number, number[]>([[5000, [5001, 5002, 5003]], [5001, [5004, 5005, 5006, 5007]], [5004, [5008, 5009, 5010, 5011]]])
    const threads = (pid: number): string[] => (pid === 5000 ? ['5000', '5990', '5991'] : [String(pid)])
    const all = new Set<number>([...Array.from({ length: 1188 }, (_, i) => i + 1), 5000, ...[...tree.values()].flat()])
    const reads: string[] = []
    const files = {
      readdir: async (path: string): Promise<string[]> => {
        reads.push('dir ' + path)
        const task = /^\/proc\/(\d+)\/task$/.exec(path)
        if (task && all.has(Number(task[1]))) return threads(Number(task[1]))
        if (path === '/proc') return [...all].map(String)
        throw new Error('ENOENT ' + path)
      },
      readFile: async (path: string): Promise<string> => {
        reads.push('file ' + path)
        const children = /^\/proc\/(\d+)\/task\/(\d+)\/children$/.exec(path)
        if (children) {
          const [pid, tid] = [Number(children[1]), Number(children[2])]
          const kids = tree.get(pid) ?? []
          // The browser's own thread started one child, its launcher thread the other two.
          if (pid === 5000) return (tid === 5000 ? kids.slice(0, 1) : tid === 5990 ? kids.slice(1) : []).join(' ')
          return kids.join(' ') + (kids.length ? ' ' : '')
        }
        if (/^\/proc\/\d+\/smaps_rollup$/.test(path)) return 'Rss:\t9999 kB\nPss:\t1024 kB\n'
        throw new Error('ENOENT ' + path)
      }
    }
    expect((await treePids(5000, '/proc', files)).sort()).toEqual([5000, 5001, 5002, 5003, 5004, 5005, 5006, 5007, 5008, 5009, 5010, 5011])
    reads.length = 0
    expect(await treeRssMb(5000, '/proc', files)).toBe(12)
    expect(reads.filter((read) => read.endsWith('/smaps_rollup'))).toHaveLength(12)
    // Nothing outside the tree is opened, and the whole of /proc is never listed.
    expect(reads.filter((read) => !/\/proc\/50(0\d|1[01])\//.test(read))).toEqual([])
    expect(reads.length).toBeLessThan(12 * 4)
    const source = readFileSync(join(__dirname, 'chromium.ts'), 'utf8')
    const body = source.slice(source.indexOf('export async function treePids'), source.indexOf('export interface BoxChromiumOptions'))
    expect(body.length).toBeGreaterThan(500)
    expect(body).not.toMatch(/readdirSync|readFileSync|statSync/)
  })

  it('falls back to one pass over the parents where the kernel keeps no children lists', async () => {
    const proc = tmp()
    for (const [pid, ppid] of [[10, 1], [11, 10], [12, 11], [13, 1]] as const) {
      mkdirSync(join(proc, String(pid)))
      writeFileSync(join(proc, String(pid), 'status'), `Name:\tx\nPPid:\t${ppid}\nVmRSS:\t1024 kB\n`)
    }
    expect((await treePids(10, proc)).sort()).toEqual([10, 11, 12])
  })

  const bin = findChromium()
  it.runIf(!!bin && process.platform === 'linux')('starts once, stops when idle, and starts again on use', async () => {
    const root = tmp()
    const b = new BoxChromium({ root, bin: () => bin, idleMs: 300 })
    const stopped = new Promise<string>((resolve) => b.onStop(resolve))
    try {
      const [a, c] = await Promise.all([b.endpoint(), b.endpoint()])
      expect(a).toBe(c)
      expect(existsSync(join(b.profile, 'DevToolsActivePort'))).toBe(false)
      const proc = '/proc/' + b.pid
      const cmd = readFileSync(proc + '/cmdline', 'utf8')
      expect(cmd).toContain('--remote-debugging-pipe')
      expect(cmd).not.toContain('--remote-debugging-port')
      // /proc/net is for the whole network namespace. Match only sockets this Chromium holds.
      const sockets = new Set(readdirSync(proc + '/fd').flatMap((fd) => {
        try { return [readlinkSync(proc + '/fd/' + fd)] } catch { return [] }
      }))
      for (const table of ['tcp', 'tcp6']) {
        const listening = readFileSync(proc + '/net/' + table, 'utf8').trim().split('\n').map((row) => row.trim().split(/\s+/))
        expect(listening.filter((cols) => cols[3] === '0A' && sockets.has('socket:[' + cols[9] + ']'))).toEqual([])
      }
      expect(await waitForStop(stopped)).toBe('idle')
      expect(b.running).toBe(false)
      expect(await b.endpoint()).not.toBe(a)
    } finally {
      await b.stop()
    }
  }, 30_000)

  it.runIf(!!bin && process.platform === 'linux')('never launches after a stop that overtook its start', async () => {
    const b = new BoxChromium({ root: tmp(), bin: () => bin })
    const starting = b.endpoint()
    const stopped = b.stop()
    await expect(starting).rejects.toThrow(/stopped as it started/)
    await stopped
    expect(b.running).toBe(false)
  }, 30_000)

  it.runIf(!!bin && process.platform === 'linux')('is stopped when it passes its memory cap', async () => {
    const b = new BoxChromium({ root: tmp(), bin: () => bin, capMb: 10, rssMb: () => 11, watchMs: 50 })
    const stopped = new Promise<string>((r) => b.onStop(r))
    try {
      await b.endpoint()
      expect(await waitForStop(stopped)).toBe('memory')
    } finally {
      await b.stop()
    }
  }, 30_000)

  it.runIf(!!bin && process.platform === 'linux')('waits out an operation that holds it, up to its ceiling, then stops (P5)', async () => {
    let holding = true
    let mb = 12
    const b = new BoxChromium({ root: tmp(), bin: () => bin, capMb: 10, rssMb: () => mb, watchMs: 50, holding: () => holding })
    const stops: string[] = []
    b.onStop((why) => void stops.push(why))
    try {
      await b.endpoint()
      await new Promise((r) => setTimeout(r, 400))
      expect(stops).toEqual([])
      expect(b.running).toBe(true)
      holding = false
      await new Promise((r) => setTimeout(r, 400))
      expect(stops).toEqual(['memory'])
      // past the ceiling an operation does not hold it
      holding = true
      mb = 16
      await b.endpoint()
      await new Promise((r) => setTimeout(r, 400))
      expect(stops).toEqual(['memory', 'memory'])
    } finally {
      await b.stop()
    }
  }, 30_000)
})
