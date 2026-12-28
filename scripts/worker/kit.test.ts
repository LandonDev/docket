import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer } from 'ws'

/** The worker kit's own judgements (docs/agents/linux-workers.md), cut out of the scripts and run without root. */
const here = import.meta.dirname
const lib = readFileSync(join(here, 'lib.sh'), 'utf8')
const boxLib = readFileSync(join(here, '../box/lib.sh'), 'utf8')
const cut = (text: string, name: string): string => {
  const at = text.search(new RegExp(`^${name}\\(\\) \\{`, 'm'))
  if (at < 0) throw new Error(`${name} is gone`)
  return text.slice(at, text.indexOf('\n}\n', at) + 3)
}
const bash = (body: string, env: Record<string, string> = {}) => spawnSync('bash', ['-c', `set -euo pipefail\n${body}`], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, ...env } })

const dirs: string[] = []
const temp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'tc-worker-kit-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('the fence', () => {
  it("is worked out from the machine's own memory and CPUs, and leaves the system room", () => {
    const of = (gib: number, cpus: number) => bash(`${cut(lib, 'fence_numbers')}\nfence_numbers ${Math.round(gib * 2 ** 30)} ${cpus}`).stdout.trim()
    // The 9950X with 192 GB, as its kernel reports it, and the 7950X with 96.
    expect(of(187.9, 32)).toBe('11 177 16000 16')
    expect(of(93.9, 32)).toBe('5 89 16000 11')
    expect(of(4, 2)).toBe('2 2 4000 2')
  })
})

describe('what is never set up as a worker', () => {
  const why = (files: Record<string, string>): string => {
    const root = temp()
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    const r = bash(`DATA=/srv/agents/temp-code-data\n${cut(lib, 'not_a_worker')}\nnot_a_worker ${root}`)
    expect(r.status, r.stderr).toBe(0)
    return r.stdout.trim()
  }

  it('refuses the box by its name, its sites, its service file and its data, each alone', () => {
    expect(why({ 'etc/hostname': 'tempcode-box\n' })).toContain('home box')
    expect(why({ 'etc/hostname': 'x\n', 'etc/systemd/system/prod.slice': '' })).toContain('production')
    expect(why({ 'etc/hostname': 'x\n', 'etc/temp-code.env': 'TEMP_CODE_HEADLESS=1\n' })).toContain('not a worker')
    expect(why({ 'etc/hostname': 'x\n', 'srv/agents/temp-code-data/docket.db': '' })).toContain("not a worker's")
  })

  it('takes a new machine, and a worker again', () => {
    expect(why({ 'etc/hostname': 'gsk-1234\n' })).toBe('')
    expect(why({ 'etc/hostname': 'cosmic-worker-1\n', 'etc/temp-code.env': 'TEMP_CODE_HEADLESS=1\nTEMP_CODE_WORKER=1\n', 'srv/agents/temp-code-data/docket.db': '', 'srv/agents/temp-code-data/worker': 'x' })).toBe('')
  })
})

it('counts a way in only when its key opened a session', () => {
  const dir = temp()
  const key = (name: string): { line: string; print: string } => {
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', join(dir, name)])
    const line = readFileSync(join(dir, `${name}.pub`), 'utf8').trim()
    return { line, print: execFileSync('ssh-keygen', ['-lf', join(dir, `${name}.pub`)], { encoding: 'utf8' }).split(' ')[1] }
  }
  const [mac, docket, never] = ['mac', 'docket', 'never'].map(key)
  writeFileSync(join(dir, 'authorized_keys'), `# ours\n${mac.line}\n\n${docket.line}\n${never.line}\n`)
  const seen = (log: string): string[] => {
    writeFileSync(join(dir, 'log'), log)
    const r = bash(`${cut(lib, 'keys_that_logged_in')}\nkeys_that_logged_in ${dir}/authorized_keys`, { SSH_LOG: join(dir, 'log') })
    expect(r.status, r.stderr).toBe(0)
    return r.stdout.split('\n').filter(Boolean)
  }
  const came = (who: string, print: string): string => `Accepted publickey for ${who} from 203.0.113.9 port 5022 ssh2: ED25519 ${print}\n`
  expect(seen('')).toEqual([])
  expect(seen(came('root', mac.print) + came('root', mac.print))).toEqual([mac.print])
  expect(seen(came('root', mac.print) + came('ubuntu', docket.print) + `Failed publickey for root from x: ED25519 ${never.print}\n`)).toEqual([mac.print])
  expect(seen(came('root', mac.print) + came('root', docket.print)).sort()).toEqual([mac.print, docket.print].sort())
})

it('says whether the AppArmor profile is on a program at the path of Docket, and leaves nothing behind', () => {
  const builds = temp()
  const asks = (label: string) => {
    const cat = join(temp(), 'cat')
    writeFileSync(cat, `#!/bin/sh\nprintf '${label}\\n'\n`, { mode: 0o755 })
    return spawnSync('bash', [join(here, 'profile-attaches.sh')], { encoding: 'utf8', env: { ...process.env, BUILDS: builds, CAT: cat } })
  }
  expect(asks('temp-code (unconfined)').status).toBe(0)
  const off = asks('unconfined')
  expect(off.status).toBe(1)
  expect(off.stderr).toContain('does not attach under kernel')
  expect(asks('temp-code-other (enforce)').status).toBe(1)
  expect(readdirSync(builds)).toEqual([])
})

it("a provider's own sysctl file is read before the kit's", () => {
  const name = /put \/etc\/sysctl\.d\/(\S+)/.exec(readFileSync(join(here, '40-fences.sh'), 'utf8'))![1]
  expect(['99-sysctl.conf', name].sort()[1]).toBe(name)
})

it('box-update asks twice for its source, then says no', () => {
  const fn = cut(readFileSync(join(here, '../box/box-update.sh'), 'utf8'), 'git_source')
  const ask = (fails: number) => bash(`n=0; as_agents() { n=$((n + 1)); echo "$*"; ((n > ${fails})); }\n${fn}\ngit_source clone x || exit 7`)
  expect(ask(0).stdout.trim().split('\n')).toEqual(['git -c http.lowSpeedLimit=1 -c http.lowSpeedTime=90 clone x'])
  expect(ask(1)).toMatchObject({ status: 0, stderr: expect.stringContaining('RETRY') })
  expect(ask(2).status).toBe(7)
})

it('a dry run writes no file, installs nothing and says what it would do', () => {
  const dir = temp()
  writeFileSync(join(dir, 'same'), 'a\n\n')
  const helpers = ['put', 'packages', 'service_on', 'fstab_line'].map((n) => cut(boxLib, n)).join('\n')
  const r = bash(`DRY_RUN=1 STATE=${dir}
changed() { echo "CHANGED: $*"; }; skip() { echo "SKIP: $*"; }; would() { echo "WOULD: $*"; }; apt-get() { echo RAN; }; systemctl() { return 1; }; dpkg-query() { return 1; }
${helpers}
printf 'a\\n\\n' | put ${dir}/same
printf 'a\\n' | put ${dir}/same
echo x | put ${dir}/deep/new 600 nobody-here nobody-here
packages stress-ng; service_on x.service; fstab_line 'a line no fstab has'`)
  expect(r.status, r.stderr).toBe(0)
  expect(r.stdout.trim().split('\n')).toEqual([`SKIP: ${dir}/same`, `WOULD: write ${dir}/same`, `WOULD: write ${dir}/deep/new`, 'WOULD: install packages: stress-ng', 'WOULD: enable and start x.service', 'WOULD: fstab: a line no fstab has'])
  expect(existsSync(join(dir, 'deep'))).toBe(false)
  expect(readFileSync(join(dir, 'same'), 'utf8')).toBe('a\n\n')
})

describe('worker-clean.py', () => {
  const old = Date.now() / 1000 - 30 * 86_400
  const file = (path: string, text = 'x', age = old): void => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    utimesSync(path, age, age)
  }
  /** The script with the disk and its patience set by the test: a file just written has a new ctime, which counts. */
  const clean = (root: string, patch = ''): string =>
    execFileSync('python3', ['-c', `import runpy,sys,os
m = runpy.run_path(${JSON.stringify(join(here, 'worker-clean.py'))}, run_name='kit')
g = m['main'].__globals__
g['newest'] = lambda path, limit: None if any(os.lstat(os.path.join(a, f)).st_mtime > limit for a, _, fs in os.walk(path) for f in fs) else 1
${patch}
m['main']([${JSON.stringify(root)}])`], { encoding: 'utf8' })

  it('removes old build output alone: nothing tracked, forgotten, recent or in use', () => {
    const root = temp()
    const repo = join(root, 'sky')
    mkdirSync(repo)
    execFileSync('git', ['init', '-q', repo])
    file(join(repo, '.gitignore'), 'build/\ntarget/\n.next/\n')
    file(join(repo, 'build.gradle.kts'))
    file(join(repo, 'build/libs/a.jar'))
    // Maven's target, in use by this test's own process below.
    file(join(repo, 'plugin/pom.xml'))
    file(join(repo, 'plugin/target/b.jar'))
    // Recent.
    file(join(repo, 'web/package.json'))
    file(join(repo, 'web/.next/new.js'), 'x', Date.now() / 1000)
    // The names alone prove nothing: no build file beside it, or git does not ignore it.
    file(join(repo, 'docs/target/notes.md'))
    file(join(root, 'plain/pom.xml'))
    file(join(root, 'plain/target/work.txt'))
    // Tracked although ignored.
    file(join(repo, 'kept/build.gradle'))
    file(join(repo, 'kept/build/hand-made.txt'))
    execFileSync('git', ['-C', repo, 'add', '-f', 'kept/build/hand-made.txt'])
    // Cargo's shared folder outside any checkout, and a link out of the root.
    file(join(root, 'engine-target/wt1/CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55\n')
    file(join(root, 'engine-target/wt1/.rustc_info.json'))
    const outside = temp()
    file(join(outside, 'pom.xml'))
    file(join(outside, 'target/x'))
    symlinkSync(outside, join(root, 'away'))
    const holder = spawn('sleep', ['30'], { cwd: join(repo, 'plugin/target') })
    try {
      const said = clean(root)
      const left = (p: string): boolean => existsSync(p)
      expect(left(join(repo, 'build'))).toBe(false)
      expect(left(join(root, 'engine-target/wt1'))).toBe(false)
      for (const p of ['sky/plugin/target/b.jar', 'sky/web/.next/new.js', 'sky/docs/target/notes.md', 'plain/target/work.txt', 'sky/kept/build/hand-made.txt']) expect(left(join(root, p)), p).toBe(true)
      expect(left(join(outside, 'target/x'))).toBe(true)
      expect(said.match(/^removed/gm)).toHaveLength(2)
    } finally {
      holder.kill()
    }
  })

  it('counts a change of a file itself, so a copy with old dates is not old', () => {
    const root = temp()
    file(join(root, 't/CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55\n')
    file(join(root, 't/.rustc_info.json'))
    execFileSync('python3', ['-I', join(here, 'worker-clean.py'), root])
    expect(existsSync(join(root, 't/CACHEDIR.TAG'))).toBe(true)
  })
})

describe('docket-join', () => {
  const link = 'https://box.example/#setup=v1.SECRETSECRETSECRET'
  const servers: WebSocketServer[] = []
  afterEach(() => {
    for (const s of servers.splice(0)) s.close()
  })
  async function host(answer: (method: string, params: { link?: string }) => unknown): Promise<string> {
    const dir = temp()
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    servers.push(wss)
    await new Promise((r) => wss.once('listening', r))
    wss.on('connection', (ws) =>
      ws.on('message', (raw) => {
        const req = JSON.parse(String(raw)) as { id: string; method: string; params: { link?: string } }
        try {
          ws.send(JSON.stringify({ id: req.id, ok: true, result: answer(req.method, req.params) }))
        } catch (err) {
          ws.send(JSON.stringify({ id: req.id, ok: false, error: (err as Error).message }))
        }
      })
    )
    writeFileSync(join(dir, 'server.json'), JSON.stringify({ port: (wss.address() as { port: number }).port }))
    return dir
  }
  const join_ = (dir: string, input: string, args: string[] = []) =>
    new Promise<{ code: number | null; out: string }>((resolve) => {
      const p = spawn('node', [join(here, 'docket-join.mjs'), ...args], { env: { ...process.env, TEMP_CODE_USER_DATA: dir } })
      let out = ''
      p.stdout.on('data', (d) => (out += d))
      p.stderr.on('data', (d) => (out += d))
      p.once('close', (code) => resolve({ code, out }))
      p.stdin.end(input)
    })
  const state = (allow: string, done: boolean) => ({ origin: 'https://box.example', giver: 'MacBook Pro', words: ['amber', 'canoe', 'violet'], steps: [{ step: 'link', state: 'done' }, { step: 'allow', state: allow }, { step: 'accounts', state: done ? 'done' : 'waiting' }], done: false })

  it('takes the link from stdin, says the three words, and ends once the accounts are in', async () => {
    let started = ''
    let reads = 0
    const dir = await host((method, params) => {
      if (method === 'devices.setup.peek') return { origin: 'https://box.example', giver: 'MacBook Pro', items: {}, expiresAt: 0 }
      if (method === 'devices.setup.start') return ((started = params.link ?? ''), { ok: true })
      return reads++ === 0 ? state('working', false) : state('done', true)
    })
    const r = await join_(dir, `${link}\n`)
    expect(r.code, r.out).toBe(0)
    expect(started).toBe(link)
    expect(r.out).toContain('amber canoe violet')
    expect(r.out).toContain('Linked.')
    expect(r.out).not.toContain('SECRET')
  })

  it('never takes the link as an argument, and never says it back in an error', async () => {
    const dir = await host((_m, params) => {
      throw new Error(`cannot open ${params.link}`)
    })
    const arg = await join_(dir, '', [link])
    expect(arg.code).toBe(2)
    expect(arg.out).not.toContain('SECRET')
    const refused = await join_(dir, `${link}\n`)
    expect(refused.code).toBe(1)
    expect(refused.out).toContain('cannot open the link')
    expect(refused.out).not.toContain('SECRET')
  })
})
