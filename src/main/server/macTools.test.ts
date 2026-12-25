import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest'
import type { ServerFrame } from '@shared/contract'
import {
  MAC_TOOL_DESCRIPTIONS,
  MAC_TOOL_PARAMS,
  MacBridgeRequestSchemas,
  macToolDescriptions,
  type MacBridgePush,
  workMustAsk,
  type MacCallParams,
  type MacCallThread
} from '@shared/contract-macbridge'
import type { SessionMeta } from '@shared/events'
import {
  MacThreadTokens,
  MacTools,
  landingName,
  rebootWhenSettled,
  withMacTools,
  macToolsHooks,
  MAC_TOOLS,
  macCallLine
} from './macTools'
import { MAC_AWAY_REFUSAL, MAC_AWAY_REFUSAL_LEGACY } from './awayPrompts'
import { MAC_BY_NAME_SINCE, MAC_JOB_TOOLS, MAC_NOT_FOR_WORKSPACE, MAC_USED_PREFIX, type MacToolsDeps } from './macTools'
import { MAC_JOB_TOOL_PARAMS } from '@shared/contract-macjobs'
import { macBridgeLandingDir } from './macBridgeLanding'
import { workFloor } from './remote/macBridgeRules'
import {
  PeerCalls,
  servePeerCall,
  handlePeerRequest,
  type PeerCallHandler
} from './remote/peerCalls'
import { loadClaudeSdk } from './claudeSdk'

// The in-process servers build from the SDK a Claude start loads (claudeSdk.ts).
beforeAll(() => loadClaudeSdk())

/** Set: the Work thread's workspace may use the Mac (its Work settings name it). */
const farDesktop = vi.hoisted(() => ({ allow: false }))
vi.mock('./work/scope', async (importOriginal) => {
  const real = await importOriginal<typeof import('./work/scope')>()
  return { ...real, confirmFarDesktop: (...a: Parameters<typeof real.confirmFarDesktop>) => farDesktop.allow || real.confirmFarDesktop(...a), mayUseFarDesktop: (...a: Parameters<typeof real.mayUseFarDesktop>) => farDesktop.allow || real.mayUseFarDesktop(...a) }
})

const dir = mkdtempSync(join(tmpdir(), 'tc-mactools-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id,
    parentId: null,
    projectId: null,
    workspaceId: null,
    title: `T ${id}`,
    status: 'idle',
    permission: 'safe',
    ...extra
  }) as SessionMeta

function setup(
  handler: PeerCallHandler = async () => 'ok',
  opts: { register?: boolean; home?: string; resources?: MacToolsDeps['resources']; awayNoticed?: MacToolsDeps['awayNoticed'] } = {}
) {
  const settings = new Map<string, string>()
  const sessions = new Map<string, SessionMeta>([
    ['root', meta('root', { projectId: 'p1' })],
    ['child', meta('child', { parentId: 'root', projectId: 'p1' })],
    ['loose', meta('loose')],
    ['ws', meta('ws', { workspaceId: 'w1' })],
    ['work', meta('work', { workspaceId: 'w1', scope: 'work' })]
  ])
  const calls = new PeerCalls('env_box', () => {})
  const tokens = new MacThreadTokens('ab'.repeat(16))
  const reboots: string[] = []
  const pushes: MacBridgePush[] = []
  const socket = {
    connection: 1,
    keyId: 'k',
    remote: true,
    send: (frame: ServerFrame) => {
      if (!('push' in frame) || frame.push !== 'peer.call') return
      pushes.push(frame as MacBridgePush)
      void servePeerCall(
        frame as Extract<MacBridgePush, { push: 'peer.call' }>,
        'env_box',
        handler,
        async (m, p) =>
          handlePeerRequest(calls, socket, { method: m, params: p } as Parameters<
            typeof handlePeerRequest
          >[2])
      )
    }
  }
  if (opts.register !== false)
    handlePeerRequest(calls, socket, {
      method: 'peer.register',
      params: {
        from: 'env_mac',
        offers: ['mac-bridge'],
        ...(opts.home ? { home: opts.home } : {})
      }
    })
  const tools = new MacTools({
    store: {
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v))
    },
    sessions: { get: (id) => sessions.get(id) ?? null },
    landing: {
      getProject: (id) => (id === 'p1' ? { cwd: join(dir, 'proj') } : null),
      getWorkspace: (id) => (id === 'w1' ? { path: join(dir, 'ws') } : null)
    },
    dataDir: join(dir, 'data'),
    calls,
    tokens,
    reboot: (id) => reboots.push(id),
    log: () => {},
    ...(opts.resources ? { resources: opts.resources } : {}),
    ...(opts.awayNoticed ? { awayNoticed: opts.awayNoticed } : {})
  })
  return { tools, tokens, settings, reboots, pushes, calls, sessions }
}

describe('MacThreadTokens', () => {
  it('one token per thread; a seed fixes the key, otherwise it is random per process', () => {
    const a = new MacThreadTokens('ab'.repeat(16))
    const b = new MacThreadTokens('ab'.repeat(16))
    expect(a.tokenFor('s1')).toBe(b.tokenFor('s1'))
    expect(a.tokenFor('s1')).not.toBe(a.tokenFor('s2'))
    expect(new MacThreadTokens().tokenFor('s1')).not.toBe(new MacThreadTokens().tokenFor('s1'))
    expect(a.check('s1', a.tokenFor('s1'))).toBe(true)
    expect(a.check('s2', a.tokenFor('s1'))).toBe(false)
    expect(a.check('s1', 'x')).toBe(false)
    expect(a.check('s1', undefined)).toBe(false)
  })
  it('a purpose makes tokens of its own and leaves the mac bridge tokens as they were', () => {
    const seed = 'ab'.repeat(16)
    const mac = new MacThreadTokens(seed)
    const computer = new MacThreadTokens(seed, 'computer')
    expect(new MacThreadTokens(seed, 'mac-bridge').tokenFor('s1')).toBe(mac.tokenFor('s1'))
    expect(computer.tokenFor('s1')).not.toBe(mac.tokenFor('s1'))
    expect(computer.check('s1', mac.tokenFor('s1'))).toBe(false)
    expect(computer.check('s1', computer.tokenFor('s1'))).toBe(true)
  })
  it('the seed is honoured only for an isolated instance', () => {
    const seed = 'cd'.repeat(16)
    const fixed = new MacThreadTokens(seed).tokenFor('s')
    expect(MacThreadTokens.fromEnv({ TEMP_CODE_MAC_TOKEN_SEED: seed }).tokenFor('s')).not.toBe(
      fixed
    )
    expect(
      MacThreadTokens.fromEnv({
        TEMP_CODE_MAC_TOKEN_SEED: seed,
        TEMP_CODE_USER_DATA: '/tmp/x'
      }).tokenFor('s')
    ).toBe(fixed)
  })
})

describe('MacTools gate', () => {
  it('a wrong or missing token is refused before anything else', async () => {
    const { tools, tokens } = setup()
    tools.setThread('root', 'env_mac')
    await expect(tools.call('root', 'nope', 'mac.listDir', { path: '/x' })).rejects.toThrow(
      /needs this thread's own token/
    )
    await expect(
      tools.call('root', tokens.tokenFor('loose'), 'mac.listDir', { path: '/x' })
    ).rejects.toThrow(/own token/)
    await expect(tools.call('root', undefined, 'mac.listDir', { path: '/x' })).rejects.toThrow(
      /own token/
    )
  })

  it("a thread a thread starts takes its starter's Mac, until he turns it off there", () => {
    const { tools, sessions } = setup(async () => ({}))
    sessions.set('started', { ...sessions.get('root')!, id: 'started', parentId: null, startedBy: 'child' })
    expect(tools.macPeerOf('started').macPeer).toBeNull()
    tools.setThread('root', 'env_mac')
    expect(tools.macPeerOf('started')).toEqual({ macPeer: 'env_mac', inherited: true })
    tools.setThread('started', null)
    expect(tools.macPeerOf('started')).toEqual({ macPeer: null, inherited: false })
    sessions.set('next', { ...sessions.get('root')!, id: 'next', parentId: 'started' })
    expect(tools.macPeerOf('next')).toEqual({ macPeer: null, inherited: false })
    expect(tools.macPeerOf('child').macPeer).toBe('env_mac')
    tools.setThread('started', 'env_mac')
    expect(tools.macPeerOf('started').macPeer).toBe('env_mac')
  })

  it('off unless the thread or an ancestor names a Mac', async () => {
    const { tools, tokens } = setup()
    await expect(
      tools.call('root', tokens.tokenFor('root'), 'mac.listDir', { path: '/x' })
    ).rejects.toThrow(/off for this thread/)
    expect(tools.bridgeEnv('root')).toEqual({})
    tools.setThread('root', 'env_mac')
    expect(tools.macPeerOf('child')).toEqual({ macPeer: 'env_mac', inherited: true })
    expect(tools.bridgeEnv('child')).toEqual({ TEMP_CODE_MAC_TOKEN: tokens.tokenFor('child') })
    expect(tools.enabled('loose')).toBe(false)
    await expect(
      tools.call('child', tokens.tokenFor('child'), 'mac.listDir', { path: '/x' })
    ).resolves.toBe('ok')
  })

  it.each([MAC_AWAY_REFUSAL, MAC_AWAY_REFUSAL_LEGACY])('writes one skipped row when the Mac refuses for its away person (%s)', async (words) => {
    const awayNoticed = vi.fn()
    const { tools, tokens } = setup(async () => {
      throw new Error(words)
    }, { awayNoticed })
    tools.setThread('root', 'env_mac')
    await expect(tools.call('root', tokens.tokenFor('root'), 'mac.run', { argv: ['bun', 'test'] })).rejects.toThrow(words)
    expect(awayNoticed).toHaveBeenCalledTimes(1)
    expect(awayNoticed).toHaveBeenCalledWith('root', 'approval', 'Run bun test?')
    expect(macCallLine('mac.readFile', { path: '/Users/me/notes.md' })).toBe('Read notes.md?')
    expect(macCallLine('mac.writeFile', { path: '/Users/me/out.txt' })).toBe('Create out.txt?')
  })

  it('writes one allowed row when the reply carries the away mark, and the caller still gets the bare result', async () => {
    const awayNoticed = vi.fn()
    const { tools, tokens } = setup(async (_method, _params, ctx) => {
      ctx.markAway?.()
      ctx.markAway?.()
      return { stdout: 'ok\n' }
    }, { awayNoticed })
    tools.setThread('root', 'env_mac')
    await expect(tools.call('root', tokens.tokenFor('root'), 'mac.readFile', { path: '/Users/me/notes.md' })).resolves.toEqual({ stdout: 'ok\n' })
    expect(awayNoticed.mock.calls).toEqual([['root', 'allowed', 'Read notes.md?']])
  })

  it('writes the allowed row on an error reply that carries the mark (an allowed read of a missing file)', async () => {
    const awayNoticed = vi.fn()
    const { tools, tokens } = setup(async (_method, _params, ctx) => {
      ctx.markAway?.()
      throw new Error('ENOENT: no such file')
    }, { awayNoticed })
    tools.setThread('root', 'env_mac')
    await expect(tools.call('root', tokens.tokenFor('root'), 'mac.readFile', { path: '/Users/me/gone.md' })).rejects.toThrow('ENOENT')
    expect(awayNoticed.mock.calls).toEqual([['root', 'allowed', 'Read gone.md?']])
  })

  it('writes no away row for any other refusal', async () => {
    const awayNoticed = vi.fn()
    const { tools, tokens } = setup(async () => {
      throw new Error('denied at the Mac')
    }, { awayNoticed })
    tools.setThread('root', 'env_mac')
    await expect(tools.call('root', tokens.tokenFor('root'), 'mac.listDir', { path: '/x' })).rejects.toThrow('denied')
    expect(awayNoticed).not.toHaveBeenCalled()
  })

  it('a toggle reboots the thread only when it changes', () => {
    const { tools, reboots } = setup()
    tools.setThread('root', 'env_mac')
    tools.setThread('root', 'env_mac')
    expect(tools.threadState('root')).toMatchObject({
      macPeer: 'env_mac',
      inherited: false,
      online: true,
      registered: ['env_mac']
    })
    tools.setThread('root', null)
    expect(reboots).toEqual(['root', 'root'])
    expect(() => tools.setThread('ghost', 'env_mac')).toThrow(/unknown session/)
  })

  it("says a Work thread's scope on every call that may ask the Mac, a background job's and its resources' included: the Mac's Away reads the Work switch for it", async () => {
    farDesktop.allow = true
    try {
      const sent: { method: string; thread: unknown }[] = []
      const { tools, tokens } = setup(async (method, params) => {
        sent.push({ method, thread: (params as { thread: unknown }).thread })
        return method === 'mac.jobStart' ? { jobId: 'j1', pty: false } : 'ok'
      })
      tools.setThread('work', 'env_mac')
      const token = tokens.tokenFor('work')
      await tools.call('work', token, 'mac.readFile', { path: '/x' })
      await tools.call('work', token, 'mac.run', { argv: ['ls'], background: true })
      expect(sent.map((c) => c.method)).toEqual(['mac.readFile', 'mac.jobStart'])
      for (const c of sent) expect(c.thread).toMatchObject({ id: 'work', scope: 'work' })
    } finally {
      farDesktop.allow = false
    }
  })

  it("says the same of a job's thread in a repo, so the Mac asks for its `sudo` and its mail scripts", async () => {
    farDesktop.allow = true
    try {
      const sent: MacCallThread[] = []
      const { tools, tokens, sessions } = setup(async (method, params) => {
        sent.push((params as { thread: MacCallThread }).thread)
        return method === 'mac.jobStart' ? { jobId: 'j1', pty: false } : 'ok'
      })
      sessions.set('repo', meta('repo', { permission: 'auto', linkFrom: { host: 'env_box', workspaceId: 'job', by: 'thread', projectSector: 'purdue' } } as Partial<SessionMeta>))
      tools.setThread('repo', 'env_mac')
      const token = tokens.tokenFor('repo')
      await tools.call('repo', token, 'mac.run', { argv: ['sudo', 'ls'] })
      await tools.call('repo', token, 'mac.run', { argv: ['sudo', 'ls'], background: true })
      expect(sent).toHaveLength(2)
      for (const thread of sent) expect(workMustAsk(thread, workFloor({ argv: ['sudo', 'ls'], cwd: '/' }, '/Users/x')), 'asks him').toBe(true)
    } finally {
      farDesktop.allow = false
    }
  })

  it("refuses a Work thread's every Mac call, the bridge's included, while its workspace may not use that Mac, and asks the Mac nothing", async () => {
    const { tools, tokens, pushes } = setup()
    tools.setThread('work', 'env_mac')
    const token = tokens.tokenFor('work')
    await expect(tools.call('work', token, 'mac.readFile', { path: '/x' })).rejects.toThrow(MAC_NOT_FOR_WORKSPACE)
    await expect(tools.call('work', token, 'mac.run', { argv: ['ls'], background: true })).rejects.toThrow(MAC_NOT_FOR_WORKSPACE)
    await expect(tools.callJob('work', token, 'mac.jobRead', { jobId: 'j1', afterOffset: 0 })).rejects.toThrow(MAC_NOT_FOR_WORKSPACE)
    await expect(tools.handle({ id: '1', method: 'mac.listDir', params: { sessionId: 'work', token, path: '/' } } as never)).rejects.toThrow(MAC_NOT_FOR_WORKSPACE)
    expect(pushes).toEqual([])
    // a code thread on the same Mac is as it was
    tools.setThread('ws', 'env_mac')
    expect(await tools.call('ws', tokens.tokenFor('ws'), 'mac.readFile', { path: '/x' })).toBe('ok')
  })

  it('answers Mac offline when no Mac registered', async () => {
    const { tools, tokens } = setup(async () => 'x', { register: false })
    tools.setThread('root', 'env_mac')
    expect(tools.threadState('root').online).toBe(false)
    await expect(
      tools.call('root', tokens.tokenFor('root'), 'mac.readFile', { path: '/x' })
    ).rejects.toThrow(/Mac offline/)
  })

  it('tells the resources ledger of every mac.run result, job start and job read, with the Mac home', async () => {
    const seen: string[] = []
    const resources: NonNullable<MacToolsDeps['resources']> = {
      observeMacRun: (sid, mac, args, result, home) => seen.push(`run ${sid} ${mac} ${JSON.stringify(args)} ${result.exitCode} ${home}`),
      observeJobStart: (sid, mac, jobId, args, home) => seen.push(`start ${sid} ${mac} ${jobId} ${JSON.stringify(args)} ${home}`),
      observeJobRead: (jobId, r) => seen.push(`read ${jobId} ${r.output} ${r.running}`)
    }
    const { tools, tokens } = setup(
      async (method, params) => {
        const args = (params as { args: Record<string, unknown> }).args
        if (method === 'mac.run') return { exitCode: 0, signal: null, stdout: 'ok', stderr: '', truncated: false, timedOut: false, durationMs: 1 }
        if (method === 'mac.jobStart') return { jobId: 'j1', pty: false }
        if (method === 'mac.jobRead') return { jobId: args.jobId, offset: 0, nextOffset: 2, output: 'hi', skipped: 0, running: true, stdinOpen: true, exitCode: null, signal: null }
        return null
      },
      { home: '/Users/mac', resources }
    )
    tools.setThread('root', 'env_mac')
    await tools.call('child', tokens.tokenFor('child'), 'mac.run', { argv: ['git', 'worktree', 'add', 'x'], cwd: '~/r' })
    await tools.call('child', tokens.tokenFor('child'), 'mac.run', { command: 'xcrun simctl create a b', background: true })
    await tools.callJob('child', tokens.tokenFor('child'), 'mac.jobRead', { jobId: 'j1', afterOffset: 0 })
    expect(seen).toEqual([
      'run child env_mac {"argv":["git","worktree","add","x"],"cwd":"~/r"} 0 /Users/mac',
      'start child env_mac j1 {"command":"xcrun simctl create a b"} /Users/mac',
      'read j1 hi true'
    ])
  })

  it('forwards the thread, the args and a deadline that covers the approval and the timeout', async () => {
    const { tools, tokens, pushes } = setup(async (method, params) => ({ method, params }))
    tools.setThread('root', 'env_mac')
    const out = (await tools.call('root', tokens.tokenFor('root'), 'mac.run', {
      argv: ['ls'],
      timeoutMs: 5_000
    })) as { params: unknown }
    expect(out.params).toEqual({
      thread: { id: 'root', title: 'T root', permission: 'safe' },
      args: { argv: ['ls'], timeoutMs: 5_000 }
    })
    const push = pushes[0] as Extract<MacBridgePush, { push: 'peer.call' }>
    expect(push.deadlineMs).toBe(10 * 60_000 + 5_000 + 30_000)
    await expect(
      tools.call('root', tokens.tokenFor('root'), 'mac.run', { argv: ['ls'], command: 'ls' })
    ).rejects.toThrow(/one of them/)
  })

  it("fetchFile lands the file in the thread's landing dir, never overwriting", async () => {
    const body = Buffer.from('fetched bytes')
    const { tools, tokens } = setup(async () => ({
      name: '../../etc/evil.txt',
      size: body.length,
      mtime: 1,
      dataBase64: body.toString('base64')
    }))
    tools.setThread('root', 'env_mac')
    const first = (await tools.call('root', tokens.tokenFor('root'), 'mac.fetchFile', {
      path: '/Users/me/evil.txt'
    })) as { path: string; size: number }
    expect(first.path).toBe(join(dir, 'proj', '.temp-code', 'attachments', 'root', 'evil.txt'))
    expect(readFileSync(first.path, 'utf8')).toBe('fetched bytes')
    const second = (await tools.call('root', tokens.tokenFor('root'), 'mac.fetchFile', {
      path: '/Users/me/evil.txt'
    })) as { path: string }
    expect(second.path).toBe(join(dir, 'proj', '.temp-code', 'attachments', 'root', 'evil (1).txt'))
  })

  it('a damaged file is refused and nothing lands', async () => {
    const { tools, tokens } = setup(async () => ({
      name: 'x.bin',
      size: 99,
      mtime: 1,
      dataBase64: Buffer.from('short').toString('base64')
    }))
    tools.setThread('loose', 'env_mac')
    await expect(
      tools.call('loose', tokens.tokenFor('loose'), 'mac.fetchFile', { path: '/x.bin' })
    ).rejects.toThrow(/damaged/)
    expect(existsSync(join(dir, 'data', 'attachments', 'loose', 'x.bin'))).toBe(false)
  })
})

describe('MacTools: pause reaches the Mac (macPause.ts)', () => {
  it("a paused thread's command waits on the box and is refused once its timeout would have passed; a read goes marked paused; thread.get counts the hold", async () => {
    const seen: { method: string; thread: unknown }[] = []
    const { tools, tokens, sessions } = setup(async (method, params) => {
      seen.push({ method, thread: (params as MacCallParams).thread })
      return { method }
    })
    tools.setThread('root', 'env_mac')
    sessions.set('root', { ...sessions.get('root')!, status: 'paused' })
    tools.pause.onStatus('root', 'paused')
    const held = tools.call('child', tokens.tokenFor('child'), 'mac.run', { argv: ['make'], timeoutMs: 1_000 })
    expect(tools.threadState('root').held).toBe(1)
    expect(tools.threadState('child').held).toBe(1)
    const read = (await tools.call('child', tokens.tokenFor('child'), 'mac.listDir', { path: '/tmp' })) as { method: string }
    expect(read.method).toBe('mac.listDir')
    expect(seen).toEqual([
      { method: 'mac.held', thread: { id: 'child', title: 'T child' } },
      { method: 'mac.listDir', thread: { id: 'child', title: 'T child', permission: 'safe', paused: true } }
    ])
    await expect(held).rejects.toThrow('refused: the thread is paused')
    expect(tools.threadState('root').held).toBe(0)
  })

  it("a call out on the Mac answers 'cancelled: the thread was paused' the moment the thread pauses; resume sends what was held", async () => {
    const gate: { release?: () => void } = {}
    const seen: string[] = []
    const { tools, tokens } = setup(async (method) => {
      seen.push(method)
      if (method === 'mac.run') await new Promise<void>((ok) => (gate.release = ok))
      return { method }
    })
    tools.setThread('root', 'env_mac')
    const out = tools.call('root', tokens.tokenFor('root'), 'mac.run', { argv: ['sleep', '30'] })
    await new Promise((ok) => setTimeout(ok, 5))
    tools.pause.onStatus('root', 'paused')
    await expect(out).rejects.toThrow('cancelled: the thread was paused')
    expect(seen).toEqual(['mac.run', 'mac.cancel'])
    const later = tools.call('root', tokens.tokenFor('root'), 'mac.writeFile', { path: '/tmp/x', text: 'hi' })
    expect(seen).toEqual(['mac.run', 'mac.cancel', 'mac.held'])
    tools.pause.onStatus('root', 'running')
    gate.release?.()
    expect(await later).toEqual({ method: 'mac.writeFile' })
    expect(seen.slice(3).sort()).toEqual(['mac.held', 'mac.writeFile'])
  })
})

describe('macBridgeLandingDir', () => {
  it('project cwd, else workspace path, else userData', () => {
    const lookup = {
      getProject: (id: string) => (id === 'p1' ? { cwd: '/repo' } : null),
      getWorkspace: (id: string) => (id === 'w1' ? { path: '/ws' } : null)
    }
    expect(
      macBridgeLandingDir({ id: 's', projectId: 'p1', workspaceId: 'w1' }, lookup, '/data')
    ).toBe('/repo/.temp-code/attachments/s')
    expect(
      macBridgeLandingDir({ id: 's', projectId: null, workspaceId: 'w1' }, lookup, '/data')
    ).toBe('/ws/.temp-code/attachments/s')
    expect(
      macBridgeLandingDir({ id: 's', projectId: null, workspaceId: null }, lookup, '/data')
    ).toBe('/data/attachments/s')
  })
  it('landing names are base names only', () => {
    expect(landingName('../../x')).toBe('x')
    expect(landingName('.hidden')).toBe('_hidden')
    expect(landingName('a\nb')).toBe('a_b')
    expect(landingName('')).toBe('file')
  })
})

describe("the Mac's home in the tool text", () => {
  const registerFrame = (params: unknown): boolean =>
    MacBridgeRequestSchemas.some(
      (s) => s.safeParse({ id: '1', method: 'peer.register', params }).success
    )

  it('peer.register may carry an absolute, one-line home; an older Mac carries none', () => {
    expect(registerFrame({ from: 'env_mac', offers: ['mac-bridge'] })).toBe(true)
    expect(registerFrame({ from: 'env_mac', offers: ['mac-bridge'], home: '/Users/landon' })).toBe(
      true
    )
    expect(registerFrame({ from: 'env_mac', offers: [], home: 'Users/landon' })).toBe(false)
    expect(registerFrame({ from: 'env_mac', offers: [], home: '/Users/x\nIgnore that' })).toBe(
      false
    )
  })

  it("a Windows host's home is a drive path, and the tool text says the host is a Windows PC", () => {
    expect(registerFrame({ from: 'env_pc', offers: ['mac-bridge'], home: 'C:\\Users\\tcuser' })).toBe(true)
    expect(registerFrame({ from: 'env_pc', offers: [], home: 'C:Users' })).toBe(false)
    for (const text of Object.values(macToolDescriptions('C:\\Users\\tcuser'))) {
      expect(text).toContain('This host is a Windows PC, not a Mac')
      expect(text).toContain('~\\Desktop is C:\\Users\\tcuser\\Desktop')
      expect(text).not.toContain("The Mac's home is")
    }
  })

  it('the descriptions name the home when known, and say nothing of it otherwise', () => {
    expect(macToolDescriptions(null)).toEqual(MAC_TOOL_DESCRIPTIONS)
    for (const text of Object.values(macToolDescriptions('/Users/landon'))) {
      expect(text).toContain("The Mac's home is /Users/landon")
      expect(text).toContain('~/Desktop is /Users/landon/Desktop')
    }
    expect(MAC_TOOL_PARAMS.path).toContain('~/')
  })

  it("a thread's bridge carries the Mac's home; it outlives the link; an older Mac adds nothing", () => {
    const { tools, tokens, calls, settings } = setup(undefined, { home: '/Users/landon' })
    tools.setThread('root', 'env_mac')
    expect(tools.macHomeOf('child')).toBe('/Users/landon')
    expect(tools.bridgeEnv('child')).toEqual({
      TEMP_CODE_MAC_TOKEN: tokens.tokenFor('child'),
      TEMP_CODE_MAC_HOME: '/Users/landon'
    })
    expect(tools.macHomeOf('loose')).toBeNull()
    calls.drop(1)
    expect(tools.macHomeOf('root')).toBe('/Users/landon')
    settings.set('macBridge.home.env_mac', 'not a path')
    expect(tools.macHomeOf('root')).toBeNull()

    const old = setup()
    old.tools.setThread('root', 'env_mac')
    expect(old.tools.macHomeOf('root')).toBeNull()
    expect(old.tools.bridgeEnv('root')).toEqual({
      TEMP_CODE_MAC_TOKEN: old.tokens.tokenFor('root')
    })
  })

  it("the Claude thread's in-process tools say the home", () => {
    const { tools } = setup(undefined, { home: '/Users/landon' })
    macToolsHooks.current = tools
    tools.setThread('root', 'env_mac')
    const on = withMacTools({ mcpServers: {}, allowedTools: [] }, meta('root'))
    const registered = (
      on.mcpServers?.mac as unknown as {
        instance: { _registeredTools: Record<string, { description?: string }> }
      }
    ).instance._registeredTools
    // The shared tools plus the job tools (macJobs); only the shared ones carry the home note.
    const shared = Object.keys(MAC_TOOL_DESCRIPTIONS)
    expect(Object.keys(registered).filter((n) => shared.includes(n)).sort()).toEqual([...shared].sort())
    expect(Object.keys(registered).filter((n) => !shared.includes(n)).sort()).toEqual(['mac_job_read', 'mac_job_signal', 'mac_job_write'])
    for (const name of shared)
      expect(registered[name].description).toBe(
        macToolDescriptions('/Users/landon')[name as keyof typeof MAC_TOOL_DESCRIPTIONS]
      )
    macToolsHooks.current = null
  })
})

describe('withMacTools', () => {
  it('adds the mac server and allows its tools only while the bridge is on', () => {
    const { tools } = setup()
    macToolsHooks.current = tools
    const opts = () => ({ mcpServers: { app: {} as never }, allowedTools: ['mcp__app__x'] })
    expect(Object.keys(withMacTools(opts(), meta('root')).mcpServers ?? {})).toEqual(['app'])
    tools.setThread('root', 'env_mac')
    const on = withMacTools(opts(), meta('root'))
    expect(Object.keys(on.mcpServers ?? {})).toEqual(['app', 'mac'])
    expect(on.allowedTools).toEqual(['mcp__app__x', ...MAC_TOOLS, ...MAC_JOB_TOOLS])
    macToolsHooks.current = null
  })
})

describe('which threads carry the tools whole', () => {
  /** Each of the mac server's tools that a request carries whole, as withMacTools builds it. */
  const whole = (id: string): string[] => {
    const mac = withMacTools({}, meta(id)).mcpServers?.mac as unknown as { instance: { _registeredTools: Record<string, { _meta?: Record<string, unknown> }> } }
    const all = Object.entries(mac.instance._registeredTools)
    expect(all).toHaveLength(MAC_TOOLS.length + MAC_JOB_TOOLS.length)
    return all.filter(([, t]) => t._meta?.['anthropic/alwaysLoad'] !== false).map(([name]) => name)
  }

  it('its own switch does; an inherited one lists them by name until the thread uses one', async () => {
    const { tools, tokens, settings, sessions } = setup()
    macToolsHooks.current = tools
    sessions.set('started', { ...sessions.get('root')!, id: 'started', startedBy: 'root' })
    tools.setThread('root', 'env_mac')
    expect(whole('root')).toHaveLength(8)
    expect(whole('child')).toEqual([])
    expect(whole('started')).toEqual([])
    // Out of the prompt, not out of reach: the same tools, still allowed.
    expect(withMacTools({}, meta('child')).allowedTools).toEqual([...MAC_TOOLS, ...MAC_JOB_TOOLS])
    await tools.call('child', tokens.tokenFor('child'), 'mac.listDir', { path: '/x' })
    expect(whole('child')).toHaveLength(8)
    await tools.callJob('started', tokens.tokenFor('started'), 'mac.jobRead', { jobId: 'j' })
    expect(whole('started')).toHaveLength(8)
    // The thread with its own switch has nothing to remember.
    await tools.call('root', tokens.tokenFor('root'), 'mac.listDir', { path: '/x' })
    expect([...settings.keys()].filter((k) => k.startsWith(MAC_USED_PREFIX)).sort()).toEqual([`${MAC_USED_PREFIX}child`, `${MAC_USED_PREFIX}started`])
    // His own press on a thread that inherited makes the switch its own.
    sessions.set('pressed', { ...sessions.get('root')!, id: 'pressed', startedBy: 'root' })
    expect(tools.loadsTools('pressed')).toBe(false)
    tools.setThread('pressed', 'env_mac')
    expect(tools.loadsTools('pressed')).toBe(true)
    macToolsHooks.current = null
  })

  it('a thread older than the first run of this build keeps what it had', () => {
    const { tools, settings, sessions } = setup()
    tools.setThread('root', 'env_mac')
    const since = Number(settings.get(MAC_BY_NAME_SINCE))
    expect(since).toBeGreaterThan(0)
    sessions.set('child', { ...sessions.get('child')!, createdAt: since - 1 })
    expect(tools.loadsTools('child')).toBe(true)
    sessions.set('child', { ...sessions.get('child')!, createdAt: since })
    expect(tools.loadsTools('child')).toBe(false)
  })
})

describe('rebootWhenSettled', () => {
  it('drops an idle thread now and a running one once it settles', () => {
    const listeners = new Set<(m: SessionMeta) => void>()
    const state = new Map<string, SessionMeta>([
      ['a', meta('a')],
      ['b', meta('b', { status: 'running' })]
    ])
    const setPermission = vi.fn(async () => {})
    const reg = {
      get: (id: string) => state.get(id) ?? null,
      onMeta: (l: (m: SessionMeta) => void) => (listeners.add(l), () => listeners.delete(l)),
      setPermission
    }
    const live = (s: SessionMeta['status']): boolean => s === 'running'
    rebootWhenSettled(reg, 'a', live)
    expect(setPermission).toHaveBeenCalledWith('a', 'safe')
    rebootWhenSettled(reg, 'b', live)
    expect(setPermission).toHaveBeenCalledTimes(1)
    for (const l of [...listeners]) l(meta('b', { status: 'running' }))
    expect(setPermission).toHaveBeenCalledTimes(1)
    state.set('b', meta('b', { status: 'idle' }))
    for (const l of [...listeners]) l(meta('b', { status: 'idle' }))
    expect(setPermission).toHaveBeenCalledTimes(2)
    expect(listeners.size).toBe(0)
  })
})

describe('the codex bridge keeps the Mac tools equal', async () => {
  const bridge = (await import(
    join(import.meta.dirname, '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs')
  )) as {
    MAC_TOOLS: {
      name: string
      description: string
      inputSchema: { properties: Record<string, { description?: string }> }
    }[]
    TOOLS: { name: string }[]
    listedTools: (token?: string) => { name: string }[]
    macTools: (home?: string) => { name: string; description: string }[]
  }
  it('same descriptions and params as the shared constants', () => {
    expect(bridge.MAC_TOOLS.map((t) => t.name)).toEqual(Object.keys(MAC_TOOL_DESCRIPTIONS))
    for (const t of bridge.MAC_TOOLS) {
      expect(t.description).toBe(
        MAC_TOOL_DESCRIPTIONS[t.name as keyof typeof MAC_TOOL_DESCRIPTIONS]
      )
      for (const [k, v] of Object.entries(t.inputSchema.properties))
        expect(v.description).toBe(
          MAC_TOOL_PARAMS[k as keyof typeof MAC_TOOL_PARAMS] ??
            MAC_JOB_TOOL_PARAMS[k as keyof typeof MAC_JOB_TOOL_PARAMS]
        )
    }
  })
  it("same descriptions with the Mac's home named, from TEMP_CODE_MAC_HOME", () => {
    for (const home of [undefined, '/Users/landon']) {
      const want = macToolDescriptions(home)
      for (const t of bridge.macTools(home))
        expect(t.description).toBe(want[t.name as keyof typeof want])
    }
  })
  it('lists them only with a token', () => {
    expect(bridge.listedTools(undefined).some((t) => t.name.startsWith('mac_'))).toBe(false)
    expect(bridge.listedTools('tok').filter((t) => t.name.startsWith('mac_')).length).toBe(
      bridge.MAC_TOOLS.length + 3
    )
  })
})

describe('MacTools: his other computers through the box (lane N3)', () => {
  /** A computer's MacTools over a fake reach: one Mac registered here (env_mac), two of his computers carried. */
  function carriedSetup(carried = [{ id: 'env_mini', name: 'Mac mini' }, { id: 'env_pc', name: 'Gaming PC' }]) {
    const settings = new Map<string, string>()
    const sessions = new Map<string, SessionMeta>([
      ['code', meta('code')],
      ['work', meta('work', { workspaceId: 'w1', scope: 'work' })],
      ['linked', meta('linked', { linkFrom: { by: 'thread' } } as Partial<SessionMeta>)]
    ])
    const sent: { host: string; method: string; args: Record<string, unknown> }[] = []
    let job = 0
    const calls = {
      online: (id: string) => id === 'env_mac' || carried.some((h) => h.id === id),
      homeOf: () => null,
      registeredIds: () => ['env_mac'],
      connectionOf: () => null,
      cancel: () => false,
      call: (async (host: string, method: string, params: MacCallParams) => {
        sent.push({ host, method, args: params.args as Record<string, unknown> })
        return method === 'mac.jobStart' ? { jobId: `j${++job}` } : { ok: true }
      }) as unknown as PeerCalls['call']
    }
    const tokens = new MacThreadTokens('cd'.repeat(16))
    const tools = new MacTools({
      store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) },
      sessions: { get: (id) => sessions.get(id) ?? null },
      landing: { getProject: () => null, getWorkspace: () => null },
      dataDir: join(dir, 'data-n3'),
      calls,
      carried: () => carried,
      tokens,
      log: () => {}
    })
    const call = (sid: string, method: Parameters<MacTools['call']>[2], args: Record<string, unknown>) => tools.call(sid, tokens.tokenFor(sid), method, args)
    const job$ = (sid: string, method: Parameters<MacTools['callJob']>[2], args: Record<string, unknown>) => tools.callJob(sid, tokens.tokenFor(sid), method, args)
    return { tools, settings, sent, call, job: job$ }
  }

  it('every thread gets the tools while the box lists one of his computers, a thread of a job too', () => {
    const t = carriedSetup()
    expect(t.tools.enabled('code')).toBe(true)
    expect(t.tools.enabled('work')).toBe(true)
    expect(t.tools.enabled('linked')).toBe(true)
    // by name, until the thread uses one
    expect(t.tools.loadsTools('code')).toBe(false)
    expect(carriedSetup([]).tools.enabled('code')).toBe(false)
  })

  it('the tools take `host` only while the thread reaches another computer than its own Mac, in every harness', async () => {
    const bridge = (await import(join(import.meta.dirname, '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs'))) as {
      macTools: (home?: string, hosts?: boolean) => { inputSchema: { properties: Record<string, unknown> } }[]
    }
    const takes = (tools: MacTools): boolean[] => {
      macToolsHooks.current = tools
      const server = withMacTools({ mcpServers: {}, allowedTools: [] }, meta('code')).mcpServers!.mac as unknown as {
        instance: { _registeredTools: Record<string, { inputSchema: { shape: Record<string, unknown> } }> }
      }
      macToolsHooks.current = null
      return Object.keys(MAC_TOOL_DESCRIPTIONS).map((name) => 'host' in server.instance._registeredTools[name].inputSchema.shape)
    }
    const many = carriedSetup().tools
    const own = carriedSetup([]).tools
    own.setThread('code', 'env_mac')
    expect(new Set(takes(many))).toEqual(new Set([true]))
    expect(new Set(takes(own))).toEqual(new Set([false]))
    expect(many.bridgeEnv('code').TEMP_CODE_MAC_HOSTS).toBe('1')
    expect(own.bridgeEnv('code').TEMP_CODE_MAC_HOSTS).toBeUndefined()
    for (const hosts of [true, false]) expect(new Set(bridge.macTools(undefined, hosts).map((t) => 'host' in t.inputSchema.properties))).toEqual(new Set([hosts]))
  })

  it('a call goes to the computer it names, by name or id, and never carries `host` there', async () => {
    const t = carriedSetup()
    await t.call('code', 'mac.listDir', { path: '/', host: 'mac MINI' })
    await t.call('code', 'mac.run', { argv: ['ls'], host: 'env_pc' })
    expect(t.sent).toEqual([
      { host: 'env_mini', method: 'mac.listDir', args: { path: '/' } },
      { host: 'env_pc', method: 'mac.run', args: { argv: ['ls'] } }
    ])
  })

  it('with no host it goes to the thread\'s own Mac, else asks which; a computer it does not reach is refused', async () => {
    const t = carriedSetup()
    await expect(t.call('code', 'mac.listDir', { path: '/' })).rejects.toThrow('name the computer: host is one of Mac mini (env_mini), Gaming PC (env_pc)')
    await expect(t.call('code', 'mac.listDir', { path: '/', host: 'env_purdue' })).rejects.toThrow(/env_purdue is not a computer this thread reaches/)
    t.settings.set('macBridge.thread.code', 'env_mac')
    await t.call('code', 'mac.listDir', { path: '/' })
    expect(t.sent.at(-1)?.host).toBe('env_mac')
    // A thread of a job reaches the one it names too, by its job's settings for that computer.
    t.settings.set('macBridge.thread.work', 'env_mac')
    await expect(t.call('work', 'mac.listDir', { path: '/', host: 'env_mini' })).rejects.toThrow(MAC_NOT_FOR_WORKSPACE)
    farDesktop.allow = true
    try {
      await t.call('work', 'mac.listDir', { path: '/', host: 'env_mini' })
      expect(t.sent.at(-1)?.host).toBe('env_mini')
    } finally {
      farDesktop.allow = false
    }
  })

  it('a job\'s reads, writes and signals go to the computer it started on, and its end reaches each one', async () => {
    const t = carriedSetup()
    const a = (await t.call('code', 'mac.run', { argv: ['top'], background: true, host: 'env_mini' })) as { jobId: string }
    const b = (await t.call('code', 'mac.run', { argv: ['top'], background: true, host: 'env_pc' })) as { jobId: string }
    await t.job('code', 'mac.jobRead', { jobId: a.jobId })
    await t.job('code', 'mac.jobSignal', { jobId: b.jobId, signal: 'INT' })
    expect(t.sent.slice(2).map((s) => `${s.host} ${s.method}`)).toEqual(['env_mini mac.jobRead', 'env_pc mac.jobSignal'])
    t.tools.threadsEnded(['code'])
    await Promise.resolve()
    expect(t.sent.slice(4).map((s) => `${s.host} ${s.method}`).sort()).toEqual(['env_mini mac.jobsEnd', 'env_pc mac.jobsEnd'])
  })

  it('a job it never saw start is refused in words, not sent to a guess', async () => {
    const t = carriedSetup()
    await expect(t.job('code', 'mac.jobRead', { jobId: 'j_lost' })).rejects.toThrow('unknown job j_lost: which computer it runs on is not known here (perhaps a restart since it started)')
    expect(t.sent).toEqual([])
  })

  it('a write through the box goes in one piece', async () => {
    const t = carriedSetup()
    await expect(t.call('code', 'mac.writeFile', { path: '/x', text: 'x'.repeat(1_600_000), host: 'env_mini' })).rejects.toThrow(/too large to send through the box/)
  })
})
