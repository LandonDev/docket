import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { AGY_LOGIN_LINK, AGY_LOGIN_OUTPUT, AGY_REFUSED_OUTPUT } from '@shared/antigravitySignIn.fixture'
import { ACCOUNT_COLORS } from 'aliax-core/shared/colors'
import { agyPathState, AntigravitySignIn, type AntigravitySignInDeps } from './antigravitySignIn'
import { NO_BROWSER_SSH } from './drivers/harness/antigravityEngine'

/** A stand-in `agy`: what it was started with, what reached its stdin, and how it ends. */
class FakeAgy extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  stdin = new PassThrough()
  written = ''
  killed = false
  constructor(
    readonly args: string[],
    readonly env: NodeJS.ProcessEnv
  ) {
    super()
    this.stdin.on('data', (d) => (this.written += String(d)))
  }
  say(text: string): void {
    this.stdout.write(text)
  }
  exit(code: number): void {
    setImmediate(() => this.emit('exit', code))
  }
  kill(): boolean {
    this.killed = true
    this.exit(143)
    return true
  }
}

type Row = ReturnType<AntigravitySignInDeps['rows']>[number]

function harness(opts: { onSpawn?: (agy: FakeAgy) => void } = {}) {
  const children: FakeAgy[] = []
  const rows: Row[] = []
  const removed: string[] = []
  const facts: boolean[] = []
  const deps: AntigravitySignInDeps = {
    binary: async () => ({ path: '/bin/agy' }),
    spawn: (_path, args, env) => {
      const agy = new FakeAgy(args, env)
      children.push(agy)
      opts.onSpawn?.(agy)
      return agy as unknown as ChildProcessWithoutNullStreams
    },
    profileDir: (slot) => `/profiles/${slot}`,
    removeProfile: (slot) => removed.push(slot),
    rows: () => rows,
    save: ({ slot, label, email, color }) => {
      const had = rows.find((r) => r.accountId === slot)
      const row: Row = { name: `${slot}@env_box`, accountId: slot, nickname: label, email: email ?? had?.email, color: color ?? had?.color, host: 'env_box', createdAt: 1 }
      const at = rows.findIndex((r) => r.name === row.name)
      if (at >= 0) rows[at] = row
      else rows.push(row)
      return row
    },
    deleteRow: (name) => rows.splice(rows.findIndex((r) => r.name === name), 1),
    setSignedIn: (v) => facts.push(v)
  }
  return { svc: new AntigravitySignIn(deps), children, rows, removed, facts }
}

/** A login agy: prints the link, then takes one line and ends by `answer`. */
const loginAgy =
  (answer: (line: string) => { code: number; say?: string }) =>
  (agy: FakeAgy): void => {
    if (!agy.args.includes('--login')) return
    setImmediate(() => agy.say(AGY_LOGIN_OUTPUT))
    agy.stdin.on('data', (d) => {
      const { code, say } = answer(String(d).trim())
      if (say) agy.say(say)
      agy.exit(code)
    })
  }

/** An ACP agy answering `initialize`, then each method as `answers` says. */
const acpAgy =
  (answers: Record<string, { result?: unknown; error?: { code: number; message: string } }>, heard: string[] = []) =>
  (agy: FakeAgy): void => {
    if (agy.args.includes('--login')) return
    let buffer = ''
    agy.stdin.on('data', (d) => {
      buffer += String(d)
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
        const msg = JSON.parse(buffer.slice(0, i))
        buffer = buffer.slice(i + 1)
        heard.push(msg.method)
        const answer = msg.method === 'initialize' ? { result: { protocolVersion: 1 } } : (answers[msg.method] ?? { error: { code: -32601, message: 'no' } })
        agy.say(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...answer })}\n`)
      }
    })
  }

describe('AntigravitySignIn', () => {
  it("starts agy's own login in the profile with no display and as over SSH, and answers with its link", async () => {
    const { svc, children } = harness({ onSpawn: loginAgy(() => ({ code: 0 })) })
    process.env.DISPLAY = ':9'
    const ssh = process.env.SSH_CONNECTION
    delete process.env.SSH_CONNECTION
    const started = await svc.start({})
    delete process.env.DISPLAY
    if (ssh !== undefined) process.env.SSH_CONNECTION = ssh
    expect(started.url).toBe(AGY_LOGIN_LINK)
    const [agy] = children
    expect(agy.args).toEqual(['acp', '--gemini-dir', expect.stringMatching(/^\/profiles\/g-/), '--app-data-dir', 'antigravity-acp', '--login'])
    expect(agy.env.DISPLAY).toBeUndefined()
    // On every platform, not only a Mac's: Windows has no DISPLAY to drop, so only this keeps agy from opening a browser there.
    expect(agy.env.SSH_CONNECTION).toBe(NO_BROWSER_SSH)
    expect(agy.env.GEMINI_HOME).toBe(agy.args[2])
  })

  it('writes the code to the asking login alone, and saves the account under the name he typed', async () => {
    const { svc, children, rows, facts } = harness({ onSpawn: loginAgy(() => ({ code: 0 })) })
    const a = await svc.start({})
    const b = await svc.start({})
    const result = await svc.code({ loginId: b.loginId, code: ' 4/0secret \n', label: ' Work ' })
    expect(result).toMatchObject({ ok: true, account: { label: 'Work', signedIn: true } })
    expect(children[1].written).toBe('4/0secret\n')
    expect(children[0].written).toBe('')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ nickname: 'Work', accountId: children[1].args[2].replace('/profiles/', '') })
    // A new account wears a colour of the palette, its own, which the view carries.
    expect(ACCOUNT_COLORS.map((c) => c.value)).toContain(rows[0].color)
    expect(result).toMatchObject({ account: { color: rows[0].color } })
    expect(facts.at(-1)).toBe(true)
    await svc.cancel(a.loginId)
  })

  it("shows agy's refusal of a wrong code, and leaves no half-made account", async () => {
    const { svc, children, rows, removed } = harness({ onSpawn: loginAgy(() => ({ code: 1, say: AGY_REFUSED_OUTPUT })) })
    const { loginId } = await svc.start({})
    const result = await svc.code({ loginId, code: 'not-a-code', label: 'Work' })
    expect(result).toEqual({ ok: false, error: 'Google refused that code. Get a new link and try again.', field: 'code', ended: true })
    expect(rows).toHaveLength(0)
    expect(removed).toEqual([children[0].args[2].replace('/profiles/', '')])
    // agy's login ended with the refusal: the same login takes no second code.
    expect(await svc.code({ loginId, code: 'again', label: 'Work' })).toEqual({ ok: false, error: 'That sign-in has ended. Get a new link.', field: 'code', ended: true })
  })

  it('refuses a name another account has, before the code is spent', async () => {
    const { svc, children, rows } = harness({ onSpawn: loginAgy(() => ({ code: 0 })) })
    rows.push({ name: 'g-old@env_box', accountId: 'g-old', nickname: 'Work', host: 'env_box', createdAt: 1 })
    const { loginId } = await svc.start({})
    expect(await svc.code({ loginId, code: 'c', label: 'work' })).toEqual({ ok: false, error: 'Another Google account here has that name.', field: 'label', ended: false })
    expect(await svc.code({ loginId, code: 'c', label: '  ' })).toEqual({ ok: false, error: 'Name this account.', field: 'label', ended: false })
    expect(children[0].written).toBe('')
    await svc.cancel(loginId)
  })

  it('cancel kills agy and removes the new folder', async () => {
    const { svc, children, rows, removed } = harness({ onSpawn: loginAgy(() => ({ code: 0 })) })
    const { loginId } = await svc.start({})
    await svc.cancel(loginId)
    expect(children[0].killed).toBe(true)
    expect(removed).toHaveLength(1)
    expect(rows).toHaveLength(0)
  })

  it("signs an account in again in its own folder, keeps its name, and keeps the folder on a refusal", async () => {
    let refuse = true
    const { svc, children, rows, removed } = harness({ onSpawn: loginAgy(() => (refuse ? { code: 1, say: AGY_REFUSED_OUTPUT } : { code: 0 })) })
    rows.push({ name: 'g-old@env_box', accountId: 'g-old', nickname: 'Work', host: 'env_box', createdAt: 1 })
    const first = await svc.start({ slot: 'g-old' })
    expect(children[0].args[2]).toBe('/profiles/g-old')
    expect(await svc.code({ loginId: first.loginId, code: 'bad' })).toMatchObject({ ok: false })
    expect(removed).toEqual([])
    refuse = false
    const again = await svc.start({ slot: 'g-old' })
    expect(await svc.code({ loginId: again.loginId, code: 'good' })).toMatchObject({ ok: true, account: { slot: 'g-old', label: 'Work' } })
    await expect(svc.start({ slot: 'g-gone' })).rejects.toThrow(/not on this computer/)
  })

  it('times a silent agy out with no folder left', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { removed, children, ...h } = harness()
      const svc = new AntigravitySignIn({ ...(h.svc as unknown as { deps: AntigravitySignInDeps }).deps, linkTimeoutMs: 50 })
      const started = expect(svc.start({})).rejects.toThrow('agy gave no sign-in link.')
      await vi.advanceTimersByTimeAsync(60)
      await started
      expect(children[0].killed).toBe(true)
      expect(removed).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("reads signed out from ACP session/new's -32000, keeps it, and tells G1", async () => {
    const heard: string[] = []
    const { svc, rows, facts, children } = harness({ onSpawn: acpAgy({ 'session/new': { error: { code: -32000, message: 'Authentication required' } } }, heard) })
    rows.push({ name: 'g-a@env_box', accountId: 'g-a', nickname: 'Work', host: 'env_box', createdAt: 1 })
    expect(await svc.accounts()).toEqual({ installed: true, accounts: [{ name: 'g-a@env_box', slot: 'g-a', label: 'Work', signedIn: false }] })
    expect(heard).toEqual(['initialize', 'session/new'])
    expect(children[0].killed).toBe(true)
    expect(facts.at(-1)).toBe(false)
    await svc.accounts()
    expect(children).toHaveLength(1)
  })

  it('reads signed in when session/new answers', async () => {
    const { svc, rows, facts } = harness({ onSpawn: acpAgy({ 'session/new': { result: { sessionId: 's' } } }) })
    rows.push({ name: 'g-a@env_box', accountId: 'g-a', nickname: 'Work', host: 'env_box', createdAt: 1 })
    expect(await svc.signedIn('g-a')).toBe(true)
    expect(facts.at(-1)).toBe(true)
  })

  it('signs out: ACP logout, then the folder, then the row', async () => {
    const heard: string[] = []
    const { svc, rows, removed, facts } = harness({ onSpawn: acpAgy({ logout: { result: {} } }, heard) })
    rows.push({ name: 'g-a@env_box', accountId: 'g-a', nickname: 'Work', host: 'env_box', createdAt: 1 })
    await svc.signOut('g-a')
    expect(heard).toEqual(['initialize', 'logout'])
    expect(removed).toEqual(['g-a'])
    expect(rows).toEqual([])
    expect(facts.at(-1)).toBe(false)
  })

  it('says nothing of an account when agy is not installed', async () => {
    const { svc, rows } = harness()
    rows.push({ name: 'g-a@env_box', accountId: 'g-a', nickname: 'Work', host: 'env_box', createdAt: 1 })
    const deps = (svc as unknown as { deps: AntigravitySignInDeps }).deps
    deps.binary = async () => {
      throw new Error('agy not found')
    }
    expect(await svc.accounts()).toEqual({ installed: false, accounts: [{ name: 'g-a@env_box', slot: 'g-a', label: 'Work', signedIn: null }] })
  })

  it('renames and recolours an account here, refusing a name another account has, a colour off the palette and a stranger', () => {
    const { svc, rows } = harness()
    rows.push({ name: 'g-a@env_box', accountId: 'g-a', nickname: 'Work', host: 'env_box', createdAt: 1 }, { name: 'g-b@env_box', accountId: 'g-b', nickname: 'Home', email: 'me@x.com', host: 'env_box', createdAt: 1 })
    const sky = ACCOUNT_COLORS[1].value
    expect(svc.edit({ slot: 'g-b', label: '  Personal ', color: sky })).toEqual({ name: 'g-b@env_box', slot: 'g-b', label: 'Personal', email: 'me@x.com', color: sky, signedIn: null })
    expect(rows[1]).toMatchObject({ nickname: 'Personal', email: 'me@x.com', color: sky })
    // Its own name again is no clash; the colour alone keeps the name.
    expect(svc.edit({ slot: 'g-b', label: 'personal' }).label).toBe('personal')
    expect(svc.edit({ slot: 'g-a', color: sky })).toMatchObject({ label: 'Work', color: sky })
    expect(() => svc.edit({ slot: 'g-a', label: 'PERSONAL' })).toThrow('Another Google account here has that name.')
    expect(() => svc.edit({ slot: 'g-a', label: ' ' })).toThrow('Name this account.')
    expect(() => svc.edit({ slot: 'g-a', color: '#000000' })).toThrow('Pick one of the colours shown.')
    expect(() => svc.edit({ slot: 'g-z', label: 'X' })).toThrow('That Google account is not on this computer')
    expect(rows[0]).toMatchObject({ nickname: 'Work', color: sky })
  })
})

describe('agyPathState', () => {
  it('says the path his setting names and the agy the lookup found, else why none passed', async () => {
    expect(await agyPathState('  /opt/agy ', async () => ({ found: true, path: '/opt/agy', version: '1.5.26' }))).toEqual({ setting: '/opt/agy', using: { path: '/opt/agy', version: '1.5.26' } })
    expect(await agyPathState(null, async () => ({ found: false, error: 'agy 1.4.5 is too old: Docket needs 1.5.22 or newer' }))).toEqual({
      setting: null,
      error: 'agy 1.4.5 is too old: Docket needs 1.5.22 or newer'
    })
  })
})
