import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client, ClientChannel } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eachClient } from './each'
import type { OpensshSignIn } from './signIn'

const KEY = `SHA256:${'k'.repeat(43)}`
/**
 * Stands for `ssh` to a server that runs Windows, as Windows' own ssh is: what it says goes to a log nobody may open
 * while it runs, or to its errors where none is named. It writes down each command, and answers `echo` as that shell does.
 */
const SSH = `#!/usr/bin/env node
const fs = require('fs'), args = process.argv.slice(2), at = args.indexOf('-E'), command = args.slice(args.lastIndexOf('--') + 2).join(' ')
const lines = ['debug1: Remote protocol version 2.0, remote software version OpenSSH_for_Windows_9.5', 'debug1: Server host key: ssh-ed25519 ${KEY}', 'Authenticated to win', ''].join('\\r\\n')
if (at < 0) process.stderr.write(lines)
else { fs.writeFileSync(args[at + 1], lines); fs.chmodSync(args[at + 1], 0) }
fs.appendFileSync('did', JSON.stringify([args.includes('-tt'), command]) + '\\n')
if (command.startsWith('echo ')) process.stdout.write(process.env.SAYS + '\\r\\n')
else { process.stdin.resume().on('end', () => process.exit(0)); setTimeout(() => {}, 60000) }
`

describe.skipIf(process.platform === 'win32')("a Windows server through Windows' ssh, a process a channel", () => {
  let dir: string
  let client: Client | null
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'docket-each-'))
    writeFileSync(join(dir, 'ssh'), SSH)
    chmodSync(join(dir, 'ssh'), 0o700)
  })
  afterEach(() => {
    client?.end()
    rmSync(dir, { recursive: true, force: true })
  })
  const sign = async (says: string, check: OpensshSignIn['check'] = () => true): Promise<Client> =>
    (client = await eachClient({ id: 's', on: 'win', host: 'win', port: 22, user: 'me', configHost: null, ask: null, check, readyMs: 5_000 }, { program: join(dir, 'ssh'), args: [], target: 'win', env: { ...process.env, SAYS: says }, dir }))
  const did = (): [boolean, string][] => (existsSync(join(dir, 'did')) ? readFileSync(join(dir, 'did'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as [boolean, string]) : [])
  const shell = (c: Client): Promise<ClientChannel> => new Promise((ok, no) => c.shell({ cols: 90, rows: 25 }, (err, ch) => (err ? no(err) : ok(ch))))

  it('is known by the key its first ssh names, which is read as it speaks', async () => {
    const seen: unknown[] = []
    await sign('', (k) => (seen.push(k), true))
    expect(seen).toContainEqual({ type: 'ssh-ed25519', fingerprint: KEY })
    client?.end()
    client = null
    await expect(sign('', () => false)).rejects.toMatchObject({ code: 'host-key-changed' })
  })

  // cmd and PowerShell print the same words in their own ways
  it.each([
    ['cmd', 'Windows_NT-$PID', 'mode con: cols=90 lines=25 & cmd'],
    ['PowerShell', '%OS%-4242', 'mode con: cols=90 lines=25; & (Get-Process -Id $PID).Path'],
    ['a shell of another kind', '%OS%-', '']
  ])('gives a terminal its size and no `sh`, where the shell is %s', async (_name, says, command) => {
    const c = await sign(says)
    await shell(c)
    await expect.poll(did, { timeout: 5_000 }).toContainEqual([true, command])
    await shell(c)
    await expect.poll(() => did().filter(([tty]) => tty), { timeout: 5_000 }).toHaveLength(2)
    expect(did().filter(([, text]) => text.startsWith('echo'))).toHaveLength(1)
    expect(did().some(([, text]) => text.includes('stty'))).toBe(false)
  })
})
