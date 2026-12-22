import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { getPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { NICE_LEVEL } from '@shared/bashMarks'
import { spawn } from 'node:child_process'
import { runTool } from './work/formats/tools'
import { cleanCommand, CLOSE_FDS, closeFdsPrefix, DEFAULT_OOM, JOIN_JOBS, jobsMemory, spawnClean, LOWERED, lowerCommand, lowerPrefix, placeLowered, setupCgroupSplit, spawnLowered, SPLIT, stdioCount, type LoweredKind } from './childPriority'

const NICE = ['nice', '-n', String(NICE_LEVEL)]
const CLOSE = closeFdsPrefix(3)
const KEEP_ALL = { keepFds: false } as const
const IO: Record<LoweredKind, string[]> = {
  harness: ['/usr/bin/ionice', '-c', '2', '-n', '7'],
  mcp: ['/usr/bin/ionice', '-c', '2', '-n', '7'],
  job: ['/usr/bin/ionice', '-c', '3'],
  devServer: ['/usr/bin/ionice', '-c', '2', '-n', '7'],
  vm: ['/usr/bin/ionice', '-c', '2', '-n', '7'],
  tool: ['/usr/bin/ionice', '-c', '2', '-n', '7'],
  browser: ['/usr/bin/ionice', '-c', '2', '-n', '7'],
  terminal: ['/usr/bin/ionice', '-c', '2', '-n', '7']
}

describe('the prefix each lowered kind starts under', () => {
  it.each(LOWERED)('%s: ionice then nice on Linux, nice alone without ionice or on the Mac, nothing on Windows', (kind) => {
    expect(lowerPrefix(kind, 'linux', true, KEEP_ALL)).toEqual([...IO[kind], ...NICE])
    expect(lowerPrefix(kind, 'linux', false, KEEP_ALL)).toEqual(NICE)
    expect(lowerPrefix(kind, 'linux', true)).toEqual([...CLOSE, ...IO[kind], ...NICE])
    expect(lowerPrefix(kind, 'darwin')).toEqual(NICE)
    expect(lowerPrefix(kind, 'win32')).toEqual([])
  })

  it('puts the command after the prefix, and leaves it whole on Windows', () => {
    expect(lowerCommand('harness', '/bin/claude', ['-p'], 'darwin')).toEqual({ file: 'nice', args: ['-n', String(NICE_LEVEL), '/bin/claude', '-p'], placed: false })
    expect(lowerCommand('harness', 'claude.exe', ['-p'], 'win32')).toEqual({ file: 'claude.exe', args: ['-p'], placed: false })
  })

  it('pins a child to its CPUs with taskset before the prefix, on Linux alone', () => {
    expect(lowerPrefix('browser', 'linux', true, { cpus: '26-31' })).toEqual([...CLOSE, '/usr/bin/taskset', '-c', '26-31', ...IO.browser, ...NICE])
    expect(lowerPrefix('browser', 'linux', false, { cpus: '26-31', keepFds: false })).toEqual(['/usr/bin/taskset', '-c', '26-31', ...NICE])
    expect(lowerPrefix('browser', 'darwin', false, { cpus: '26-31' })).toEqual(NICE)
    expect(lowerPrefix('browser', 'win32', false, { cpus: '26-31' })).toEqual([])
    expect(lowerCommand('browser', '/tools/relay-engine', ['--fps', '60'], 'linux', { cpus: '26-31', keepFds: false })).toEqual({
      file: '/usr/bin/taskset',
      args: ['-c', '26-31', ...(process.platform === 'linux' && existsSync('/usr/bin/ionice') ? IO.browser : []), ...NICE, '/tools/relay-engine', '--fps', '60'],
      placed: false
    })
    // no list: the argv of today
    expect(lowerPrefix('browser', 'linux', true, {})).toEqual([...CLOSE, ...IO.browser, ...NICE])
  })

  it('closes inherited descriptors first on Linux, keeping those a spawn hands on', () => {
    expect(lowerPrefix('harness', 'linux', false, { keepFds: 4 })).toEqual([...closeFdsPrefix(4), ...NICE])
    expect(lowerPrefix('harness', 'darwin', false, { keepFds: 4 })).toEqual(NICE)
    expect(stdioCount('pipe')).toBe(3)
    expect(stdioCount(['ignore', 'pipe', 'pipe'])).toBe(3)
    expect(stdioCount(['ignore', 'pipe', 'pipe', 'pipe'])).toBe(4)
    expect(stdioCount(undefined)).toBe(3)
  })
})

/** Which of the probe's descriptors are open in a command started under `prefix`, from a parent that left 9 and 12 open. */
async function openProbes(prefix: string[], probes = [3, 9, 12]): Promise<number[]> {
  const check = `for f in ${probes.join(' ')}; do [ -e /proc/self/fd/$f ] && echo $f; done; true`
  const child = spawn('/bin/bash', ['-c', 'exec 9</dev/null 12</dev/null 3</dev/null; exec "$@"', 'parent', ...prefix, '/bin/sh', '-c', check], { stdio: ['ignore', 'pipe', 'inherit'] })
  let out = ''
  child.stdout.on('data', (d: Buffer) => (out += d.toString()))
  await new Promise((resolve) => child.once('close', resolve))
  return out.split('\n').filter(Boolean).map(Number)
}

describe.runIf(process.platform === 'linux')('the descriptor closer (Linux)', () => {
  it('a child of a leaky parent keeps every descriptor without it', async () => {
    expect(await openProbes([])).toEqual([3, 9, 12])
  })

  it('closes everything from 3 up', async () => {
    expect(await openProbes(closeFdsPrefix(3))).toEqual([])
    expect(await openProbes(lowerPrefix('harness'))).toEqual([])
  })

  it('keeps what a spawn hands on below its stdio count', async () => {
    expect(await openProbes(closeFdsPrefix(4))).toEqual([3])
  })
})

/** Every site the host lowers, and the kind it lowers by: a site that stops calling the module fails here. */
const SITES: [file: string, kind: LoweredKind][] = [
  ['src/main/server/drivers/claudeWarm.ts', 'harness'],
  ['src/main/server/drivers/codex.ts', 'harness'],
  ['src/main/server/drivers/cursor.ts', 'harness'],
  ['src/main/server/drivers/harness/child.ts', 'harness'],
  ['src/main/server/drivers/harness/museHost.ts', 'harness'],
  ['src/main/server/addons/downstream.ts', 'mcp'],
  ['src/main/server/gateRun.ts', 'job'],
  ['src/main/server/hostJobs.ts', 'job'],
  ['src/main/server/batch.ts', 'job'],
  ['src/main/server/build.ts', 'job'],
  ['src/main/server/lsp.ts', 'job'],
  ['src/main/server/remote/macRunner.ts', 'job'],
  ['src/main/server/remote/macJobs.ts', 'job'],
  ['src/main/server/devRuns.ts', 'devServer'],
  ['src/main/server/work/winvm/machine/daemons.ts', 'vm'],
  ['src/main/server/work/slides/resident.ts', 'tool'],
  ['src/main/server/work/slides/deckResident.ts', 'tool'],
  ['src/main/server/work/sheets/fullEditor/docservice.ts', 'tool'],
  ['src/main/server/work/meetings/pipeline.ts', 'tool'],
  ['src/main/server/browser/box/display.ts', 'browser'],
  ['src/main/server/browser/box/chromium.ts', 'browser'],
  ['src/main/server/browser/box/engine.ts', 'browser'],
  ['src/main/pty.ts', 'terminal']
]

describe('the lowered sites', () => {
  it.each(SITES)('%s starts its child through the module as %s', (file, kind) => {
    expect(readFileSync(file, 'utf8')).toMatch(new RegExp(`(spawnLowered|lowerCommand)\\('${kind}'`))
  })

  it('covers every kind', () => {
    expect(new Set(SITES.map(([, kind]) => kind))).toEqual(new Set(LOWERED))
  })

  it('holds every harness driver: one that starts a process lowers it', () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [join(dir, e.name)] : []))
    const spawning = walk('src/main/server/drivers').filter((f) => {
      const text = readFileSync(f, 'utf8')
      return /import \{[^}]*\bspawn\b[^}]*\} from 'node:child_process'/.test(text) || /spawnMspConnection\(/.test(text)
    })
    expect(spawning.length).toBeGreaterThan(0)
    for (const f of spawning) expect(readFileSync(f, 'utf8'), f).toMatch(/(spawnLowered|lowerCommand)\('harness'/)
  })
})

describe('the cgroup split', () => {
  let dir: string
  const SERVICE = '/agents.slice/temp-code.service'

  /** A cgroup mount shaped like the box's, the server in `<service>/server` when delegated. */
  function mount(selfPath: string): { root: string; self: string; service: string } {
    dir = mkdtempSync(join(tmpdir(), 'tc-cgroup-'))
    const root = join(dir, 'cgroup')
    const service = join(root, SERVICE)
    mkdirSync(join(service, 'server'), { recursive: true })
    writeFileSync(join(service, 'cgroup.controllers'), 'cpu io memory pids\n')
    writeFileSync(join(service, 'cgroup.subtree_control'), '')
    const self = join(dir, 'self-cgroup')
    writeFileSync(self, `0::${selfPath}\n`)
    return { root, self, service }
  }
  /** A /proc with the host's OOM score, and one child's. */
  function procWith(hostOom: string, child = 4242): string {
    const proc = join(dir, 'proc')
    mkdirSync(join(proc, 'self'), { recursive: true })
    mkdirSync(join(proc, String(child)), { recursive: true })
    writeFileSync(join(proc, 'self', 'oom_score_adj'), `${hostOom}\n`)
    writeFileSync(join(proc, String(child), 'oom_score_adj'), `${hostOom}\n`)
    return proc
  }
  const GiB = 1024 ** 3
  const files = (d: string): string[] => (existsSync(d) ? readdirSync(d, { recursive: true }).map(String).sort() : [])

  afterEach(() => {
    setupCgroupSplit({ platform: 'darwin' })
    rmSync(dir, { recursive: true, force: true })
  })

  it('delegated: enables the controllers, makes jobs, weighs the two, and moves a lowered child', () => {
    const { root, self, service } = mount(`${SERVICE}/server`)
    // The slice's cap, as the box has it: the jobs' cap and throttle come from it.
    writeFileSync(join(root, 'agents.slice', 'memory.max'), `${100 * GiB}\n`)
    writeFileSync(join(service, 'memory.max'), 'max\n')
    const procs = setupCgroupSplit({ root, self, proc: procWith('0'), totalmem: 123 * GiB, platform: 'linux', log: () => {} })
    expect(procs).toBe(join(service, 'jobs', 'cgroup.procs'))
    expect(readFileSync(join(service, 'cgroup.subtree_control'), 'utf8')).toBe('+cpu +memory +io')
    const read = (group: string): Record<string, string> => Object.fromEntries(readdirSync(join(service, group)).map((f) => [f, readFileSync(join(service, group, f), 'utf8')]))
    // The host's group: weight and a floor, and no throttle or cap of its own.
    expect(read('server')).toEqual({ 'cpu.weight': '1000', 'io.weight': '1000', 'memory.min': String(2 * GiB), 'memory.low': String(4 * GiB) })
    // The jobs' group: the throttle and the cap, 16 and 8 GiB under the slice's 100.
    expect(read('jobs')).toEqual({ 'cpu.weight': '100', 'io.weight': '100', 'memory.high': String(84 * GiB), 'memory.max': String(92 * GiB) })
    placeLowered(4242)
    expect(readFileSync(procs!, 'utf8')).toBe('4242')
  })

  it("the jobs' throttle and cap: the reserve twice and once under the cap, an eighth of a small cap", () => {
    expect(SPLIT.reserve).toBe(8 * GiB)
    expect(jobsMemory(100 * GiB)).toEqual({ high: 84 * GiB, max: 92 * GiB })
    expect(jobsMemory(64 * GiB)).toEqual({ high: 48 * GiB, max: 56 * GiB })
    expect(jobsMemory(16 * GiB)).toEqual({ high: 12 * GiB, max: 14 * GiB })
  })

  it('with no cap above the service the machine\'s memory is the cap, and the tightest cap wins', () => {
    const { root, self, service } = mount(`${SERVICE}/server`)
    setupCgroupSplit({ root, self, proc: procWith('0'), totalmem: 32 * GiB, platform: 'linux', log: () => {} })
    expect(readFileSync(join(service, 'jobs', 'memory.max'), 'utf8')).toBe(String(28 * GiB))
    writeFileSync(join(root, 'agents.slice', 'memory.max'), `${100 * GiB}\n`)
    writeFileSync(join(service, 'memory.max'), `${80 * GiB}\n`)
    setupCgroupSplit({ root, self, proc: procWith('0'), totalmem: 123 * GiB, platform: 'linux', log: () => {} })
    expect(readFileSync(join(service, 'jobs', 'memory.high'), 'utf8')).toBe(String(64 * GiB))
    expect(readFileSync(join(service, 'jobs', 'memory.max'), 'utf8')).toBe(String(72 * GiB))
  })

  it('a lowered child joins the jobs group by itself, before its command: the host writes no pid', () => {
    const { root, self, service } = mount(`${SERVICE}/server`)
    const procs = setupCgroupSplit({ root, self, proc: procWith('0'), totalmem: 32 * GiB, platform: 'linux', log: () => {} })!
    expect(lowerPrefix('job', 'linux', false)).toEqual(['/bin/bash', '-c', JOIN_JOBS + CLOSE_FDS, 'tc-close', procs, '3', ...NICE])
    expect(lowerPrefix('job', 'linux', false, KEEP_ALL)).toEqual(['/bin/bash', '-c', `${JOIN_JOBS}exec "$@"`, 'tc-close', procs, ...NICE])
    expect(lowerCommand('job', '/bin/true', [], 'linux').placed).toBe(true)
    // A `shell: true` line takes no script: the host places that child by pid.
    expect(lowerPrefix('job', 'linux', false, { script: false, keepFds: false })).toEqual(NICE)
    expect(lowerCommand('job', '/bin/true', [], 'linux', { script: false }).placed).toBe(false)
    expect(lowerCommand('job', '/bin/true', [], 'darwin').placed).toBe(false)
    expect(lowerCommand('job', 'cmd.exe', [], 'win32')).toEqual({ file: 'cmd.exe', args: [], placed: false })
    expect(existsSync(join(service, 'jobs', 'cgroup.procs'))).toBe(false)
  })

  it.runIf(process.platform === 'linux')('a real child under the prefix writes itself into the group file and its own children are born after', async () => {
    const { root, self, service } = mount(`${SERVICE}/server`)
    const procs = setupCgroupSplit({ root, self, proc: procWith('0'), totalmem: 32 * GiB, platform: 'linux', log: () => {} })!
    const child = spawnLowered('job')('/bin/sh', ['-c', `cat "${procs}"`], { stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    child.stdout!.on('data', (d: Buffer) => (out += d))
    await new Promise((r) => child.on('close', r))
    // On a real mount the kernel reads `0` as the writer; here it is the file's text, seen by the command the script execs.
    expect(out.trim()).toBe('0')
    // With no group to join (a path that is gone) the child still runs.
    rmSync(join(service, 'jobs'), { recursive: true })
    const lone = spawnLowered('job')('/bin/sh', ['-c', 'echo ran'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    let err = ''
    lone.stdout!.on('data', (d: Buffer) => (said += d))
    lone.stderr!.on('data', (d: Buffer) => (err += d))
    await new Promise((r) => lone.on('close', r))
    expect([said.trim(), err]).toEqual(['ran', ''])
  })

  it.runIf(process.platform === 'linux')('a child at the host\'s own priority (a language server, a sign-in, a title) joins the jobs group and takes the default OOM score too', async () => {
    const { root, self } = mount(`${SERVICE}/server`)
    const procs = setupCgroupSplit({ root, self, proc: procWith('-500'), totalmem: 32 * GiB, platform: 'linux', log: () => {} })!
    // The script alone: no nice, no ionice.
    expect(cleanCommand('/bin/true', ['x'])).toEqual({ file: '/bin/bash', args: ['-c', JOIN_JOBS + DEFAULT_OOM + CLOSE_FDS, 'tc-close', procs, '3', '/bin/true', 'x'], placed: true })
    expect(cleanCommand('/bin/true', [], { stdio: ['pipe', 'pipe', 'pipe', 'pipe'] }).args.slice(3, 5)).toEqual([procs, '4'])
    // A path that is not there starts plain, so its ENOENT reaches the caller.
    expect(cleanCommand('/nonexistent/bin', [])).toEqual({ file: '/nonexistent/bin', args: [], placed: false })
    const child = spawnClean('/bin/sh', ['-c', `cat "${procs}"; cut -d" " -f19 /proc/self/stat`], { stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    child.stdout!.on('data', (d: Buffer) => (out += d))
    await new Promise((r) => child.on('close', r))
    // It wrote itself into the group (`0`, as the fake file keeps it) and kept the host's nice level.
    expect(out.trim().split('\n')).toEqual(['0', String(getPriority())])
  })

  it.runIf(process.platform === 'linux')('a Formats tool, gentle or not, joins the jobs group', async () => {
    const { root, self } = mount(`${SERVICE}/server`)
    const procs = setupCgroupSplit({ root, self, proc: procWith('0'), totalmem: 32 * GiB, platform: 'linux', log: () => {} })!
    expect(await runTool('/bin/sh', ['-c', `cat "${procs}"`])).toEqual({ code: 0, out: '0\n' })
    rmSync(procs)
    writeFileSync(procs, '')
    expect(await runTool('/bin/sh', ['-c', `cat "${procs}"`], { gentle: true })).toEqual({ code: 0, out: '0\n' })
    // A tool that is not there still answers 127.
    expect((await runTool('/nonexistent/tool', [])).code).toBe(127)
  })

  it('with no split and a host at the default score a clean child starts as it always did', () => {
    const { root, self } = mount(SERVICE)
    setupCgroupSplit({ root, self, proc: procWith('0'), platform: 'linux' })
    if (process.platform === 'linux') expect(cleanCommand('/bin/true', [])).toEqual({ file: '/bin/bash', args: [...closeFdsPrefix(3).slice(1), '/bin/true'], placed: false })
    else expect(cleanCommand('/bin/true', [])).toEqual({ file: '/bin/true', args: [], placed: false })
  })

  it('a host the unit gave a lower OOM score: its children take the default back, with or without the split', async () => {
    const { root, self } = mount(SERVICE)
    const proc = procWith('-500')
    expect(setupCgroupSplit({ root, self, proc, platform: 'linux' })).toBeNull()
    expect(lowerPrefix('job', 'linux', false)).toEqual(['/bin/bash', '-c', DEFAULT_OOM + CLOSE_FDS, 'tc-close', '3', ...NICE])
    expect(lowerPrefix('job', 'linux', false, KEEP_ALL)).toEqual(['/bin/bash', '-c', `${DEFAULT_OOM}exec "$@"`, 'tc-close', ...NICE])
    // A child the host places by pid (an SDK's spawn) gets the same.
    placeLowered(4242)
    expect(readFileSync(join(proc, '4242', 'oom_score_adj'), 'utf8')).toBe('0')
    // A pid that is gone is no failure.
    expect(() => placeLowered(999999)).not.toThrow()
    // A host at the default writes no score.
    const plain = procWith('0')
    setupCgroupSplit({ root, self, proc: plain, platform: 'linux' })
    placeLowered(4242)
    expect(readFileSync(join(plain, '4242', 'oom_score_adj'), 'utf8')).toBe('0\n')
    expect(lowerPrefix('job', 'linux', false)).toEqual([...CLOSE, ...NICE])
  })

  it('skips a controller the parent lacks', () => {
    const { root, self, service } = mount(`${SERVICE}/server`)
    writeFileSync(join(service, 'cgroup.controllers'), 'cpu memory pids\n')
    setupCgroupSplit({ root, self, platform: 'linux', log: () => {} })
    expect(readFileSync(join(service, 'cgroup.subtree_control'), 'utf8')).toBe('+cpu +memory')
    // No io controller, no io.weight: on a real mount the file is not there to write.
    expect(existsSync(join(service, 'server', 'io.weight'))).toBe(false)
    expect(existsSync(join(service, 'jobs', 'io.weight'))).toBe(false)
    expect(existsSync(join(service, 'server', 'cpu.weight'))).toBe(true)
  })

  it('not delegated (the server in the service itself): reads, and writes nothing', () => {
    const { root, self } = mount(SERVICE)
    const before = files(root)
    expect(setupCgroupSplit({ root, self, platform: 'linux' })).toBeNull()
    placeLowered(4242)
    expect(files(root)).toEqual(before)
  })

  it('a parent it may not write: nothing written, no jobs made', () => {
    const { root, self, service } = mount(`${SERVICE}/server`)
    chmodSync(join(service, 'cgroup.subtree_control'), 0o444)
    const before = files(root)
    expect(setupCgroupSplit({ root, self, platform: 'linux' })).toBeNull()
    expect(files(root)).toEqual(before)
  })

  it('off Linux: nothing read or written', () => {
    const { root, self } = mount(`${SERVICE}/server`)
    const before = files(root)
    expect(setupCgroupSplit({ root, self, platform: 'darwin' })).toBeNull()
    expect(setupCgroupSplit({ root, self, platform: 'win32' })).toBeNull()
    expect(files(root)).toEqual(before)
  })

  it('a failed write is logged once and the host carries on', () => {
    const { root, self, service } = mount(`${SERVICE}/server`)
    rmSync(join(service, 'server'), { recursive: true })
    const lines: string[] = []
    expect(setupCgroupSplit({ root, self, platform: 'linux', log: (l) => lines.push(l) })).toBe(join(service, 'jobs', 'cgroup.procs'))
    expect(lines).toHaveLength(1)
  })

  it('a helper process joins the jobs main made, and writes nothing else', () => {
    const { root, self, service } = mount(`${SERVICE}/server`)
    expect(setupCgroupSplit({ root, self, platform: 'linux', joinOnly: true })).toBeNull()
    mkdirSync(join(service, 'jobs'))
    writeFileSync(join(service, 'jobs', 'cgroup.procs'), '')
    const before = files(root)
    expect(setupCgroupSplit({ root, self, platform: 'linux', joinOnly: true })).toBe(join(service, 'jobs', 'cgroup.procs'))
    expect(files(root)).toEqual(before)
    expect(readFileSync(join(service, 'cgroup.subtree_control'), 'utf8')).toBe('')
  })
})

describe('spawnLowered', () => {
  it('starts a missing path plain, so the caller still sees its ENOENT', async () => {
    const child = spawnLowered('harness')('/nonexistent/bin', [], { stdio: 'ignore' })
    await expect(new Promise((_, reject) => child.once('error', reject))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.runIf(process.platform === 'linux')('the child is the command itself, and a fourth stdio entry reaches it', async () => {
    const child = spawnLowered('harness')('/bin/sh', ['-c', 'echo $$; [ -e /proc/self/fd/3 ] && echo has3; true'], { stdio: ['ignore', 'pipe', 'ignore', 'pipe'] })
    let out = ''
    child.stdout!.on('data', (d: Buffer) => (out += d.toString()))
    await new Promise((resolve) => child.once('close', resolve))
    expect(out.trim().split('\n')).toEqual([String(child.pid), 'has3'])
  })

  it.runIf(process.platform === 'linux')('spawnClean starts the command itself at the server\'s priority', async () => {
    const child = spawnClean('/bin/sh', ['-c', 'echo $$ $(cut -d" " -f19 /proc/self/stat)'], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout!.on('data', (d: Buffer) => (out += d.toString()))
    await new Promise((resolve) => child.once('close', resolve))
    expect(out.trim()).toBe(`${child.pid} ${getPriority()}`)
    const missing = spawnClean('/nonexistent/bin', [], { stdio: 'ignore' })
    await expect(new Promise((_, reject) => missing.once('error', reject))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('starts a real command under the prefix, as itself', async () => {
    const child = spawnLowered('job')('/bin/sh', ['-c', 'cat /proc/self/stat 2>/dev/null || echo none'], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout!.on('data', (d: Buffer) => (out += d.toString()))
    await new Promise((resolve) => child.once('close', resolve))
    // /proc/<pid>/stat field 19 is the nice value (Linux); elsewhere the command only has to run.
    if (process.platform === 'linux') expect(Number(out.slice(out.lastIndexOf(')') + 2).split(' ')[16])).toBeGreaterThanOrEqual(NICE_LEVEL)
    else expect(out).not.toBe('')
  })
})
