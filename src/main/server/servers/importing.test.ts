import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ImportList, ImportTaken, ServersMethod, ServersParams, ServersState } from '@shared/contract-servers'
import { engineRig, until } from '../../../../scripts/lib/serversEngineRig'
import { hasSshd, startTestSshd, type TestSshd } from '../../../../scripts/lib/testSshd'
import { openDoor } from '../../servers/door'
import { madeHome, type MadeHome } from '../../servers/openssh/openssh.testkit'
import { ServersHost, type ServersHostDeps } from './host'
import { jumpOf, readOwnKeys, readSshConfig } from './sshConfig'

/** Every home here is made up (openssh.testkit.ts): his own `~/.ssh` is never read. */
const closing: (() => unknown)[] = []
let home: MadeHome
beforeEach(() => {
  home = madeHome()
  closing.push(() => home.stop())
})
afterEach(async () => {
  for (const c of closing.splice(0).reverse()) await c()
})
const hostOf = (list: ImportList, name: string) => list.hosts.find((h) => h.configHost === name)
const why = (list: ImportList, word: string) => list.lines!.filter((l) => l.text.toLowerCase().startsWith(word)).map((l) => [l.why, l.hosts])

describe('his ssh config, read', () => {
  it('names each host as ssh takes it: Include, patterns, ports, logins, jumps, keys', async () => {
    home.key('work')
    home.key('id_ed25519')
    home.put('config', ['Include parts/*.conf', 'Host web www', '  HostName 10.0.0.5', '  Port 2222', 'Host *.lan', '  User lan', 'Host nas.lan', '  ProxyJump gate', 'Host *', '  User deploy', ''].join('\n'))
    mkdirSync(join(home.ssh, 'parts'))
    home.put('parts/one.conf', 'Host gate\n  HostName gate.example.com\n  User "root"\n  IdentityFile ~/.ssh/work\nHost deep\n  ProxyJump admin@10.9.9.9:2200,gate\n')
    const list = await readSshConfig(true)
    expect(list.hosts.map((h) => h.configHost).sort()).toEqual(['10.9.9.9', 'deep', 'gate', 'nas.lan', 'web', 'www'])
    expect(hostOf(list, 'web')).toMatchObject({ host: '10.0.0.5', port: 2222, user: 'deploy', via: null, keyFiles: ['~/.ssh/id_ed25519'], needsOpenssh: false, have: null })
    expect(hostOf(list, 'gate')).toMatchObject({ host: 'gate.example.com', port: 22, user: 'root' })
    expect(hostOf(list, 'gate')!.keyFiles[0]).toBe('~/.ssh/work')
    expect(hostOf(list, 'nas.lan')).toMatchObject({ host: 'nas.lan', user: 'lan', via: 'gate' })
    // a jump that is no host of the config is one of the list; the one after it keeps its own way, and he is told
    expect(hostOf(list, '10.9.9.9')).toMatchObject({ port: 2200, user: 'admin', via: null })
    expect(hostOf(list, 'deep')).toMatchObject({ via: 'gate' })
    expect(why(list, 'proxyjump')).toEqual([['gate is reached by its own way, not through 10.9.9.9', ['deep']]])
    expect(JSON.stringify(list)).not.toContain('PRIVATE KEY')
  })

  it('names every line it will not do, with the hosts it stands for, and none that ask for nothing', async () => {
    home.put('config', ['Include ~/.ssh/gone', 'Host a', '  RemoteCommand tmux attach', '  LocalForward 8080 localhost:80', '  ForwardAgent yes', 'Host b', '  ForwardAgent no', '  RequestTTY yes', '  StrictHostKeyChecking no', 'Host a b', '  ForwardX11 yes', 'Host *.internal', '  User x', 'Host bad/name', 'Match user nobody', '  DynamicForward 1080', ''].join('\n'))
    const list = await readSshConfig(true)
    expect(list.hosts.map((h) => h.configHost)).toEqual(['a', 'b'])
    expect(why(list, 'include')).toEqual([['That file is not there', []]])
    expect(why(list, 'remotecommand')).toEqual([['A terminal opens a shell', ['a']]])
    expect(why(list, 'forwardagent')).toEqual([['Docket lends no keys but through a link between servers', ['a']]])
    expect(why(list, 'stricthostkeychecking')).toEqual([['Docket always stops at a changed identity', ['b']]])
    expect(why(list, 'forwardx11')).toEqual([['Docket shows no windows of a server', ['a', 'b']]])
    expect(why(list, 'dynamicforward')).toEqual([['Docket is no proxy', []]])
    expect(why(list, 'host')).toEqual([['Docket cannot take the name bad/name', []], ['A pattern names no host', []]])
    expect(list.lines!.find((l) => l.text.startsWith('LocalForward'))).toMatchObject({ file: '~/.ssh/config', line: 4 })
    expect(list.lines).toHaveLength(9)
  })

  it("says ssh's own words for a config ssh refuses, and answers none for one that is not there", async () => {
    expect(await readSshConfig(true)).toEqual({ hosts: [], lines: [], own: true })
    home.put('config', 'Host a\n  Port many\n')
    await expect(readSshConfig(true)).rejects.toThrow(/~\/.ssh\/config.* line \d+.*many/i)
  })

  it('knows what needs OpenSSH, and holds the hosts he trusts already, hashed names too', async () => {
    home.key('ca')
    home.key('signed')
    home.certify(join(home.ssh, 'ca'), join(home.ssh, 'signed'), 'x')
    const [one, two, three] = ['h1', 'h2', 'h3'].map((n) => readFileSync(`${home.key(n)}.pub`, 'utf8').trim().split(' ').slice(0, 2).join(' '))
    home.put('known_hosts', `10.0.0.1,other ${one}\n[10.0.0.2]:2200 ${two}\n@cert-authority *.corp ${three}\n@revoked * ${three}\n10.0.0.1 ${three}\n`)
    execFileSync('ssh-keygen', ['-H', '-f', join(home.ssh, 'known_hosts')], { stdio: 'pipe' })
    home.put('config', 'Host a\n  HostName 10.0.0.1\nHost b\n  HostName 10.0.0.2\n  Port 2200\nHost c\n  IdentityFile ~/.ssh/signed\nHost d\n  ProxyCommand nc %h %p\n')
    const list = await readSshConfig(true)
    const print = (n: string): string => execFileSync('ssh-keygen', ['-lf', join(home.ssh, `${n}.pub`)], { encoding: 'utf8' }).split(' ')[1]
    expect(list.hosts.map((h) => h.known)).toEqual([[{ type: 'ssh-ed25519', fingerprint: print('h1') }], [{ type: 'ssh-ed25519', fingerprint: print('h2') }], [], []])
    expect(list.hosts.map((h) => h.needsOpenssh)).toEqual([false, false, true, true])
  })

  it('reads a jump, and a key only where the config names it', async () => {
    expect(jumpOf('root@[::1]:22')).toEqual({ user: 'root', host: '::1', port: 22 })
    expect(jumpOf('ssh://gate')).toEqual({ user: null, host: 'gate', port: null })
    home.key('work')
    home.key('other')
    home.put('config', 'Host a\n  IdentityFile ~/.ssh/work\n')
    const [work, other, up] = await readOwnKeys(['~/.ssh/work', '~/.ssh/other', '../../etc/passwd'])
    expect([work.text?.includes('PRIVATE KEY'), other.text, up.text, other.words]).toEqual([true, null, null, 'The ssh config names no such key'])
  })
})

describe.skipIf(!hasSshd)('hosts he picked, on real test servers', () => {
  const sshd = async (): Promise<TestSshd> => {
    const s = await startTestSshd()
    closing.push(() => s.stop())
    return s
  }
  /** One of his computers: a real service behind its real door, and the host over it. */
  async function computer(env: string, deps: Partial<ServersHostDeps> = {}, by: 'docket' | 'unit' = 'docket') {
    const dir = mkdtempSync(join(tmpdir(), 'dsi-'))
    const r = engineRig({ ids: `${env}_` } as never)
    const socket = join(dir, 's.sock')
    const door = await openDoor(r.engine, socket)
    const host = new ServersHost({
      env, build: '1.0.2', runtime: { place: { by, socket, dir }, carried: () => null }, home: () => null,
      far: { mayServe: () => false, online: () => false, name: (id) => id, call: () => Promise.reject(new Error('no')) },
      threads: { root: (id) => id, barred: () => false, wake: () => {}, raise: () => {}, mark: () => {} },
      streams: {} as never, judgeFile: () => {}, log: () => {}, ...deps
    })
    closing.push(() => rmSync(dir, { recursive: true, force: true }), () => r.stop(), () => door.close(), () => host.close())
    const me = <M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<any> => host.call(method, params, { press: () => ({ via: 'window' }), connection: {}, holder: { local: '1' }, push: () => {}, alive: () => true })
    await me('servers.state', {})
    return { host, me, state: (): ServersState => host.state(), r }
  }
  const setUp = async (): Promise<{ web: TestSshd; gate: TestSshd }> => {
    const [web, gate] = [await sshd(), await sshd()]
    const pub = readFileSync(`${home.key('work')}.pub`, 'utf8')
    for (const s of [web, gate]) s.allow(pub)
    home.put('config', `Host web\n  Port ${web.port}\n  ProxyJump gate\nHost gate\n  Port ${gate.port}\nHost *\n  HostName 127.0.0.1\n  User ${web.user}\n  IdentityFile ~/.ssh/work\n`)
    home.put('known_hosts', `[127.0.0.1]:${gate.port} ${readFileSync(join(gate.dir, 'host.pub'), 'utf8')}`)
    return { web, gate }
  }

  it('come in once each, with the way they go through, sign in with the keys where they are, and are trusted as they were', async () => {
    const { gate } = await setUp()
    const mac = await computer('env_mac')
    const read = (await mac.me('servers.import.read', { env: 'env_mac' })) as ImportList
    expect(read.hosts.map((h) => [h.configHost, h.via, h.have])).toEqual([['web', 'gate', null], ['gate', null, null]])
    // the list alone adds nothing
    expect(mac.state()).toMatchObject({ servers: [], keys: [] })
    const taken = (await mac.me('servers.import.take', { env: null, hosts: ['web'], withKeys: false })) as ImportTaken
    expect(taken.left).toEqual([])
    expect(taken.servers.map((s) => [s.name, s.auth])).toEqual([['gate', { by: 'openssh', configHost: 'gate' }], ['web', { by: 'openssh', configHost: 'web' }]])
    const [g, w] = taken.servers
    expect(w.via).toBe(g.id)
    await until(() => mac.state().hostKeys.length === 1)
    expect(mac.state().hostKeys).toEqual([{ serverId: g.id, trusted: { type: 'ssh-ed25519', fingerprint: gate.hostFingerprint, at: expect.any(Number), by: 'owner' }, changed: null }])
    expect(await mac.me('servers.test', { id: w.id })).toMatchObject({ ok: true })
    expect(mac.state().keys).toEqual([])

    // again: what is here stays as it is, and only what is new comes
    home.put('config', `${readFileSync(join(home.ssh, 'config'), 'utf8')}\nHost fresh\n  Port 1\n`)
    const more = (await mac.me('servers.import.read', { env: null })) as ImportList
    expect(more.hosts.map((h) => h.have)).toEqual([w.id, g.id, null])
    const second = (await mac.me('servers.import.take', { env: null, hosts: ['web', 'gate', 'fresh', 'gone'], withKeys: true })) as ImportTaken
    expect(second.servers.map((s) => s.name)).toEqual(['fresh'])
    expect(second.left).toEqual([{ configHost: 'gone', words: 'The ssh config names it no more' }])
    expect(mac.state().servers).toHaveLength(3)
  })

  it('bring their keys in on his word, each once, and a locked one stays where it is', async () => {
    await setUp()
    home.key('locked', { passphrase: 'open' })
    home.put('config', `Host shut\n  HostName 10.0.0.9\n  User x\n  IdentityFile ~/.ssh/locked\n${readFileSync(join(home.ssh, 'config'), 'utf8').replace('Host *\n', 'Host web gate\n')}`)
    const mac = await computer('env_mac')
    const taken = (await mac.me('servers.import.take', { env: null, hosts: ['web', 'gate', 'shut'], withKeys: true })) as ImportTaken
    expect(mac.state().keys.map((k) => [k.name, k.from])).toEqual([['work', 'imported']])
    expect(taken.servers.map((s) => s.auth.by)).toEqual(['key', 'key', 'openssh'])
    expect(taken.left).toEqual([{ configHost: 'shut', words: expect.stringMatching(/^locked was not copied\. /) }])
    expect(await mac.me('servers.test', { id: taken.servers[1].id })).toMatchObject({ ok: true })
    // his files are as they were
    expect(readFileSync(join(home.ssh, 'work'), 'utf8')).toContain('PRIVATE KEY')
  })

  it("come from another of his computers, are reached from it, and leave its keys there; a thread asks for none of it", async () => {
    await setUp()
    // eslint-disable-next-line prefer-const
    let box: Awaited<ReturnType<typeof computer>>
    const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
    const asked: string[] = []
    const mac = await computer('env_mac', { home: () => ({ env: 'env_box', name: 'Box', url: null, request: (_m, p) => box.host.peer('env_mac', wire(p) as never).then(wire) }) })
    box = await computer('env_box', {
      far: {
        mayServe: () => true, online: () => true, name: () => 'MacBook Pro',
        call: (_env, args) => (asked.push(args.op), mac.host.serveFar('env_box', wire({ from: 'env_box', args })).then(wire))
      }
    }, 'unit')
    box.host.farUp('env_mac')
    const read = (await box.me('servers.import.read', { env: 'env_mac' })) as ImportList
    expect([read.own, read.hosts.length]).toEqual([true, 2])
    const taken = (await box.me('servers.import.take', { env: 'env_mac', hosts: ['web'], withKeys: true })) as ImportTaken
    expect(taken.servers.map((s) => [s.name, s.reachFrom, s.auth.by])).toEqual([['gate', 'env_mac', 'key'], ['web', 'env_mac', 'key']])
    await until(() => box.state().keys.length === 1)
    expect(box.state().keys[0].heldAt).toBe('env_mac')
    expect(box.r.state().keys).toEqual([])
    expect(await box.me('servers.test', { id: taken.servers[1].id })).toMatchObject({ ok: true })
    // the box's own service is another user: what comes in there without a copied key says what it needs
    const own = (await box.me('servers.import.take', { env: null, hosts: ['gate'], withKeys: false })) as ImportTaken
    expect([own.servers[0].auth.by, own.left]).toEqual(['password', [{ configHost: 'gate', words: 'It needs a key or a password' }]])
    await expect(box.host.agent('t1', 'servers.import.read', { env: null })).rejects.toMatchObject({ code: 'his-press' })
    await expect(mac.host.serveFar('env_box', { from: 'env_box', args: { op: 'sshKeys', files: ['~/.ssh/work'], by: { who: 'agent', sessionId: 't1' } } })).rejects.toMatchObject({ code: 'his-press' })
  })
})
