import { describe, expect, it } from 'vitest'
import { KEYS_WORDS, KeysBroker, type KeysSource } from './broker'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { jsonOf, OnePasswordCli, opEnv, runOnPty, type PtyLike, type SpawnPty } from './onePassword'
import { STAND_IN_ITEMS, StandInKeys } from './standIn'

describe('the keys broker', () => {
  it('lists items by title, username and site, never a secret', async () => {
    const broker = new KeysBroker(new StandInKeys())
    const all = await broker.list()
    if (typeof all === 'string') throw new Error(all)
    expect(all.items.map((i) => i.title)).toEqual(['Fernhill Admin', 'Shop fixture'])
    const text = JSON.stringify(all)
    for (const i of STAND_IN_ITEMS) {
      expect(text).not.toContain(i.secret.password)
      if (i.secret.totp) expect(text).not.toContain(i.secret.totp)
    }
    const hit = await broker.list('fernhill admin')
    expect(typeof hit !== 'string' && hit.items.map((i) => i.id)).toEqual(['standin00000000000000fern1'])
  })

  it('says a fixed sentence for a source that fails, never its error', async () => {
    const failing: KeysSource = {
      name: 'x',
      available: async () => null,
      list: async () => {
        throw new Error('op: secret hunter2 leaked in an error')
      },
      reveal: async () => {
        throw new Error('hunter2')
      }
    }
    const broker = new KeysBroker(failing)
    expect(await broker.list()).toBe(KEYS_WORDS.locked)
    expect(await broker.reveal({ id: 'a', title: '', username: '', sites: [], vault: '' })).toBe(KEYS_WORDS.failed)
  })
})

describe('the 1Password CLI source', () => {
  it('runs a fixed binary with fixed arguments, and refuses an id that is not 1Password\'s', async () => {
    const calls: { file: string; args: string[] }[] = []
    const id = 'abcdefghijklmnopqrstuvwxyz'
    const vault = 'zyxwvutsrqponmlkjihgfedcba'
    const exec = async (file: string, args: string[]): Promise<string> => {
      calls.push({ file, args })
      if (args[0] === 'account') return JSON.stringify([{ account_uuid: 'ACCOUNT0000000000000000001', email: 'x' }, { account_uuid: 'ACCOUNT0000000000000000002' }])
      if (args[1] === 'list') return JSON.stringify([{ id, title: 'Site', vault: { id: vault, name: 'Personal' }, additional_information: 'me@example.com', urls: [{ href: 'https://example.com' }] }, { id: '--reveal', title: 'Bad' }])
      return JSON.stringify({ id, fields: [{ id: 'username', purpose: 'USERNAME', value: 'me@example.com' }, { id: 'password', purpose: 'PASSWORD', value: 'pw' }, { type: 'OTP', totp: '123456' }] })
    }
    const op = new OnePasswordCli(exec, ['/fixed/op'], async () => true)
    expect(await op.available()).toBeNull()
    const items = await op.list()
    expect(items).toEqual([{ id, title: 'Site', username: 'me@example.com', sites: ['https://example.com'], vault: 'Personal' }])
    expect(await op.reveal(items[0]!)).toEqual({ username: 'me@example.com', password: 'pw', totp: '123456' })
    expect(calls.map((c) => c.file)).toEqual(['/fixed/op', '/fixed/op', '/fixed/op'])
    // two accounts on this Mac: every call names the first, so neither fails nor asks the wrong one
    expect(calls[1]!.args).toEqual(['item', 'list', '--account', 'ACCOUNT0000000000000000001', '--categories', 'Login', '--format', 'json'])
    expect(calls[2]!.args).toEqual(['item', 'get', id, '--account', 'ACCOUNT0000000000000000001', '--vault', vault, '--format', 'json', '--reveal'])
    await expect(op.reveal({ ...items[0]!, id: '--format' })).rejects.toThrow()
  })

  it('runs op on a terminal of its own with the fixed environment, never a bare pipe, and quotes no failure', async () => {
    const made: { file: string; args: string[]; env: Record<string, string>; name: string }[] = []
    let answer: { out: string; code: number } = { out: 'notice\r\n[{"id":"x"}]\r\n', code: 0 }
    const spawn: SpawnPty = (file, args, opts) => {
      made.push({ file, args, env: opts.env, name: opts.name })
      let data: (d: string) => void = () => {}
      let exit: (e: { exitCode: number }) => void = () => {}
      const p: PtyLike = { onData: (fn) => (data = fn), onExit: (fn) => (exit = fn), kill: () => exit({ exitCode: 1 }) }
      setTimeout(() => {
        data(answer.out)
        exit({ exitCode: answer.code })
      }, 0)
      return p
    }
    const run = runOnPty(async () => spawn)
    const out = await run('/fixed/op', ['item', 'list'])
    expect(jsonOf(out)).toEqual([{ id: 'x' }])
    expect(made[0]).toEqual({ file: '/fixed/op', args: ['item', 'list'], env: opEnv(), name: 'dumb' })
    expect(Object.keys(opEnv()).sort()).toEqual(['HOME', 'LANG', 'NO_COLOR', 'PATH', 'TERM', 'TMPDIR', 'USER'])
    answer = { out: 'error: secret hunter2', code: 1 }
    await expect(run('/fixed/op', ['item', 'get'])).rejects.toThrow(/^op failed$/)
    // the module has no bare-pipe way to run anything
    const source = readFileSync(join(import.meta.dirname, 'onePassword.ts'), 'utf8')
    expect(source).not.toMatch(/node:child_process|\bexecFile\(|spawnSync\(/)
  })

  it('needs him when the CLI is not there', async () => {
    const op = new OnePasswordCli(async () => '[]', ['/none/op'], async () => false)
    expect(await op.available()).toMatch(/^needs you: the 1Password CLI is not installed/)
    // installed, with no account: its own words, not "locked"
    expect(await new OnePasswordCli(async () => '[]', ['/fixed/op'], async () => true).available()).toMatch(/has no account/)
  })
})
