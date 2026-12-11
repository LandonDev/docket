import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renewCodexSignIn } from './codexRenew'

/**
 * The host's Codex CLI renews its own sign-in (codexRenew.ts): a fake
 * app-server on pipes, answering as 0.170.0 and 0.177.1 do. No fixture here
 * carries an email, a token or an id.
 */

interface Sent {
  id?: number
  method: string
  params?: Record<string, unknown>
}

/** A child whose stdin frames are recorded and answered by `answer`; `killed` once the renewer ends it. */
function fakeCli(answer: (frame: Sent, reply: (frame: Record<string, unknown>) => void) => void) {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const sent: Sent[] = []
  const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr, killed: false, kill: () => ((child.killed = true), true) })
  let buffer = ''
  stdin.on('data', (chunk: Buffer) => {
    buffer += chunk.toString()
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const frame = JSON.parse(buffer.slice(0, at)) as Sent
      buffer = buffer.slice(at + 1)
      sent.push(frame)
      answer(frame, (reply) => stdout.write(`${JSON.stringify(reply)}\n`))
    }
  })
  const calls: { file: string; args: string[]; env?: NodeJS.ProcessEnv }[] = []
  const spawn = ((file: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => {
    calls.push({ file, args, env: options.env })
    return child
  }) as never
  return { spawn, sent, child, calls, stderr }
}

const quiet = { log: () => {}, binary: async () => '/fake/codex', env: async () => ({ PATH: '/usr/bin' }) }

afterEach(() => vi.useRealTimers())

describe('renewCodexSignIn', () => {
  it('initializes, asks account/read with refreshToken, and ends the child once it answers: no thread, no turn, no model request', async () => {
    const cli = fakeCli((frame, reply) => {
      if (frame.method === 'initialize') reply({ id: frame.id, result: { userAgent: 'codex' } })
      if (frame.method === 'account/read') reply({ id: frame.id, result: { account: { type: 'chatgpt', planType: 'promax' }, requiresOpenaiAuth: true } })
    })
    expect(await renewCodexSignIn({ ...quiet, spawn: cli.spawn })).toBe(true)
    expect(cli.calls).toEqual([{ file: '/fake/codex', args: ['app-server'], env: { PATH: '/usr/bin' } }])
    expect(cli.sent.map((f) => f.method)).toEqual(['initialize', 'initialized', 'account/read'])
    expect(cli.sent[2].params).toEqual({ refreshToken: true })
    expect(cli.child.killed).toBe(true)
  })

  it('a refused refresh, a refused initialize and a child that exits first are all "not renewed"', async () => {
    const refused = fakeCli((frame, reply) => {
      if (frame.method === 'initialize') reply({ id: frame.id, result: {} })
      if (frame.method === 'account/read') reply({ id: frame.id, error: { code: -32000, message: 'refresh token was revoked' } })
    })
    expect(await renewCodexSignIn({ ...quiet, spawn: refused.spawn })).toBe(false)
    // A CLI with no sign-in answers account/read with no account and no error (0.170.0 on an empty Codex home).
    const signedOut = fakeCli((frame, reply) => reply({ id: frame.id, result: frame.method === 'account/read' ? { account: null, requiresOpenaiAuth: true } : {} }))
    expect(await renewCodexSignIn({ ...quiet, spawn: signedOut.spawn })).toBe(false)
    const noInit = fakeCli((frame, reply) => reply({ id: frame.id, error: { message: 'unsupported' } }))
    expect(await renewCodexSignIn({ ...quiet, spawn: noInit.spawn })).toBe(false)
    expect(noInit.sent.map((f) => f.method)).toEqual(['initialize'])
    const dies = fakeCli(() => {})
    const run = renewCodexSignIn({ ...quiet, spawn: dies.spawn })
    await vi.waitFor(() => expect(dies.sent).toHaveLength(1))
    dies.child.emit('exit', 1)
    expect(await run).toBe(false)
  })

  it('a CLI that never answers is ended at the timer; a chatty one on stderr does not stall', async () => {
    vi.useFakeTimers()
    const silent = fakeCli(() => {})
    silent.stderr.write('x'.repeat(200_000))
    const run = renewCodexSignIn({ ...quiet, spawn: silent.spawn, timeoutMs: 5_000 })
    await vi.advanceTimersByTimeAsync(4_999)
    expect(silent.child.killed).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await run).toBe(false)
    expect(silent.child.killed).toBe(true)
  })

  it('a host with no Codex CLI, or one that will not start, answers false and starts nothing', async () => {
    const cli = fakeCli(() => {})
    expect(await renewCodexSignIn({ ...quiet, binary: async () => null, spawn: cli.spawn })).toBe(false)
    expect(cli.calls).toEqual([])
    const broken = (() => {
      throw new Error('spawn EACCES')
    }) as never
    expect(await renewCodexSignIn({ ...quiet, spawn: broken })).toBe(false)
  })

  it('says what happened in one line, with no token and no account', async () => {
    const lines: string[] = []
    const cli = fakeCli((frame, reply) => {
      if (frame.method === 'initialize') reply({ id: frame.id, result: {} })
      if (frame.method === 'account/read') reply({ id: frame.id, result: { account: { type: 'chatgpt', email: 'someone@example.com', planType: 'pro' } } })
    })
    await renewCodexSignIn({ ...quiet, spawn: cli.spawn, log: (line) => lines.push(line) })
    expect(lines).toEqual(['codex: the CLI renewed its sign-in'])
  })
})
