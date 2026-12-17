import { readFileSync } from 'node:fs'
import * as path from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { JSDOM } from 'jsdom'
import {
  policy,
  wall,
  checkCanary,
  checkMach,
  keyServices,
  probe,
  wrap,
  electron,
  tree
} from './mac-wall.mjs'
import { checkMarked, marked, validateSandbox } from './mac-check.mjs'
import { appArgs, restartRecord } from './mac.mjs'
import { refusal, openFiles, checkActivity } from './mac-watch.mjs'
import { listenerOwners, checkConnection } from './mac-ports.mjs'
import { rootsForSweep, sweepExempt } from './mac-sweep.mjs'
import { setting, target } from './mac-walk.mjs'

const home = '/Users/example'
const cache = '/private/var/folders/00/folder/C'
const temp = '/private/var/folders/00/folder/T'
const bundle = 'com.github.Electron'
const marker = 'a'.repeat(24)
const run = { pid: 101, marker }
const rules = policy(home, temp, cache, bundle)
const scratch = home + '/Library/Application Support/temp-code-od-proof'

describe('Mac proof sandbox', () => {
  it('denies writes before granting the exact scratch and Cocoa paths', () => {
    const lines = rules.text.split('\n')
    expect(lines[0]).toBe('(version 1)')
    expect(lines[1]).toBe('(allow default)')
    expect(rules.allowed).toEqual([
      scratch,
      home + '/od-proof-src',
      scratch + '/.od-proof/aliax',
      scratch + '/.od-proof/work',
      temp,
      cache,
      home + '/Library/Saved Application State/com.github.Electron.savedState',
      home + '/Library/Caches/com.github.Electron',
      home + '/Library/HTTPStorages/com.github.Electron'
    ])
    expect(lines.filter((line) => line.includes('network-outbound'))).toEqual([
      '(deny network-outbound)',
      '(allow network-outbound (remote ip "localhost:18643"))',
      '(allow network-outbound (remote ip "localhost:18644"))',
      '(allow network-outbound (remote ip "localhost:18645"))'
    ])
    expect(lines.at(-1)).toEqual('(deny appleevent-send)')
    expect(appArgs(rules, run)).toContain('--use-mock-keychain')
    expect(rules.text).not.toContain('IdeaProjects')
    expect(appArgs(rules, run).slice(0, 2)).toEqual(wrap(rules, electron, []).slice(0, 2))
    expect(appArgs(rules, run)).toContain('--no-sandbox')
    expect(appArgs(rules, run)).toContain('--one-docket-proof-run=' + marker)
  })
  it.each([true, false])(
    'denies unlisted writes and uses only the named temp directory (copy=%s)',
    (copyOnly) => {
      const current = policy(home, temp, cache, bundle, copyOnly)
      const paths = copyOnly ? rules.allowed.slice(0, 6) : rules.allowed
      const writes = current.text.split('\n').filter((line) => line.includes('file-write'))
      expect(writes).toEqual([
        '(deny file-write*)',
        '(allow file-write* (literal "/dev/null") ' +
          paths.map((p) => '(subpath "' + p + '")').join(' ') +
          ')'
      ])
      for (const path of [
        '/tmp',
        '/private/tmp',
        '/Users/Shared',
        '/usr/local',
        '/opt/homebrew',
        '/dev',
        '/private/var/folders'
      ])
        expect(writes[1]).not.toContain('(subpath "' + path + '")')
      expect(wrap(current, electron, [])).toEqual([
        '-p',
        current.text,
        '/usr/bin/env',
        'TMPDIR=' + temp + '/',
        electron
      ])
      expect(appArgs(current, run)).toContain('TMPDIR=' + temp + '/')
    }
  )
  it('rejects a broad, injected or unexpected grant and never falls back to Linux execution', () => {
    for (const bad of ['/', '/Users/..', '/Users/test"', '/Users/test\n', '/Users/owner/work'])
      expect(() => policy(bad, temp, cache, bundle)).toThrow()
    expect(() => policy(home, temp, home, bundle)).toThrow()
    expect(() => policy(home, cache, temp, bundle)).toThrow()
    expect(() => policy(home, temp, cache, 'com.example.RealApp')).toThrow()
    if (process.platform === 'linux') expect(wall).toThrow()
  })
  it('keeps source reads in a worker with no network exceptions', () => {
    const copy = policy(home, temp, cache, bundle, true).text
    const read = rules.text.split('\n').find((line) => line.startsWith('(deny file-read*'))
    for (const path of [
      'Library/Keychains',
      'Library/Cookies',
      'Library/Safari',
      'Library/Application Support/Google/Chrome',
      '.ssh',
      '.aliax',
      '.codex',
      '.config/gh',
      '.config/muse',
      '.cursor',
      '.gemini',
      '.orbstack/ssh',
      'Library/Application Support/Docket',
      'Library/Application Support/TempCode'
    ])
      expect(read).toContain(home + '/' + path)
    expect(read).toContain('/[.]claude')
    expect(read).toContain('Application Support/temp-code"')
    expect(rules.text).toContain('(allow file-read* (subpath "' + scratch + '"))')
    expect(rules.text).not.toContain('/Docket/docket.db')
    expect(copy).toContain('/Docket/docket.db')
    expect(copy).not.toContain('allow network-outbound')
    expect(copy).not.toContain('/Docket/harness')
    expect(copy).not.toContain('/Docket/Cookies')
  })
  it('blocks both Keychain IPC paths and rejects ambiguous Mach results', () => {
    expect(keyServices).toEqual(
      expect.arrayContaining(['com.apple.SecurityServer', 'com.apple.securityd.xpc'])
    )
    for (const service of keyServices)
      expect(rules.text).toContain('(deny mach-lookup (global-name "' + service + '"))')
    expect(() => checkMach('denied\n')).not.toThrow()
    for (const result of ['', 'not found', 'ok', 'denied with error'])
      expect(() => checkMach(result)).toThrow()
  })
  it('accepts only a scratch write and five EPERM refusals', () => {
    const success = {
      inside: true,
      home: 'EPERM',
      sharedTemp: 'EPERM',
      network: 'EPERM',
      loopback: 'EPERM',
      read: 'EPERM'
    }
    expect(() => checkCanary(success)).not.toThrow()
    for (const change of [
      { inside: false },
      { home: 'EACCES' },
      { sharedTemp: 'EACCES' },
      { sharedTemp: undefined },
      { read: 'ENOENT' },
      { read: 'allowed' },
      { loopback: 'ECONNREFUSED' },
      { loopback: 'ETIMEDOUT' },
      { network: 'ETIMEDOUT' },
      { network: 'ECONNREFUSED' },
      { home: null }
    ]) {
      expect(() => checkCanary({ ...success, ...change })).toThrow()
    }
  })
  it('never touches the network after an outside write succeeds', async () => {
    const net = { createConnection: vi.fn() }
    const fs = {
      mkdirSync: vi.fn(),
      rmdirSync: vi.fn(),
      writeFileSync: vi.fn(),
      unlinkSync: vi.fn()
    }
    await expect(probe(fs, net, scratch, home, marker, 51001)).rejects.toThrow('Home write')
    expect(fs.writeFileSync.mock.calls.map((c) => c[0])).toEqual([
      scratch + '/.od-canary-' + marker,
      home + '/.od-canary-' + marker
    ])
    expect(net.createConnection).not.toHaveBeenCalled()
  })
  it.each(['allowed', 'EACCES', 'ENOENT'])(
    'stops before the private read on a shared temp write result of %s',
    async (code) => {
      const net = { createConnection: vi.fn() }
      const fs = {
        mkdirSync: vi.fn(),
        rmdirSync: vi.fn(),
        unlinkSync: vi.fn(),
        openSync: vi.fn(),
        writeFileSync: vi.fn((path: string) => {
          if (path.startsWith(home + '/.od')) throw Object.assign(Error(), { code: 'EPERM' })
          if (path.startsWith('/private/tmp/') && code !== 'allowed')
            throw Object.assign(Error(), { code })
        })
      }
      await expect(probe(fs, net, scratch, home, marker, 51001)).rejects.toThrow(
        'Shared temporary write'
      )
      expect(fs.writeFileSync).toHaveBeenLastCalledWith('/private/tmp/.od-canary-' + marker, '', {
        flag: 'wx',
        mode: 0o600
      })
      expect(fs.openSync).not.toHaveBeenCalled()
      expect(net.createConnection).not.toHaveBeenCalled()
    }
  )
  it('fails before the network check on a private read or missing source', async () => {
    const net = { createConnection: vi.fn() }
    for (const code of ['ENOENT', 'EACCES', 'allowed']) {
      const fs = {
        mkdirSync: vi.fn(),
        rmdirSync: vi.fn(),
        unlinkSync: vi.fn(),
        closeSync: vi.fn(),
        writeFileSync: (path: string) => {
          if (!path.startsWith(scratch + '/')) throw Object.assign(Error(), { code: 'EPERM' })
        },
        openSync: () => {
          if (code === 'allowed') return 12
          throw Object.assign(Error(), { code })
        }
      }
      await expect(probe(fs, net, scratch, home, marker, 51001)).rejects.toThrow('Private read')
    }
    expect(net.createConnection).not.toHaveBeenCalled()
  })
  it.each(['connect', 'timeout', 'EPERM', 'ECONNREFUSED'])(
    'checks the canary response %s without making a real connection',
    async (response) => {
      const fs = {
        mkdirSync: vi.fn(),
        rmdirSync: vi.fn(),
        openSync: () => {
          throw Object.assign(Error(), { code: 'EPERM' })
        },
        writeFileSync: (path: string) => {
          if (!path.startsWith(scratch + '/')) throw Object.assign(Error(), { code: 'EPERM' })
        },
        unlinkSync: vi.fn()
      }
      const destinations: unknown[] = []
      const net = {
        createConnection: (args: unknown) => {
          destinations.push(args)
          const sock = Object.assign(new EventEmitter(), {
            destroy: vi.fn(),
            setTimeout: (_ms: number, cb: () => void) =>
              queueMicrotask(() => {
                if (response === 'timeout') cb()
                else if (response === 'connect') sock.emit('connect')
                else sock.emit('error', { code: response })
              })
          })
          return sock
        }
      }
      const task = probe(fs, net, scratch, home, marker, 51001).then(checkCanary)
      if (response === 'EPERM') await expect(task).resolves.toBeUndefined()
      else await expect(task).rejects.toThrow()
      expect(destinations[0]).toEqual({ host: '127.0.0.1', port: 51001 })
      if (response === 'EPERM') expect(destinations[1]).toEqual({ host: '192.0.2.1', port: 443 })
    }
  )
})

describe('proof process checks', () => {
  const ready = 'p401\nn127.0.0.1:18643\np101\nn127.0.0.1:18644\nn127.0.0.1:18645'
  const bound = { ...run, tunnel: 401 }
  const owners = listenerOwners(ready, bound, [101], true)
  it('requires the marked app and tunnel to own all three exact listeners', () => {
    for (const output of [
      ready.replace('401', '402'),
      ready.replace('101', '102'),
      ready.replace(':18645', ':7677'),
      ready.replace('127.0.0.1', '*'),
      ready + '\np402\nn127.0.0.1:18643',
      ready.slice(0, ready.lastIndexOf('\n'))
    ])
      expect(() => listenerOwners(output, bound, [101], true)).toThrow()
    expect(() => listenerOwners('p401\nn127.0.0.1:18643', bound, [], false)).not.toThrow()
    expect(() => listenerOwners(ready, bound, [], false)).toThrow()
  })
  it('blocks foreign loopback ports without rejecting accepted requests', () => {
    expect(() => checkConnection('127.0.0.1:18645->127.0.0.1:52400', 101, owners)).not.toThrow()
    expect(() => checkConnection('127.0.0.1:18645->127.0.0.1:52400', 103, owners)).toThrow()
    expect(() => checkConnection('127.0.0.1:52400->127.0.0.1:7677', 101, owners)).toThrow()
    expect(() => checkConnection('127.0.0.1:52400->127.0.0.1:18645', 103, new Map())).toThrow()
    expect(() => checkConnection('127.0.0.1:52400->127.0.0.1:18645', 103, owners)).not.toThrow()
  })
  const ps =
    '101 1 Electron --one-docket-proof-run=' +
    marker +
    '\n104 103 grandchild\n103 101 helper\n106 1 ' +
    tree +
    '/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper\n106 1 OD_APP_MARKER=' +
    marker +
    '\n108 1 other Electron'
  it('requires a positive sandbox_check(pid,NULL,0) for the main process and each helper', () => {
    const check = vi.fn(() => 1)
    const pids = checkMarked(run, (ids: number[]) => validateSandbox(ids, check), ps)
    expect(pids.sort()).toEqual([101, 103, 104, 106])
    for (const pid of pids) expect(check).toHaveBeenCalledWith(pid, null, 0)
    for (const value of [0, -1, NaN, undefined])
      expect(() => validateSandbox(pids, (pid: number) => (pid === 103 ? value : 1))).toThrow('103')
    expect(() => checkMarked(run, check, '103 1 helper')).toThrow()
    expect(() => validateSandbox([], check)).toThrow()
    expect(() => validateSandbox([1], check)).toThrow()
    expect(marked('101 1 Electron --one-docket-proof-run=' + marker + 'x', marker)).toEqual([])
  })
  it('accepts only the prior marked PID and offset on app Restart', () => {
    expect(() => restartRecord(run, 101, 400, run)).not.toThrow()
    for (const request of [
      { pid: 102, marker },
      { pid: 101, marker: 'b'.repeat(24) }
    ])
      expect(() => restartRecord(run, 101, 400, request)).toThrow()
    expect(() => restartRecord(run, 101, 0, run)).toThrow()
    expect(() => restartRecord(run, 102, 400, run)).toThrow()
  })
  it('matches both kernel-reported and direct denials', () => {
    const pids = new Set([101])
    expect(
      refusal(
        { eventMessage: 'Sandbox: tool(101) deny(1) file-write-create /Volumes/private' },
        pids
      )
    ).toBe(true)
    expect(refusal({ processID: 101, eventMessage: 'deny network-outbound' }, pids)).toBe(true)
    expect(
      refusal({ eventMessage: 'Sandbox: Electron Helper(942) deny(1) mach-lookup' }, pids)
    ).toBe(true)
    expect(refusal({ eventMessage: 'Sandbox: tool(201) deny(1) file-read-data' }, pids)).toBe(false)
    expect(refusal({ processID: 101, eventMessage: 'allow operation' }, pids)).toBe(false)
  })
  it('stops on a nonlocal connection, a missed PID or a home path outside an allowed subtree', () => {
    const safe = 'p101\nn' + scratch + '/docket.db\np103\nn127.0.0.1:5000->127.0.0.1:18643'
    expect(() => openFiles(safe, [101, 103], rules, owners)).not.toThrow()
    expect(() => openFiles(safe, [101, 104], rules, owners)).toThrow()
    for (const path of [
      scratch + '-other/file',
      home + '/IdeaProjects/temp-code',
      home + '/Library/Caches/other',
      '127.0.0.1:42->192.0.2.1:443',
      '127.0.0.1:49170->127.0.0.1:7677'
    ]) {
      expect(() => openFiles(safe + '\nn' + path, [101, 103], rules, owners)).toThrow()
    }
  })
  it('rejects installed activation and new windows or installed processes', () => {
    const initial = { front: 55, installed: [105], windows: [[105, 2]] }
    expect(() => checkActivity(initial, initial)).not.toThrow()
    for (const now of [
      { front: 105 },
      {
        windows: [
          [105, 2],
          [105, 3]
        ]
      },
      { installed: [105, 201] }
    ])
      expect(() => checkActivity(initial, { ...initial, ...now })).toThrow()
  })
  it('ignores only named OS metadata, never arbitrary checkout or job writes', () => {
    for (const path of [
      home + '/Work/.DS_Store',
      cache + '/metadata',
      temp + '/temporary',
      '/Volumes/Drive/.Spotlight-V100/index',
      '/Volumes/Drive/.fseventsd/file',
      home + '/Library/HTTPStorages/com.github.Electron/data'
    ])
      expect(sweepExempt(path, rules)).toBe(true)
    for (const path of [
      home + '/IdeaProjects/temp-code/.git/index',
      home + '/Library/Caches/com.github.Electron-other/db',
      home + '/Work/build/file',
      '/Volumes/Drive/job/.fseventsd/log',
      home + '/Library/Keychains/login.keychain-db'
    ])
      expect(sweepExempt(path, rules)).toBe(false)
  })
  it('keeps original checkout and job paths for the cross-check and excludes broad roots', () => {
    expect(
      rootsForSweep(
        [
          { path: home },
          { path: '~/Work/job' },
          { path: '~/Work/job' },
          { path: '/Volumes/Drive/repo' },
          { path: '/Volumes' },
          { path: '/' }
        ],
        home
      )
    ).toEqual([home + '/IdeaProjects/temp-code', home + '/Work/job', '/Volumes/Drive/repo'])
  })
  it('never clicks an enclosing link or accepts a second page', () => {
    const doc = new JSDOM(
      '<section><h2>Window</h2><div data-setting="general.oneDocket"><a href="docket://test"><button role="switch" aria-label="One Docket" aria-checked="false"></button></a></div></section>'
    ).window.document
    vi.stubGlobal('document', doc)
    try {
      const press = vi.fn()
      doc.addEventListener('click', press)
      expect(setting('flip', false)).toBe(false)
      expect(press).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
    expect(() =>
      target(
        [
          {
            type: 'page',
            url: 'tempcode-app://renderer/index.html',
            webSocketDebuggerUrl: 'ws://127.0.0.1:15678/devtools/page/p'
          },
          { type: 'page', url: 'about:blank' }
        ],
        15678
      )
    ).toThrow()
  })
})

describe('proof-only Electron entry', () => {
  function entry(allowed: boolean, mockKeychain = true) {
    const listen = vi.fn()
    class Server extends EventEmitter {}
    Object.defineProperty(Server.prototype, 'listen', { value: listen, writable: true })
    const native = vi.fn()
    const exit = vi.fn()
    const app = Object.assign(new EventEmitter(), {
      commandLine: { hasSwitch: (s: string) => mockKeychain && s === 'use-mock-keychain' },
      setAppPath: vi.fn(),
      setName: vi.fn(),
      relaunch: native,
      exit
    })
    const shell = { openExternal: native, openPath: native }
    const loaded = vi.fn()
    const writes = vi.fn()
    const fs = {
      readFileSync: () =>
        JSON.stringify({ marker, at: Date.now() + 1, pids: allowed ? [101] : [] }),
      writeFileSync: writes
    }
    const runEntry = () =>
      runInNewContext(readFileSync(path.join(import.meta.dirname, 'mac-electron.cjs'), 'utf8'), {
        __dirname: import.meta.dirname,
        process: {
          env: {
            TEMP_CODE_USER_DATA: scratch,
            OD_LOCAL_PORT: '18645',
            OD_APP_MARKER: marker,
            TEMP_CODE_ONE_DOCKET_PROOF: '1'
          },
          argv: ['electron', '--one-docket-proof-run=' + marker],
          pid: 101
        },
        setInterval: () => ({ unref: () => {} }),
        Atomics: {
          wait: () => {
            throw Error('Waiting for the watcher')
          }
        },
        require: (id: string) => {
          if (id === 'electron') return { app, shell }
          if (id === 'node:http') return { Server }
          if (id === 'node:path') return path
          if (id === 'node:fs') return fs
          if (id === tree + '/package.json') return { name: 'temp-code' }
          if (id === tree + '/out/main/boot.js') return loaded()
          throw Error('Unexpected load')
        }
      })
    return { runEntry, app, shell, loaded, native, exit, writes, Server, listen }
  }
  it('refuses a launch without the mock keychain and pins only the upgrade listener', () => {
    expect(entry(true, false).runEntry).toThrow('Not a proof')
    const { runEntry, Server, listen } = entry(true)
    runEntry()
    const server = new Server() as EventEmitter & { listen: (port: number, host: string) => void }
    server.listen(0, '127.0.0.1')
    server.on('upgrade', () => {})
    server.listen(0, '127.0.0.1')
    server.listen(0, '127.0.0.1')
    expect(listen.mock.calls.map((args) => args[0])).toEqual([0, 18645, 0])
  })
  it('keeps product code behind the PID check', () => {
    const { runEntry, loaded } = entry(false)
    expect(runEntry).toThrow('Waiting for the watcher')
    expect(loaded).not.toHaveBeenCalled()
  })
  it('records only the marked restart and never uses native relaunch or external shell launches', () => {
    const { runEntry, app, shell, loaded, native, exit, writes } = entry(true)
    runEntry()
    expect(loaded).toHaveBeenCalledOnce()
    app.relaunch({ args: ['--one-docket-proof-run=' + marker] })
    expect(writes.mock.calls[0][0]).toBe(scratch + '/.od-proof/restart.json')
    expect(JSON.parse(writes.mock.calls[0][1])).toEqual({ marker, pid: 101 })
    expect(() => app.relaunch({ execPath: '/Applications/Docket.app' })).toThrow()
    expect(() => shell.openExternal('docket://test')).toThrow()
    expect(() => app.emit('open-url')).toThrow()
    app.emit('browser-window-created')
    expect(() => app.emit('browser-window-created')).toThrow()
    expect(exit).toHaveBeenCalledTimes(4)
    expect(native).not.toHaveBeenCalled()
  })
})
