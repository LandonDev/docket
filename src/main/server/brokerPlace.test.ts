import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { brokerPlace, FOUND_MAX, keptFinds, onPath, placedCall, SERVER_DEADLINE_MS, SERVER_DIRS, SERVER_READS } from './brokerPlace'
import { DEFAULT_OOM, JOIN_JOBS, setupCgroupSplit } from './childPriority'
import { BrokerChild, ExecBroker, type BrokerOutcome } from './execBroker'
import type { BrokerSpawnOptions } from './execBrokerWire'

const linux = process.platform === 'linux'
const GiB = 1024 ** 3
const READ: BrokerSpawnOptions = { timeout: 10_000, maxBuffer: 1 << 20 }

describe('where a broker call runs, read from the call itself', () => {
  it('the list for the host\'s own group is three system tools, in system folders, under the broker\'s default deadline', () => {
    expect(SERVER_READS).toEqual(['ps', 'ss', 'lsof'])
    expect(SERVER_DIRS).toEqual(['/usr/bin', '/bin', '/usr/sbin', '/sbin'])
    expect(SERVER_DEADLINE_MS).toBe(60_000)
  })

  it.each(['ps', 'ss', 'lsof'])('%s, buffered and bounded, from a system folder: the host\'s group', (tool) => {
    expect(brokerPlace('exec', READ, `/usr/bin/${tool}`)).toBe('server')
    expect(brokerPlace('exec', { timeout: SERVER_DEADLINE_MS }, `/bin/${tool}`)).toBe('server')
  })

  it('the same tool with no deadline, a longer one, streamed, or from another folder: jobs', () => {
    expect(brokerPlace('exec', {}, '/usr/bin/ps')).toBe('jobs')
    expect(brokerPlace('exec', { timeout: 0 }, '/usr/bin/ps')).toBe('jobs')
    expect(brokerPlace('exec', { timeout: SERVER_DEADLINE_MS + 1 }, '/usr/bin/ps')).toBe('jobs')
    expect(brokerPlace('spawn', READ, '/usr/bin/ps')).toBe('jobs')
    // A script named for the tool, earlier on a PATH a thread can write.
    expect(brokerPlace('exec', READ, '/srv/agents/home/.local/bin/ps')).toBe('jobs')
    expect(brokerPlace('exec', READ, null)).toBe('jobs')
  })

  // Every git: one that runs hooks or moves objects, and every read too (a read runs the checkout's filters and fsmonitor hook).
  const GIT = ['commit', 'merge', 'pull', 'fetch', 'push', 'clone', 'rebase', 'cherry-pick', 'checkout', 'switch', 'am', 'hook', 'gc', 'worktree', 'reset', 'stash', 'add', 'update-ref', 'status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'for-each-ref', 'branch']
  it.each(GIT)('git %s is a jobs call whatever its deadline or mode', () => {
    for (const mode of ['exec', 'spawn'] as const) for (const timeout of [undefined, 0, 1_000, 30_000, 300_000]) expect(brokerPlace(mode, { timeout }, '/usr/bin/git')).toBe('jobs')
  })

  it.each(['/usr/bin/gh', '/bin/bash', '/usr/bin/unzip', '/usr/bin/tar', '/usr/bin/java', '/usr/bin/systemctl', '/usr/bin/readlink'])('%s is a jobs call', (at) => {
    expect(brokerPlace('exec', READ, at)).toBe('jobs')
  })

  it.runIf(linux)('finds a file as a spawn would: the call\'s own PATH, a path as written, none for a missing tool', () => {
    expect(onPath('sh', { env: { PATH: '/nonexistent:/bin' } })).toBe('/bin/sh')
    expect(onPath('/bin/sh')).toBe('/bin/sh')
    expect(onPath('sh', { env: { PATH: '/nonexistent' } })).toBeNull()
    expect(onPath('no-such-tool-here')).toBeNull()
    expect(onPath('./sh', { cwd: '/bin' })).toBe('/bin/sh')
  })

  it.runIf(linux)('keeps a find by PATH and name alone (the folder counts only for a relative path), and never more than its bound', () => {
    const env = { PATH: '/nonexistent-a:/bin' }
    onPath('sh', { cwd: '/tmp', env })
    const kept = keptFinds()
    // Another worktree, the same PATH: no new entry.
    for (const cwd of ['/', '/usr', '/var', '/etc']) expect(onPath('sh', { cwd, env })).toBe('/bin/sh')
    expect(keptFinds()).toBe(kept)
    // A relative path is the folder's own.
    expect(onPath('./sh', { cwd: '/usr/bin' })).toBe('/usr/bin/sh')
    // Many PATHs: the kept finds are cleared whole at the bound, never grown past it.
    for (let i = 0; i < FOUND_MAX * 2; i++) onPath('sh', { env: { PATH: `/nonexistent-${i}:/bin` } })
    expect(keptFinds()).toBeLessThanOrEqual(FOUND_MAX)
  })
})

describe.runIf(linux)('a real child through the broker', () => {
  let dir: string
  const SERVICE = '/agents.slice/temp-code.service'
  /** The box's cgroup mount in a temp dir, the host in `<service>/server` when delegated, and a /proc with the host's OOM score. */
  function host(selfPath: string, oom: string): string | null {
    dir = mkdtempSync(join(tmpdir(), 'tc-broker-place-'))
    const root = join(dir, 'cgroup')
    mkdirSync(join(root, SERVICE, 'server'), { recursive: true })
    writeFileSync(join(root, SERVICE, 'cgroup.controllers'), 'cpu memory pids\n')
    writeFileSync(join(root, SERVICE, 'cgroup.subtree_control'), '')
    writeFileSync(join(dir, 'self'), `0::${selfPath}\n`)
    mkdirSync(join(dir, 'proc', 'self'), { recursive: true })
    writeFileSync(join(dir, 'proc', 'self', 'oom_score_adj'), `${oom}\n`)
    return setupCgroupSplit({ root, self: join(dir, 'self'), proc: join(dir, 'proc'), totalmem: 32 * GiB, platform: 'linux', log: () => {} })
  }
  const run = (file: string, args: string[], opts: BrokerSpawnOptions = READ): Promise<BrokerOutcome> => new Promise((resolve) => new ExecBroker().run(file, args, 'exec', opts, resolve))
  const text = (bytes?: Uint8Array): string => Buffer.from(bytes ?? new Uint8Array()).toString()

  afterEach(() => {
    setupCgroupSplit({ platform: 'darwin' })
    rmSync(dir, { recursive: true, force: true })
  })

  it('a jobs call writes itself into the group file before its command runs, and takes the default OOM score', async () => {
    const procs = host(`${SERVICE}/server`, '-500')!
    // The call as it goes out: the joining script, the score, then the command; the place rides with it.
    expect(placedCall('git', ['push'], 'exec', { timeout: 300_000 })).toEqual({
      file: '/bin/bash',
      args: ['-c', `${JOIN_JOBS}${DEFAULT_OOM}exec "$@"`, 'tc-close', procs, 'git', 'push'],
      place: 'jobs',
      cmd: 'git push'
    })
    // A real child: the command the script execs reads the file its own shell wrote (`0`: on a real mount, the writer).
    const out = await run('/bin/sh', ['-c', `cat "${procs}"; cat /proc/self/oom_score_adj`])
    expect(out.error).toBeUndefined()
    const [group, score] = text(out.stdout).trim().split('\n')
    expect(group).toBe('0')
    // It wrote 0 to its own score; the kernel keeps a test runner's higher score, and never leaves one below 0.
    expect(Number(score)).toBeGreaterThanOrEqual(0)
  })

  it('a read of the process table stays in the host\'s group: no script, nothing written', async () => {
    const procs = host(`${SERVICE}/server`, '-500')!
    // It goes out as the very file that was judged, with the caller's words kept for a failure's message.
    expect(placedCall('ps', ['-p', '1', '-o', 'pid='], 'exec', READ)).toEqual({ file: onPath('ps'), args: ['-p', '1', '-o', 'pid='], place: 'server', cmd: 'ps -p 1 -o pid=' })
    expect(SERVER_DIRS).toContain(join(onPath('ps')!, '..'))
    expect(placedCall('/usr/bin/ps', ['-A'], 'exec', READ)).toEqual({ file: '/usr/bin/ps', args: ['-A'], place: 'server' })
    const out = await run('ps', ['-p', String(process.pid), '-o', 'pid='])
    expect(text(out.stdout).trim()).toBe(String(process.pid))
    expect(readdirSync(join(procs, '..'))).not.toContain('cgroup.procs')
  })

  it('a ps planted ahead on the PATH after the first call never runs in the host\'s group', async () => {
    host(`${SERVICE}/server`, '-500')
    const plant = join(dir, 'bin')
    mkdirSync(plant)
    const opts: BrokerSpawnOptions = { ...READ, env: { PATH: `${plant}:/usr/bin:/bin` } }
    const real = onPath('ps', opts)!
    expect(placedCall('ps', ['-A'], 'exec', opts)).toMatchObject({ file: real, place: 'server' })
    // A thread drops its own `ps` into a folder ahead of /usr/bin.
    writeFileSync(join(plant, 'ps'), '#!/bin/sh\necho planted\n')
    chmodSync(join(plant, 'ps'), 0o755)
    // The kept find is the real tool still, and the call starts that file by its full path: the planted one is not run.
    expect(placedCall('ps', ['-A'], 'exec', opts)).toMatchObject({ file: real, place: 'server' })
    const out = await run('ps', ['-p', String(process.pid), '-o', 'pid='], opts)
    expect(text(out.stdout).trim()).toBe(String(process.pid))
    // Looked up afresh (another PATH that leads with the same folder), the planted file is found first, and is a jobs call.
    const fresh: BrokerSpawnOptions = { ...READ, env: { PATH: `${plant}:/bin:/usr/bin` } }
    expect(onPath('ps', fresh)).toBe(join(plant, 'ps'))
    expect(placedCall('ps', ['-A'], 'exec', fresh).place).toBe('jobs')
    expect(placedCall('ps', ['-A'], 'exec', fresh).file).toBe('/bin/bash')
  })

  it('a tool removed after it was found is ENOENT again, not an exit 127', async () => {
    host(`${SERVICE}/server`, '0')
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    copyFileSync('/bin/true', join(bin, 'tc-gone-tool'))
    chmodSync(join(bin, 'tc-gone-tool'), 0o755)
    const opts: BrokerSpawnOptions = { ...READ, env: { PATH: `${bin}:/usr/bin:/bin` } }
    expect(placedCall('tc-gone-tool', [], 'exec', opts)).toMatchObject({ file: '/bin/bash', place: 'jobs' })
    expect((await run('tc-gone-tool', [], opts)).code).toBe(0)
    rmSync(join(bin, 'tc-gone-tool'))
    expect(placedCall('tc-gone-tool', [], 'exec', opts)).toEqual({ file: 'tc-gone-tool', args: [], place: 'jobs' })
    expect((await run('tc-gone-tool', [], opts)).error).toMatchObject({ code: 'ENOENT' })
  })

  it('a spawn that fails under the script names the caller\'s file, not the script', () => {
    host(`${SERVICE}/server`, '0')
    let settled: BrokerOutcome | undefined
    const child = new BrokerChild('git', ['push'], 'exec', { timeout: 300_000 }, (o) => (settled = o))
    const posted: unknown[] = []
    child.attach({ link: { wire: { post: (m: unknown) => posted.push(m) } }, calls: new Map() } as never, 1)
    expect(posted[0]).toMatchObject({ file: '/bin/bash', cmd: 'git push' })
    child.done({ t: 'done', id: 1, code: null, signal: null, error: { message: 'spawn /bin/bash EAGAIN', code: 'EAGAIN', errno: -11, syscall: 'spawn /bin/bash', path: '/bin/bash' } })
    expect(settled?.error).toEqual({ message: 'spawn git EAGAIN', code: 'EAGAIN', errno: -11, syscall: 'spawn git', path: 'git' })
  })

  it('a failed kill of a wrapped call keeps its own words: only a failed spawn is renamed', () => {
    host(`${SERVICE}/server`, '0')
    let settled: BrokerOutcome | undefined
    const child = new BrokerChild('git', ['push'], 'exec', { timeout: 300_000 }, (o) => (settled = o))
    child.attach({ link: { wire: { post: () => {} } }, calls: new Map() } as never, 1)
    const error = { message: 'kill ESRCH', code: 'ESRCH', errno: -3, syscall: 'kill' }
    child.done({ t: 'done', id: 1, code: null, signal: null, error })
    expect(settled?.error).toEqual(error)
  })

  it('a failure reads as the caller\'s own command, and a missing tool is still ENOENT', async () => {
    host(`${SERVICE}/server`, '0')
    const failed = await run('/bin/sh', ['-c', 'echo no >&2; exit 3'])
    expect(failed.code).toBe(3)
    expect(failed.error?.message).toBe('Command failed: /bin/sh -c echo no >&2; exit 3\nno\n')
    const missing = await run('no-such-tool-here', ['x'])
    expect(missing.error).toMatchObject({ code: 'ENOENT' })
    expect(placedCall('no-such-tool-here', ['x'], 'exec', READ)).toEqual({ file: 'no-such-tool-here', args: ['x'], place: 'jobs' })
  })

  it('not delegated, with a host at the default score: every call goes out as it came', async () => {
    expect(host(SERVICE, '0')).toBeNull()
    expect(placedCall('git', ['push'], 'exec', { timeout: 300_000 })).toEqual({ file: 'git', args: ['push'] })
    expect(placedCall('ps', ['-A'], 'exec', READ)).toEqual({ file: 'ps', args: ['-A'] })
    const out = await run('/bin/sh', ['-c', 'echo "$0"'])
    expect(text(out.stdout).trim()).toBe('/bin/sh')
  })

  it('not delegated, but the unit gave the host a lower score: a jobs call hands the default back and joins nothing', () => {
    expect(host(SERVICE, '-500')).toBeNull()
    expect(placedCall('git', ['fetch'], 'spawn', { timeout: 0 })).toEqual({ file: '/bin/bash', args: ['-c', `${DEFAULT_OOM}exec "$@"`, 'tc-close', 'git', 'fetch'], place: 'jobs', cmd: 'git fetch' })
  })
})

describe('no path past the place', () => {
  const walk = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') && !e.name.endsWith('.d.ts') ? [join(d, e.name)] : []))
  const files = walk('src/main')

  it('every broker call goes out through one door, where it is placed', () => {
    const asks = files.filter((f) => /execBroker\.run\(/.test(readFileSync(f, 'utf8')))
    expect(asks).toEqual(['src/main/server/spawnBudget.ts'])
    expect(readFileSync('src/main/server/execBroker.ts', 'utf8')).toMatch(/const c = placedCall\(this\.file, this\.args, this\.mode, this\.opts\)/)
    // The broker's own process starts only what that door sent it.
    expect(readFileSync('src/main/server/execBrokerChild.ts', 'utf8').match(/\bspawn\(/g)).toHaveLength(1)
  })

  it('no file in src/main starts git by node\'s own child_process: a git is the broker\'s (jobs) or goes through cleanCommand or spawnLowered', () => {
    /** The names a file can start a process by: what it imports as a value from node's child_process, under its own alias, and what it makes of them by promisify. */
    const starters = (src: string): string[] => {
      const names = [...src.matchAll(/import (type )?\{([^}]*)\} from '(?:node:)?child_process'/g)]
        .filter((m) => !m[1])
        .flatMap((m) => m[2].split(','))
        .map((part) => part.trim())
        .filter((part) => part && !part.startsWith('type '))
        .map((part) => part.split(/\s+as\s+/).pop()!)
      for (const m of src.matchAll(/(?:const|let) (\w+)\s*=\s*promisify\((\w+)\)/g)) if (names.includes(m[2])) names.push(m[1])
      return names
    }
    const own = files.filter((f) => {
      const src = readFileSync(f, 'utf8')
      const names = starters(src)
      return names.length > 0 && new RegExp(`\\b(${names.join('|')})\\(\\s*'git'`).test(src)
    })
    expect(own).toEqual([])
    // The check reads the names a file really imports: gateRun.ts and build.ts import the broker's entry points too.
    expect(starters(readFileSync('src/main/server/gateRun.ts', 'utf8'))).toContain('execFile')
    expect(starters("import { execFile as run, type ChildProcess } from 'node:child_process'\nconst go = promisify(run)\n")).toEqual(['run', 'go'])
    expect(starters("import type { ChildProcess } from 'node:child_process'\nimport { execFileBudgeted as execFileP } from './spawnBudget'\n")).toEqual([])
  })
})
