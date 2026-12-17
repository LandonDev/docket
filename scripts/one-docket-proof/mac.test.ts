import { spawnSync } from 'node:child_process'
import { boxNative, checkNative } from './native.mjs'
import { gzipSync } from 'node:zlib'
import { pin, pack, prime, verifyKit } from './mac-kit.mjs'
import { describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir, userInfo } from 'node:os'
import {
  destination,
  kitCommand,
  remoteFailure,
  guardBuild,
  guardClean,
  markBuild,
  login,
  sshArgs,
  transport
} from './mac-access.mjs'
import {
  compareMirror,
  compareTabs,
  summary,
  tabEvidence,
  expectedTabs,
  readRow
} from './mac-compare.mjs'
import { setting, target } from './mac-walk.mjs'
import { startupLog, debugOwner, deadline } from './mac.mjs'

const alias = () => 'user root\nhostname 104.194.11.2\n'
describe('Mac proof transport without a login', () => {
  it('tests true first, pins a working alias and checks owners as agents', () => {
    const call = vi.fn(() => 'agents\n')
    expect(login(undefined, call, alias)).toBe('alias')
    expect(call.mock.calls).toEqual([
      ['alias', 'true', 15000],
      ['alias', expect.stringContaining('stat -c %U')]
    ])
    expect(() => login(undefined, () => 'root', alias)).toThrow('ownership')
    expect(() => login(undefined, call, () => alias() + 'localforward 127.0.0.1:80 x:80')).toThrow(
      'Unsafe SSH'
    )
    expect(() => login(undefined, call, () => alias().replace('root', 'guest'))).toThrow('alias')
  })
  it('uses only the approved fallback if the first noninteractive login fails', () => {
    const probe = vi.fn((mode) => {
      if (mode === 'alias') throw Error('login failed')
      return 'agents'
    })
    expect(login(undefined, probe, alias)).toBe('orbstack')
    expect(probe.mock.calls.map((a) => a[0])).toEqual(['alias', 'orbstack', 'orbstack'])
    expect(() => login('alias', probe, alias)).toThrow('login failed')
    expect(() =>
      login(
        undefined,
        () => {
          throw Error('offline')
        },
        alias
      )
    ).toThrow('offline')
    for (const tunnel of [true, false]) {
      const args = sshArgs('orbstack', tunnel)
      expect(args).toContainEqual(expect.stringMatching(/\.orbstack\/ssh\/id_ed25519$/))
      expect(args).toContain('IdentityAgent=none')
      expect(args.includes('ClearAllForwardings=yes')).toBe(!tunnel)
      for (const option of [
        'UseKeychain=no',
        'BatchMode=yes',
        'PermitLocalCommand=no',
        'StrictHostKeyChecking=yes'
      ])
        expect(args).toContain(option)
    }
    expect(sshArgs('alias')).not.toContain('-i')
    expect(() => sshArgs('custom')).toThrow()
  })
  it('gives Git and SCP only fixed agents commands with the selected identity', () => {
    const marker = 'a'.repeat(24)
    const git = "git -c safe.directory=* upload-pack '/srv/agents/work/temp-code'"
    const scp = 'scp -t ' + destination(marker)
    for (const [kind, cmd] of [
      ['fetch', git],
      ['evidence', scp]
    ]) {
      const args = transport(kind, 'orbstack', marker, ['box', cmd])
      expect(args.slice(0, -2)).toEqual(sshArgs('orbstack'))
      expect(args.at(-2)).toBe('box')
      expect(args.at(-1)).toMatch(/^sudo -n -u agents -H env PATH=\/srv\/agents\/home\/\.bun\/bin:/)
      expect(() => transport(kind, 'alias', marker, [cmd + ' -r'])).toThrow()
    }
    expect(() => destination('../elsewhere')).toThrow()
  })
  it('allows only a fresh scratch source path and a complete commit', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'proof-home-')))
    try {
      const tree = join(home, 'od-proof-src'),
        sha = '3'.repeat(40)
      expect(() => guardBuild(home, tree, sha)).not.toThrow()
      expect(() => guardBuild(home, tree, 'master')).toThrow()
      expect(() => guardBuild(home, join(home, 'IdeaProjects/temp-code'), sha)).toThrow()
      symlinkSync('missing', tree)
      expect(() => guardBuild(home, tree, sha)).toThrow()
    } finally {
      rmSync(home, { recursive: true })
    }
  })
})

describe('Mac proof after Restart', () => {
  it('requires fresh lines and a private debug listener and rejects late readiness', () => {
    const log = '[boot] 13 server-returned\nDevTools listening on ws://127.0.0.1:20123/device\n'
    const run = { debug: 20123, logFrom: log.length }
    expect(startupLog(log, run)).toBe(false)
    expect(startupLog(log + log, run)).toBe(true)
    expect(() => startupLog('deleted here' + log + log, run)).toThrow('Grant')
    expect(() => debugOwner('p14\nf5\nn127.0.0.1:20123\n', 20123)).not.toThrow()
    for (const bad of ['', 'n*:20123', 'n127.0.0.1:20123\nn*:20123', 'n127.0.0.1:20124'])
      expect(() => debugOwner(bad, 20123)).toThrow()
    expect(() => deadline(Date.now() - 1, 'Ready')).toThrow('timed out')
  })
  it('never connects to a second renderer, external debug target or other origin', () => {
    const page = {
      type: 'page',
      url: 'tempcode-app://renderer/index.html?x',
      webSocketDebuggerUrl: 'ws://127.0.0.1:20123/devtools/page/ABC-1'
    }
    expect(target([page], 20123)).toBe(page.webSocketDebuggerUrl)
    for (const pages of [
      [page, page],
      [{ ...page, url: 'https://outside.invalid/index.html' }],
      [{ ...page, webSocketDebuggerUrl: 'ws://127.0.0.1:20124/devtools/page/ABC' }]
    ])
      expect(() => target(pages, 20123)).toThrow()
  })
  it('maps the two scratch identities and refuses a wrong peer even at six rows', () => {
    const hosts = ['box', 'mac', 'b', 'c', 'd', 'e'].map((environmentId) => ({
      environmentId,
      own: environmentId === 'box'
    }))
    const catalog = { computers: { box: { 'hosts.facts': { hosts } } } }
    const proof = {
      box: 'copy',
      mirror: ['local', 'copy', 'b', 'c', 'd', 'e'].map((environment_id) => ({
        environment_id,
        written_at: 121
      }))
    }
    expect(compareMirror(catalog, { sourceId: 'mac' }, proof)).toHaveLength(6)
    proof.mirror[4].environment_id = 'other'
    expect(() => compareMirror(catalog, { sourceId: 'mac' }, proof)).toThrow('mirror')
  })
  it('deduplicates link IDs and sectors, joins code, keeps repeated labels and checks omissions', () => {
    const workspace = [
      { id: 'a', name: 'job', kind: 'work', sector: 'area' },
      { id: 'b', name: 'code', linkId: 'shared' },
      { id: 'c', name: 'other' }
    ]
    const catalog = {
      computers: {
        box: {
          'hosts.facts': { hosts: [{ own: true, environmentId: 'box' }] },
          'workspace.list': workspace,
          'work.links.list': { links: [{ workSector: 'area', codeLinkId: 'shared' }] }
        },
        mac: {
          environmentId: 'mac',
          'workspace.list': [...workspace, { name: 'second', id: 'd', linkId: 'shared' }]
        }
      }
    }
    const labels = expectedTabs(catalog, 'mac')
    expect(labels.sort()).toEqual(['job', 'other', 'other', 'second'])
    expect(compareTabs(labels, [...labels].reverse()).match).toBe(true)
    expect(compareTabs(labels, ['job', 'other', 'second', 'code'])).toEqual({
      match: false,
      missing: ['other'],
      extra: ['code']
    })
  })
  it('checks the visible tabs and overflow and clicks only the Window switch and its pending Restart', () => {
    const dom = new JSDOM(`<div class="one-window"><nav aria-label="Workspaces">
      <div class="one-probe"><span class="one-sample"><span data-label="A"></span></span><span class="one-sample"><span data-label="B"></span></span></div>
      <button class="one-choice"><span data-label="B"></span></button><button aria-label="More workspaces">+1</button>
      </nav></div><button>Restart</button><section><h2>Window</h2><div data-setting="general.oneDocket"><button role="switch" aria-label="One Docket" aria-checked="false"></button></div></section>`)
    const doc = dom.window.document
    vi.stubGlobal('document', doc)
    vi.useFakeTimers()
    try {
      expect(readRow()).toEqual({ all: ['A', 'B'], visible: ['B'], overflow: 1 })
      doc.body.setAttribute('data-native-navigation', '')
      expect(readRow()).toBeNull()
      doc.body.removeAttribute('data-native-navigation')
      doc.querySelector('[aria-label="More workspaces"]')!.textContent = '+2'
      expect(readRow()).toBeNull()
      const toggle = doc.querySelector('[role=switch]')!
      const restart = doc.createElement('button')
      restart.textContent = 'Restart'
      const press = vi.fn()
      restart.onclick = press
      toggle.scrollIntoView = vi.fn()
      toggle.addEventListener('click', () => {
        toggle.setAttribute('aria-checked', 'true')
        toggle.after('Restart to apply', restart)
      })
      expect(setting('restart', false)).toBe(false)
      expect(setting('flip', false)).toBe(true)
      expect(setting('pending', true)).toBe(true)
      expect(setting('restart', true)).toBe(true)
      vi.advanceTimersByTime(100)
      expect(press).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
      dom.window.close()
    }
  })
})

describe('Mac bootstrap and evidence safeguards', () => {
  it('uses the account home for the OrbStack key even with HOME overridden', () => {
    vi.stubEnv('HOME', '/tmp/proof-ignored-home')
    try {
      expect(sshArgs('orbstack')).toContain(join(userInfo().homedir, '.orbstack/ssh/id_ed25519'))
      expect(sshArgs('orbstack').join(' ')).not.toContain(process.env.HOME)
    } finally {
      vi.unstubAllEnvs()
    }
  })
  it('guards clean by home, directory identity and the exact build', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'proof-clean-')))
    const tree = join(home, 'od-proof-src'),
      commit = 'e'.repeat(40)
    try {
      mkdirSync(join(tree, '.git'), { recursive: true })
      expect(() => guardClean(home, tree, commit)).toThrow()
      markBuild(home, tree, commit)
      expect(() => guardClean(home, tree, commit)).not.toThrow()
      expect(() => guardClean(home, tree, 'b'.repeat(40))).toThrow()
      expect(() => guardClean(home, home, commit)).toThrow()
      renameSync(tree, tree + '-old')
      symlinkSync(tree + '-old', tree)
      expect(() => guardClean(home, tree, commit)).toThrow()
      rmSync(tree)
      mkdirSync(tree)
      renameSync(join(tree + '-old', '.git'), join(tree, '.git'))
      expect(() => guardClean(home, tree, commit)).toThrow()
    } finally {
      rmSync(home, { recursive: true })
    }
  })
  it('retains only counts and hashes for labels, including both sides of a mismatch', () => {
    const expected = ['private1', 'private2', 'private2']
    const result = tabEvidence(expected, {
      all: ['private1', 'private2', 'private3'],
      visible: ['private1'],
      overflow: 2
    })
    expect(JSON.stringify([result, summary(expected)])).not.toContain('private')
    expect(result).toMatchObject({
      match: false,
      missing: { count: 1 },
      extra: { count: 1 },
      all: { count: 3 },
      visible: { count: 1 },
      overflow: 2
    })
    expect(summary(expected)).toEqual(summary([...expected].reverse()))
    expect(summary(expected).sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(summary(expected).sha256).not.toEqual(summary([...new Set(expected)]).sha256)
  })
})

describe('private package transfer', () => {
  const sha = 'e'.repeat(40),
    spec = 'git+https://www.github.com/LandonDev/work-kit.git#' + sha
  const manifest = { devDependencies: { 'work-kit': spec } }
  const lock = {
    workspaces: { '': manifest },
    packages: { 'work-kit': ['work-kit@' + spec, {}, sha] }
  }
  it('checks the manifest, lock spec and resolved commit together', () => {
    expect(pin(manifest, lock)).toBe(sha)
    expect(() => pin({ devDependencies: { 'work-kit': spec + '0' } }, lock)).toThrow()
    expect(() =>
      pin(manifest, { ...lock, packages: { 'work-kit': ['work-kit@' + spec, {}, 'b'.repeat(40)] } })
    ).toThrow()
    expect(() => pin(manifest, { ...lock, workspaces: { '': { devDependencies: {} } } })).toThrow()
  })
  it('sends published sources to the git cache and rejects an untrusted entry, link or pin', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'od-package-')))
    const pkg = join(dir, 'node_modules/work-kit'),
      cache = join(dir, 'cache')
    vi.stubGlobal('Bun', { JSONC: JSON })
    try {
      for (const name of ['src', 'swift', 'node_modules'])
        mkdirSync(join(pkg, name), { recursive: true })
      writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
      writeFileSync(join(dir, 'bun.lock'), JSON.stringify(lock))
      writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'work-kit' }))
      writeFileSync(join(pkg, '.bun-tag'), sha)
      writeFileSync(join(pkg, 'Package.swift'), 'sample')
      writeFileSync(join(pkg, 'src/index.ts'), 'sample')
      writeFileSync(join(pkg, 'src/.env'), 'ignored')
      const body = pack(dir)
      expect(() => prime(cache, 'b'.repeat(40), body)).toThrow('pins differ')
      prime(cache, sha, body)
      const root = join(cache, '@G@' + sha)
      expect(readFileSync(join(root, 'src/index.ts'), 'utf8')).toBe('sample')
      expect(() => readFileSync(join(root, 'src/.env'))).toThrow()
      expect(() => verifyKit(root, 'b'.repeat(40))).toThrow()
      const bad = gzipSync(JSON.stringify({ sha, files: [['src/../../outside', '']] })).toString(
        'base64'
      )
      expect(() => prime(join(dir, 'bad'), sha, bad)).toThrow('path')
      symlinkSync(join(pkg, 'package.json'), join(pkg, 'src/link'))
      expect(() => pack(dir)).toThrow('entry')
    } finally {
      vi.unstubAllGlobals()
      rmSync(dir, { recursive: true })
    }
  })
})
describe('remote kit diagnostics', () => {
  it('starts Bun in the project regardless of the SSH login directory', () => {
    expect(kitCommand).toBe('env -C /srv/agents/work/temp-code bun --no-env-file -')
  })
  it('reports exit status and the last twenty stderr lines without leaking the command or stdout', () => {
    const lines = Array.from({ length: 22 }, (_, i) => 'diagnostic ' + i)
    const error = remoteFailure({
      status: 6,
      stdout: 'private stdout',
      message: 'private command',
      stderr: Buffer.from(lines.join('\r\n') + '\r\n')
    })
    expect(error.message.split('\n')).toEqual(['Box command failed (exit 6)', ...lines.slice(2)])
    expect(remoteFailure({ status: null, code: 'ETIMEDOUT' }).message).toContain('timed out')
    expect(remoteFailure({ status: null, signal: 'SIGTERM' }).message).toContain('SIGTERM')
  })
  it('hides paths, tokens and sensitive fields but leaves a useful Bun error', () => {
    const lines = [
      'at /Users/example/Library/Application Support/Docket',
      '/srv/agents/home/.bun/bin/bun',
      '/home/other/file',
      '/srv/agents/docket-data/private',
      '/srv/agents/temp-code-data/private',
      '~/Downloads',
      'Authorization: Bearer example',
      'tc_abc.xyz',
      'private_key=example',
      'https://example:pass@host.invalid',
      'github_pat_example',
      'x'.repeat(50),
      '\x1b[33merror\x1b[0m: CouldntReadCurrentDirectory'
    ]
    const message = remoteFailure({ status: 1, stderr: lines.join('\n') }).message
    expect(message.split('\n').slice(1)).toEqual([
      ...Array(12).fill('[redacted]'),
      'error: CouldntReadCurrentDirectory'
    ])
  })
})

describe('native preflight', () => {
  function fixture(run: (tree: string) => void) {
    const tree = realpathSync(mkdtempSync(join(tmpdir(), 'proof-electron-')))
    try {
      for (const name of ['electron', 'node-pty'])
        mkdirSync(join(tree, 'node_modules', name), { recursive: true })
      run(tree)
    } finally {
      rmSync(tree, { recursive: true })
    }
  }
  it.each(['/srv/agents/work/temp-code', '/srv/agents/docket-builds/abcdef', '/tmp/other'])(
    'rejects %s before attempting a rebuild',
    (tree) => {
      expect(() => boxNative(tree)).toThrow('private proof worktree')
    }
  )
  it('guards both the canonical tree and private dependencies in the shell before launch', () =>
    fixture((tree) => {
      const worktrees = join(tree, '.claude/worktrees')
      const build = join(tree, 'docket-builds/abcdef')
      const checkout = join(worktrees, 'proof')
      mkdirSync(build, { recursive: true })
      mkdirSync(checkout, { recursive: true })
      symlinkSync(tree, join(worktrees, 'main'))
      symlinkSync(join(tree, 'node_modules'), join(checkout, 'node_modules'))
      const script = readFileSync(join(import.meta.dirname, 'proof'), 'utf8')
        .replace('/srv/agents/home/.one-docket-proof', join(tree, 'scratch'))
        .replace('/srv/agents/work/temp-code/.claude/worktrees', worktrees)
      const check = (dir: string) =>
        spawnSync('bash', ['-c', script, 'proof', 'copy', dir, '18643'], { encoding: 'utf8' })
          .stderr
      for (const dir of [tree, build, join(worktrees, 'main')])
        expect(check(dir)).toContain('private proof worktree')
      expect(check(checkout)).toContain('private node_modules')
    }))
  it('rebuilds before the Linux check and blocks on failure', () =>
    fixture((tree) => {
      const run = vi.fn()
      checkNative(tree, 'linux', run)
      expect(run.mock.calls[0].slice(0, 2)).toEqual([
        join(tree, 'node_modules/.bin/electron-builder'),
        ['install-app-deps']
      ])
      expect(run.mock.calls[1]).toMatchObject([
        join(tree, 'node_modules/electron/dist/electron'),
        ['-e', expect.stringContaining("require('node-pty')")],
        { env: { ELECTRON_RUN_AS_NODE: '1' } }
      ])
      const fail = vi.fn(() => {
        throw Error('rebuild failed')
      })
      expect(() => checkNative(tree, 'linux', fail)).toThrow('rebuild failed')
      expect(fail).toHaveBeenCalledOnce()
    }))
  it('refuses to rebuild through shared node_modules', () =>
    fixture((tree) => {
      renameSync(join(tree, 'node_modules'), join(tree, 'shared'))
      symlinkSync('shared', join(tree, 'node_modules'))
      const run = vi.fn()
      expect(() => checkNative(tree, 'linux', run)).toThrow('private node_modules')
      expect(run).not.toHaveBeenCalled()
    }))
  it.each(['extra', '@scope/extra', 'binding-file'])(
    'refuses external native code in %s before rebuild',
    (name) =>
      fixture((tree) => {
        const outside = tree + '-other'
        mkdirSync(outside)
        try {
          const pkg = join(tree, 'node_modules', name)
          writeFileSync(join(outside, 'binding.gyp'), '{}')
          if (name === 'binding-file') {
            mkdirSync(pkg)
            symlinkSync(join(outside, 'binding.gyp'), join(pkg, 'binding.gyp'))
          } else {
            if (name.startsWith('@')) mkdirSync(join(tree, 'node_modules', '@scope'))
            symlinkSync(outside, pkg)
          }
          const run = vi.fn()
          expect(() => checkNative(tree, 'linux', run)).toThrow('outside the proof tree')
          expect(run).not.toHaveBeenCalled()
        } finally {
          rmSync(outside, { recursive: true })
        }
      })
  )
  it('runs the Mac postinstall only on failure and stops after the second probe', () =>
    fixture((tree) => {
      const first = vi.fn()
      checkNative(tree, 'darwin', first)
      expect(first).toHaveBeenCalledOnce()
      const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        for (const broken of [false, true]) {
          const run = vi
            .fn()
            .mockImplementationOnce(() => {
              throw Error('missing')
            })
            .mockReturnValueOnce(undefined)
          if (broken)
            run.mockImplementationOnce(() => {
              throw Error('still missing')
            })
          if (broken) expect(() => checkNative(tree, 'darwin', run)).toThrow('still missing')
          else checkNative(tree, 'darwin', run)
          expect(run.mock.calls[0][0]).toBe(
            join(tree, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
          )
          expect(run.mock.calls[1]).toEqual(['bun', ['run', 'postinstall']])
          expect(run.mock.calls[2]).toEqual(run.mock.calls[0])
          expect(run).toHaveBeenCalledTimes(3)
        }
      } finally {
        warn.mockRestore()
      }
    }))
})
