import { describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { destination, guardBuild, login, sshArgs, transport } from './mac-access.mjs'
import { compareMirror, compareTabs, expectedTabs, readRow } from './mac-compare.mjs'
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
