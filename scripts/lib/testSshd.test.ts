import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { Client, type ClientChannel } from 'ssh2'
import { afterEach, describe, expect, it } from 'vitest'
import { delayProxy, hasSshd, startTestSshd, type DelayProxy, type TestSshd } from './testSshd'

const open: { stop(): Promise<void> }[] = []
const keep = <T extends { stop(): Promise<void> }>(thing: T): T => (open.push(thing), thing)
const clients: Client[] = []
afterEach(async () => {
  for (const c of clients.splice(0)) c.destroy()
  await Promise.all(open.splice(0).map((s) => s.stop()))
})

/** Signs in the way the service will: a socket of our own with Nagle off, handed to ssh2 (docs/agents/servers.md "The engine"). */
async function signIn(sshd: TestSshd, port = sshd.port): Promise<{ client: Client; fingerprint: string }> {
  const sock = connect(port, '127.0.0.1')
  sock.setNoDelay(true)
  await new Promise<void>((resolve, reject) => sock.once('connect', resolve).once('error', reject))
  const client = new Client()
  clients.push(client)
  let fingerprint = ''
  await new Promise<void>((resolve, reject) => {
    client.once('ready', resolve).on('error', reject)
    client.connect({
      sock,
      username: sshd.user,
      privateKey: sshd.userKey,
      hostHash: 'sha256',
      hostVerifier: (hash: string) => {
        fingerprint = `SHA256:${Buffer.from(hash, 'hex').toString('base64').replace(/=+$/, '')}`
        return true
      }
    })
  })
  return { client, fingerprint }
}
const exec = (client: Client, command: string): Promise<{ out: string; code: number }> =>
  new Promise((resolve, reject) =>
    client.exec(command, (err, ch) => {
      if (err) return reject(err)
      let out = ''
      ch.on('data', (d: Buffer) => (out += d))
      ch.on('close', (code: number) => resolve({ out, code }))
    })
  )

describe.skipIf(!hasSshd)('a test SSH server', () => {
  it('takes a login by the key it made, shows its host key, and leaves nothing behind', async () => {
    const sshd = keep(await startTestSshd())
    const { client, fingerprint } = await signIn(sshd)
    expect(fingerprint).toBe(sshd.hostFingerprint)
    expect(await exec(client, 'echo hi; exit 3')).toEqual({ out: 'hi\n', code: 3 })
    const names = await new Promise<string[]>((resolve, reject) =>
      client.sftp((err, sftp) => (err ? reject(err) : sftp.readdir(sshd.dir, (e, list) => (e ? reject(e) : resolve(list.map((f) => f.filename))))))
    )
    expect(names).toContain('host.pub')
    const ended = new Promise((resolve) => client.once('close', resolve))
    await sshd.stop()
    await ended
    expect(existsSync(sshd.dir)).toBe(false)
    await expect(signIn(sshd)).rejects.toThrow()
  }, 30_000)

  it('gives its login a home of its own, and starts a command, a shell and SFTP there', async () => {
    const sshd = keep(await startTestSshd({ config: ['SetEnv COLOUR=blue'] }))
    const { client } = await signIn(sshd)
    expect((await exec(client, 'echo "$HOME $PWD $COLOUR $HISTFILE"')).out).toBe(`${sshd.home} ${sshd.home} blue ${sshd.home}/.history\n`)
    expect(await new Promise((resolve, reject) => client.sftp((err, sftp) => (err ? reject(err) : sftp.realpath('.', (e, at) => (e ? reject(e) : resolve(at))))))).toBe(sshd.home)
    // a shell on a terminal, as he opens one: what it writes by a bare name, and its history, stay there
    const shell = await new Promise<ClientChannel>((resolve, reject) => client.shell((err, ch) => (err ? reject(err) : resolve(ch))))
    const ended = new Promise((resolve) => shell.once('close', resolve))
    shell.resume()
    shell.end('echo here > bare; echo ~/x > tilde\nexit\n')
    await ended
    expect(readFileSync(join(sshd.home, 'bare'), 'utf8')).toBe('here\n')
    expect(readFileSync(join(sshd.home, 'tilde'), 'utf8')).toBe(`${sshd.home}/x\n`)
    expect(readdirSync(sshd.home)).toContain('.history')
    expect(sshd.allowed()).toEqual(readFileSync(join(sshd.home, '.ssh/authorized_keys'), 'utf8').trim().split('\n'))
  }, 30_000)

  it('does not start with a login whose home is the real one', async () => {
    await expect(startTestSshd({ config: [`SetEnv HOME=${userInfo().homedir}`] })).rejects.toThrow("the test login's home is")
    await expect(startTestSshd({ config: [`ForceCommand env HOME=${userInfo().homedir} sh -c 'echo $HOME'`] })).rejects.toThrow("the test login's home is")
  }, 30_000)

  it('refuses a key that was taken off, and comes back as another machine', async () => {
    const sshd = keep(await startTestSshd())
    const before = sshd.hostFingerprint
    expect(await sshd.newHostKey()).not.toBe(before)
    expect((await signIn(sshd)).fingerprint).toBe(sshd.hostFingerprint)
    sshd.setAllowed([])
    await expect(signIn(sshd)).rejects.toThrow(/authentication/i)
  }, 30_000)

  it('runs several at once, each its own', async () => {
    const [a, b] = await Promise.all([startTestSshd(), startTestSshd({ noSftp: true })])
    keep(a)
    keep(b)
    expect(new Set([a.port, b.port, a.dir, b.dir, a.hostFingerprint, b.hostFingerprint]).size).toBe(6)
    const { client } = await signIn(b)
    await expect(new Promise((resolve, reject) => client.sftp((err) => (err ? reject(err) : resolve(null))))).rejects.toThrow()
  }, 30_000)

  it('stands further away behind the proxy, whole, and drops when it is cut', async () => {
    const sshd = keep(await startTestSshd())
    const far: DelayProxy = keep(await delayProxy(sshd.port, 40))
    const { client } = await signIn(sshd, far.port)
    const shell = await new Promise<ClientChannel>((resolve, reject) => client.exec('cat', (err, ch) => (err ? reject(err) : resolve(ch))))
    const echo = async (text: string): Promise<number> => {
      const at = performance.now()
      const back = new Promise<string>((resolve) => shell.once('data', (d: Buffer) => resolve(String(d))))
      shell.write(text)
      expect(await back).toBe(text)
      return performance.now() - at
    }
    await echo('a')
    expect(await echo('b')).toBeGreaterThanOrEqual(79)
    const size = 3 * 1024 * 1024
    expect(Number((await exec(client, `head -c ${size} /dev/zero | wc -c`)).out)).toBe(size)
    expect((await exec(client, `head -c ${size} /dev/zero`)).out.length).toBe(size)
    const dropped = new Promise((resolve) => client.once('close', resolve))
    far.cut()
    await dropped
    await expect(signIn(sshd, far.port)).rejects.toThrow()
    far.heal()
    await signIn(sshd, far.port)
  }, 30_000)
})
