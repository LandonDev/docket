import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { BUILD_HEAP_ENV, BUILD_HEAP_MB, BUILD_ONE_ENV, buildOne, heapRerunArgs, runInTurn, type HeapProcess } from './buildHeap'

const GB = 1024 * 1024 * 1024
const build = (over: Partial<HeapProcess> = {}): HeapProcess => ({
  argv: ['/usr/bin/node', '/repo/node_modules/electron-vite/bin/electron-vite.js', 'build'],
  execArgv: [],
  env: {},
  heapLimit: 4 * GB,
  bun: false,
  ...over
})

describe("the build's heap", () => {
  it('runs a build under the default heap again with the limit, keeping its arguments', () => {
    expect(heapRerunArgs(build({ argv: ['node', '/r/node_modules/.bin/electron-vite', 'build', '--mode', 'production'] }))).toEqual([
      `--max-old-space-size=${BUILD_HEAP_MB}`,
      '/r/node_modules/.bin/electron-vite',
      'build',
      '--mode',
      'production'
    ])
  })

  it("replaces a smaller limit the caller passed and keeps node's other flags", () => {
    expect(heapRerunArgs(build({ execArgv: ['--max-old-space-size=2048', '--enable-source-maps'] }))?.slice(0, 2)).toEqual([
      '--enable-source-maps',
      `--max-old-space-size=${BUILD_HEAP_MB}`
    ])
  })

  it("keeps a caller's larger heap, and gives the parts a process each all the same", () => {
    expect(heapRerunArgs(build({ heapLimit: 12 * GB }))?.[0]).toBe('--max-old-space-size=12288')
  })

  it('leaves a child, bun, dev and anything not electron-vite alone', () => {
    expect(heapRerunArgs(build({ env: { [BUILD_HEAP_ENV]: '8192' } }))).toBeNull()
    expect(heapRerunArgs(build({ bun: true }))).toBeNull()
    expect(heapRerunArgs(build({ argv: ['node', '/r/node_modules/electron-vite/bin/electron-vite.js', 'dev'] }))).toBeNull()
    expect(heapRerunArgs(build({ argv: ['node', '/r/node_modules/vitest/vitest.mjs', 'build'] }))).toBeNull()
  })

  it("leaves the hosted pages to the parent, so they never build beside the renderer's memory", async () => {
    const { hostedPages } = await import('../../electron.vite.config')
    const close = hostedPages().closeBundle as () => unknown
    process.env[BUILD_HEAP_ENV] = String(BUILD_HEAP_MB)
    try {
      expect(close()).toBeUndefined()
    } finally {
      delete process.env[BUILD_HEAP_ENV]
    }
  })

  // Every caller (bun run build, the gate, release-publish.sh, box-update, the Windows build, the proofs) starts
  // electron-vite on this config, so the config itself is loaded as electron-vite's build would.
  it('holds for the config every build loads: a process for each part, then the hosted pages, and their status', async () => {
    const started: { args: string[]; one?: string; heap?: string }[] = []
    const spawned = (_node: string, args: string[], opts: { env: Record<string, string> }): EventEmitter => {
      started.push({ args, one: opts.env[BUILD_ONE_ENV], heap: opts.env[BUILD_HEAP_ENV] })
      const child = new EventEmitter()
      const hosted = args.some((a) => a.endsWith('hosted.vite.config.ts'))
      setImmediate(() => child.emit('exit', hosted ? 3 : 0, null))
      return child
    }
    const real = await vi.importActual<typeof import('node:child_process')>('node:child_process')
    vi.resetModules()
    vi.doMock('node:child_process', () => ({ ...real, spawn: spawned }))
    vi.doMock('child_process', () => ({ ...real, spawn: spawned }))
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
    const before = signals.map((sig) => process.listeners(sig))
    const argv = process.argv
    process.argv = ['node', '/r/node_modules/electron-vite/bin/electron-vite.js', 'build']
    vi.stubEnv(BUILD_HEAP_ENV, undefined)
    vi.stubEnv(BUILD_ONE_ENV, undefined)
    vi.stubEnv('TEMP_CODE_BUILD_PARTS', undefined)
    try {
      const status = new Promise((resolve) => vi.spyOn(process, 'exit').mockImplementation(((code: number) => resolve(code)) as never))
      const config = (await import('../../electron.vite.config')).default as unknown as () => Promise<never>
      void config()
      expect(await status).toBe(3)
    } finally {
      process.argv = argv
      signals.forEach((sig, i) => process.listeners(sig).filter((l) => !before[i].includes(l)).forEach((l) => process.off(sig, l)))
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      vi.doUnmock('node:child_process')
      vi.doUnmock('child_process')
      vi.resetModules()
    }
    expect(started.map((s) => s.one)).toEqual([`main@${process.pid}`, `preload@${process.pid}`, `renderer@${process.pid}`, ''])
    expect(started.slice(0, 3).every((s) => s.args.includes(`--max-old-space-size=${BUILD_HEAP_MB}`) && s.heap)).toBe(true)
  })
})

describe("the build's parts in turn", () => {
  /** Stand-ins for the parts: each a node that runs its code. */
  const run = (codes: Record<string, string>) => {
    const said: string[] = []
    const children: ChildProcess[] = []
    /** How many still ran when each started. */
    const beside: number[] = []
    const ended = (child: ChildProcess): boolean => child.exitCode !== null || child.signalCode !== null
    const steps = Object.entries(codes).map(([name, code]) => ({
      name,
      start: () => {
        beside.push(children.filter((c) => !ended(c)).length)
        const child = spawn(process.execPath, ['-e', code], { stdio: 'ignore' })
        children.push(child)
        return child
      }
    }))
    return { ...runInTurn(steps, (words) => said.push(words)), said, children, beside, ended }
  }

  it('names a part only to the process its parent started: one left in a shell makes no build partial', () => {
    expect(buildOne({ [BUILD_ONE_ENV]: 'main@41' }, 41)).toBe('main')
    expect(buildOne({ [BUILD_ONE_ENV]: 'main@41' }, 1)).toBeNull()
    expect(buildOne({ [BUILD_ONE_ENV]: 'hosted@41' }, 41)).toBeNull()
    expect(buildOne({ [BUILD_ONE_ENV]: '' }, 0)).toBeNull()
    expect(buildOne({}, 41)).toBeNull()
  })

  it('starts each when the one before has ended, never beside it, and says how long each took', async () => {
    const { done, said, beside } = run({ main: 'setTimeout(() => {}, 200)', preload: '', renderer: 'setTimeout(() => {}, 200)', 'hosted pages': '' })
    expect(await done).toBe(0)
    expect(beside).toEqual([0, 0, 0, 0])
    expect(said).toEqual([expect.stringMatching(/^build: main [\d.]+ s, preload [\d.]+ s, renderer [\d.]+ s, hosted pages [\d.]+ s; [\d.]+ s in all$/)])
  })

  it("fails with a part's own status and starts nothing after it", async () => {
    const { done, said, children } = run({ main: '', preload: 'process.exit(6)', renderer: '' })
    expect(await done).toBe(6)
    expect(children.length).toBe(2)
    expect(said).toEqual(['build: preload failed (exit 6)'])
  })

  it('fails when only the last one does, and when one cannot start', async () => {
    expect(await run({ renderer: '', 'hosted pages': 'process.exit(4)' }).done).toBe(4)
    expect(await runInTurn([{ name: 'main', start: () => spawn('/no/such/node') }], () => {}).done).toBe(1)
  })

  it('ends the part that runs, and with a failure, when the caller ends it', async () => {
    const { done, stop, children, ended } = run({ main: 'setInterval(() => {}, 1000)', renderer: '' })
    setTimeout(() => stop('SIGTERM'), 300)
    expect(await done).toBe(1)
    expect(children.length).toBe(1)
    expect(children.every(ended)).toBe(true)
  })

  it('starts nothing more when the part that ran took the signal and still ended well', async () => {
    const { done, stop, children } = run({ main: "process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000)", renderer: '' })
    setTimeout(() => stop('SIGTERM'), 700)
    expect(await done).toBe(1)
    expect(children.length).toBe(1)
  })
})
