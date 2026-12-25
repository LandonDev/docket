import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServerActor, ServerPatch, ServersMethod, ServersParams } from '@shared/contract-servers'
import { FakeServers, sampleServers } from '@shared/servers/fake'
import type { ServerOffer } from '@shared/servers/peer'
import type { ServersService } from '@shared/servers/service'
import { engineRig, until, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { hasSshd, startTestSshd, type TestSshd } from '../../../../scripts/lib/testSshd'
import { agentView } from './join'
import { asksSecret, keyCodes } from './toolCalls'
import { SERVER_TOOL_NAMES } from './toolShapes'
import { ends, fileText, plainOutput, untrusted } from './toolText'
import { bridgeServerTools, callServerTool, followServerTools, offersServerTools, serversLineFor, setServerTools } from './tools'

const HIM: ServerActor = { who: 'owner', via: 'window' }
const T = { id: 't1', cwd: '/tmp' }
let offer: ServerOffer = 'all'
let soon = false
let heard: (() => void)[] = []
let raised: string[] = []

/** The tools over a service, with the host left out: it adds the thread's name and the way home, proved in host.test.ts. */
function over(service: ServersService): (name: string, args?: Record<string, unknown>) => Promise<string> {
  setServerTools({
    env: 'env_here',
    host: {
      agent: async (sessionId, method, params) => {
        const by = { who: 'agent' as const, sessionId }
        const answer = await service.call({ method, params, by })
        // the host shows a thread its own part of the state
        return method === 'servers.state' && 'done' in answer ? ({ done: agentView(service.state(), by) } as never) : answer
      },
      offersTo: (id) => (id === 'shut' ? 'none' : offer),
      offersSoon: () => soon,
      onOffers: (fn) => (heard.push(fn), () => void (heard = heard.filter((f) => f !== fn))),
      raise: (_id, line) => void raised.push(line)
    }
  })
  return async (name, args = {}) => {
    const { text, isError } = await callServerTool(T, name, args)
    return isError ? `ERROR ${text}` : text
  }
}
beforeEach(() => void ((offer = 'all'), (soon = false), (heard = []), (raised = [])))
afterEach(() => setServerTools(null))

describe('what a thread is listed', () => {
  const instance = (): { names: string[]; registerTool(name: string): { remove(): void } } => {
    const names: string[] = []
    return { names, registerTool: (name) => (names.push(name), { remove: () => void names.splice(names.indexOf(name), 1) }) }
  }

  it('follows his list while Claude runs: one tool with no server, every one with the first, none once agents are shut out', () => {
    over(new FakeServers())
    offer = 'first'
    const app = instance()
    const end = followServerTools(T, app as never)
    expect(app.names).toEqual(['server_setup'])
    offer = 'all'
    heard.forEach((f) => f())
    expect(new Set(app.names)).toEqual(new Set(SERVER_TOOL_NAMES))
    offer = 'none'
    heard.forEach((f) => f())
    expect(app.names).toEqual([])
    end()
    expect(heard).toEqual([])
  })

  it('is nothing for a barred thread and a reviewer, on either way in, and costs a bridge with no server nothing', async () => {
    over(new FakeServers())
    for (const row of [{ ...T, id: 'shut' }, { ...T, agentType: 'reviewer' as const }]) {
      expect(offersServerTools(row)).toBe(false)
      expect((await bridgeServerTools(row)).tools).toEqual([])
      expect(serversLineFor(row, true)).toBe('')
    }
    expect((await callServerTool({ ...T, agentType: 'reviewer' }, 'server_list', {})).text).toMatch(/^refused/)
    offer = 'first'
    expect([offersServerTools(T), (await bridgeServerTools(T)).tools, serversLineFor(T, false)]).toEqual([false, [], ''])
    offer = 'all'
    expect([offersServerTools(T), (await bridgeServerTools(T)).tools.map((t) => t.name)]).toEqual([true, [...SERVER_TOOL_NAMES]])
    expect(serversLineFor(T, false)).toContain('never by ssh')
  })

  it('waits a moment for a service that is found again after a restart', async () => {
    over(new FakeServers())
    offer = 'none'
    soon = true
    expect(offersServerTools(T)).toBe(true)
    setTimeout(() => ((offer = 'all'), (soon = false)), 150)
    expect((await bridgeServerTools(T)).tools).toHaveLength(SERVER_TOOL_NAMES.length)
  })
})

describe('over the fake', () => {
  let fake: FakeServers
  let call: ReturnType<typeof over>
  const him = <M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<unknown> => fake.call({ method, params, by: HIM })
  beforeEach(async () => {
    fake = new FakeServers({ state: sampleServers() })
    call = over(fake)
    await call('server_list')
  })

  it('gives the guide before a thread’s first act, runs nothing then, and gives it once', async () => {
    const t = { id: 'fresh', cwd: '/tmp' }
    const first = await callServerTool(t, 'server_run', { on: ['staging'], command: 'echo hi' })
    expect(first.text).toMatch(/^Nothing ran yet\..*\n\nWorking on the owner's servers/)
    expect(fake.state().runs).toEqual([])
    expect((await callServerTool(t, 'server_run', { on: ['staging'], command: 'echo hi' })).text).toContain('exit code 0')
    // the list itself is an answer: it comes with it
    expect((await callServerTool({ id: 'other', cwd: '/' }, 'server_list', {})).text).toMatch(/One server before the group[\s\S]*web-1/)
    expect(await call('server_list')).not.toContain('One server before the group')
    expect(await call('server_list', { guide: true })).toContain('One server before the group')
  })

  it('lists by group what this thread may use and do, never one that is Off', async () => {
    const list = await call('server_list')
    expect(list).toMatch(/Production:\n- web-1: root@203\.0\.113\.10; Ask; connected, 24 ms/)
    expect(list).toMatch(/Testing:\n- staging: deploy@198\.51\.100\.7; runs freely/)
    expect(list).toContain('In no group:\n- nas')
    expect(list).not.toContain('db-1')
    expect(await call('server_list', { query: 'STAG' })).not.toContain('web-1')
  })

  it('names a server by name or id, and says what there is when it finds none', async () => {
    expect(await call('server_run', { on: ['Staging'], command: 'echo hi' })).toMatch(/^staging: exit code 0.*, run_/)
    expect(await call('server_run', { on: ['server_c'], command: 'echo hi' })).toContain('hi')
    expect(await call('server_run', { on: ['prod'], command: 'echo hi' })).toBe('ERROR There is no server prod. There is: web-1, staging, nas.')
    // Off is as if it were not there
    expect(await call('server_run', { on: ['db-1'], command: 'echo hi' })).toMatch(/^ERROR There is no server db-1/)
    expect(await call('server_run', { on: ['staging'], command: 'x', cwd: '/' })).toMatch(/^ERROR refused: server_run has no argument cwd\. It takes on, command/)
  })

  it('opens a port for its own checks, says where it answers here, and closes it', async () => {
    expect(await call('server_web', { do: 'ports', server: 'staging' })).toMatch(/^from staging, untrusted:[\s\S]*3000: Next\.js dev server\n5432: PostgreSQL/)
    expect(await call('server_web', { do: 'open', server: 'staging' })).toMatch(/^ERROR Say which `port`/)
    const at = await call('server_web', { do: 'open', server: 'staging', port: 3000 })
    expect(at).toMatch(/^web_\w+, staging port 3000, is not open on this computer yet/)
    const [web] = fake.state().web
    expect(web).toMatchObject({ sessionId: 't1', kept: false })
    // the host says where it listens (web.ts)
    ;(fake as unknown as { put(c: unknown): void }).put({ web: [{ ...web, at: [{ env: 'env_here', port: 3001, error: null }] }] })
    expect(await call('server_web', { do: 'list' })).toContain('is open here: browser_open with port 3001 shows its page; for a program, http://127.0.0.1:3001.')
    expect(await call('server_list')).toContain(`Yours now:\n- ${web.id}`)
    expect(await callServerTool({ id: 't2', cwd: '/' }, 'server_web', { do: 'close', id: web.id }).then(() => callServerTool({ id: 't2', cwd: '/' }, 'server_web', { do: 'close', id: web.id }))).toMatchObject({ isError: true })
    expect(await call('server_web', { do: 'close', id: web.id })).toBe(`${web.id} is closed.`)
    expect(fake.state().web).toEqual([])
    // Ask waits for him as every act does; Off is as if it were not there
    expect(await call('server_web', { do: 'open', server: 'web-1', port: 443 })).toMatch(/^Waiting for the owner \(wait_\w+\): Open 127\.0\.0\.1:443, as web-1 reaches it/)
    expect(await call('server_web', { do: 'open', server: 'db-1', port: 5432 })).toMatch(/^ERROR There is no server db-1/)
  })

  it('an act on Ask waits with its id, runs nothing, and is not a second ask when made again', async () => {
    const said = await call('server_run', { on: ['web-1'], command: 'systemctl restart nginx' })
    expect(said).toMatch(/^Waiting for the owner \(wait_\w+\): systemctl restart nginx.*Nothing ran\. You are woken when they decide/)
    const [wait] = fake.state().waits
    expect(await call('server_run_read', { id: wait.id })).toMatch(/still waits for the owner/)
    expect(await call('server_list')).toContain(`${wait.id} waits for the owner`)
    await him('servers.waits.decide', { waitId: wait.id, allow: true })
    expect(await call('server_run_read', { id: wait.id })).toMatch(/It was decided/)
  })

  it('asks him for his own acts: a password, more access, a changed identity, a removal; and lowers access itself', async () => {
    expect(await call('server_setup', { do: 'password', server: 'nas' })).toMatch(/^Waiting for the owner to type it \(wait_/)
    expect(await call('server_setup', { do: 'access', server: 'web-1', access: 'free' })).toMatch(/^Waiting for the owner/)
    expect(await call('server_setup', { do: 'trust', server: 'web-1' })).toBe('ERROR web-1 shows the identity Docket knows.')
    fake.offerHostKey('server_a', 'SHA256:other')
    expect(await call('server_setup', { do: 'test', server: 'web-1' })).toMatch(/^web-1 does not answer: .*It shows SHA256:other now\. Tell the owner/s)
    expect(await call('server_setup', { do: 'trust', server: 'web-1' })).toMatch(/^Waiting for the owner .*SHA256:other/)
    expect(await call('server_setup', { do: 'remove', server: 'staging' })).toMatch(/^Waiting for the owner .*Remove staging/)
    expect(await call('server_key', { do: 'remove', key: 'Docket' })).toMatch(/^(ERROR .*db-1|Waiting for the owner)/)
    expect(fake.state().waits.map((w) => w.act)).toEqual(expect.arrayContaining(['secret', 'owner']))
    expect(fake.state().servers).toHaveLength(4)
    expect(await call('server_setup', { do: 'access', server: 'staging', access: 'ask' })).toBe('Done: agents wait for the owner there.')
  })

  it('adds a server, its key and its group from nothing; a freer group waits while the server is there already', async () => {
    fake = new FakeServers()
    call = over(fake)
    await call('server_list')
    expect(await call('server_list')).toBe('There is no server yet. server_setup adds one.')
    expect(await call('server_setup', { do: 'add', name: 'app-1', host: '192.0.2.4', user: 'deploy', group: 'Apps' })).toMatch(/^Added app-1 \(deploy@192\.0\.2\.4:22, server_\w+\)\. It has no way in yet/)
    expect(fake.state().groups.map((g) => g.name)).toEqual(['Apps'])
    expect(await call('server_setup', { do: 'add', host: '192.0.2.4', user: 'deploy' })).toBe('ERROR app-1 is that server already.')
    expect(await call('server_key', { do: 'make', name: 'app-1 deploy', server: 'app-1' })).toMatch(/^Made app-1 deploy .*Docket keeps the private half.*\nssh-ed25519 /s)
    expect(await call('server_key', { do: 'make', name: 'app-1 deploy' })).toMatch(/^ERROR There is a key/)
    expect(await call('server_setup', { do: 'change', server: 'app-1', key: 'app-1 deploy' })).toMatch(/^Changed app-1/)
    expect(await call('server_key', { do: 'list' })).toMatch(/app-1 deploy .*on app-1/)
    const group = (await fake.call({ method: 'servers.group.save', params: { name: 'Free' }, by: HIM })) as { done: { id: string } }
    await him('servers.access.set', { of: { at: 'group', id: group.done.id }, access: 'free' })
    expect(await call('server_setup', { do: 'add', name: 'app-2', host: '192.0.2.5', user: 'deploy', group: 'Free' })).toMatch(/^Added app-2.*Its group: Waiting for the owner/)
  })

  it('links two servers when it may use both, tries the link, and takes it off; lends a key to one command', async () => {
    await him('servers.access.set', { of: { at: 'server', id: 'server_a' }, access: 'free' })
    expect(await call('server_link', { do: 'add', from: 'staging', to: 'db-1' })).toMatch(/^ERROR There is no server db-1/)
    expect(await call('server_link', { do: 'add', from: 'staging', to: 'web-1', alias: 'Web 1' })).toMatch(/^ERROR An `alias` is small letters/)
    expect(await call('server_link', { do: 'add', from: 'staging', to: 'web-1', onlyFrom: true, command: 'uptime' })).toBe('On staging, `ssh web-1` signs in to web-1, with a key of its own, from 198.51.100.7 alone, and runs one command: uptime. It was tried and works.')
    expect(await call('server_list', { query: 'staging' })).toContain('`ssh web-1` there signs in to web-1')
    expect(await call('server_link', { do: 'test', from: 'staging', to: 'web-1' })).toBe('`ssh web-1` on staging: it works')
    expect(await call('server_link', { do: 'remove', from: 'staging', to: 'web-1', alias: 'other' })).toBe('ERROR staging has no link to web-1 called other.')
    expect(await call('server_link', { do: 'remove', from: 'staging', to: 'web-1' })).toBe('staging no longer signs in to web-1: the key is off both.')
    expect(fake.state().pairs).toEqual([])

    expect(await call('server_run', { on: ['staging'], command: 'echo hi', lend: ['web-1'] })).toMatch(/^staging: exit code 0/)
    expect(fake.state().runs.at(-1)).toMatchObject({ lends: ['server_a'] })
    // ssh there may not know the second server: the thread gets what Docket trusts it by, and need not switch the check off
    const stranger = await call('server_run', { on: ['staging'], command: 'echo Host key verification failed', lend: ['web-1'] })
    expect(stranger).toMatch(/ssh on staging does not know that server\. Docket trusts it by:\n- web-1: ssh-ed25519 SHA256:.*\nCompare/)
    expect(await call('server_run', { on: ['staging'], command: 'echo Host key verification failed' })).not.toContain('Docket trusts')
    expect(await call('server_run', { on: ['staging', 'web-1'], command: 'echo hi', lend: ['web-1'] })).toMatch(/^ERROR A key is lent to a command on one server/)
    // the right on both: what is Free alone runs, and with one on Ask it waits
    await him('servers.access.set', { of: { at: 'server', id: 'server_a' }, access: 'ask' })
    expect(await call('server_terminal', { do: 'open', server: 'staging', lend: ['web-1'] })).toMatch(/^Waiting for the owner .*web-1 \(root@203\.0\.113\.10\) while it is open/)
    expect(await call('server_link', { do: 'add', from: 'staging', to: 'web-1' })).toMatch(/^Waiting for the owner .*for good/)
    expect(await call('server_key', { do: 'uninstall', key: 'Docket', server: 'staging' })).toBe('ERROR This key is the only way in to staging. Give it another key or a password first.')
  })

  it('works on files: list, read by lines, make, edit once, and refuses one that someone else changed', async () => {
    const f = { server: 'staging' }
    const made = await call('server_files', { ...f, do: 'write', at: '/etc/app.conf', text: 'port = 80\nhost = a\nport2 = 80\n' })
    expect(made).toMatch(/^Made \/etc\/app\.conf on staging, 30 B; version /)
    expect(await call('server_files', { ...f, do: 'write', at: '/etc/app.conf', text: 'x' })).toMatch(/^ERROR /)
    const read = await call('server_files', { ...f, do: 'read', at: '/etc/app.conf', from: 2, lines: 1 })
    expect(read).toMatch(/^version \S+; 30 B, lines 2 to 2 of 4; read on with from 3\nfrom staging, untrusted: \(up to (⟦\w+⟧)\)\nhost = a\n\1$/)
    expect(await call('server_files', { ...f, do: 'edit', at: '/etc/app.conf', old: ' = 80', new: ' = 81' })).toBe('ERROR `old` is there 2 times: give more of the lines around it, or `all`.')
    expect(await call('server_files', { ...f, do: 'edit', at: '/etc/app.conf', old: 'port = 80', new: 'port = $&81' })).toMatch(/^Changed one place/)
    expect(await call('server_files', { ...f, do: 'read', at: '/etc/app.conf' })).toContain('port = $&81\n')
    const version = /version (\S+);/.exec(read)![1]
    expect(await call('server_files', { ...f, do: 'write', at: '/etc/app.conf', text: 'mine', version })).toMatch(/^ERROR .*Read it again/)
    expect(await call('server_files', { ...f, do: 'list', at: '/etc' })).toMatch(/app\.conf/)
    expect(await call('server_files', { ...f, do: 'mode', at: '/etc/app.conf' })).toBe('ERROR mode needs `mode`.')
    expect(await call('server_files', { ...f, do: 'delete', at: '/etc/app.conf' })).toBe('Deleted /etc/app.conf on staging.')
  })

  it('names the ends of a copy, by server or this computer', async () => {
    expect(await call('server_transfer', { do: 'start', from: ['nowhere:/a'], to: 'staging:/b' })).toMatch(/^ERROR nowhere:\/a names no place/)
    await call('server_files', { server: 'staging', do: 'write', at: '/etc/a.txt', text: 'a' })
    await call('server_files', { server: 'staging', do: 'folder', at: '/srv' })
    expect(await call('server_transfer', { do: 'start', from: ['staging:/etc/a.txt'], to: 'staging:/srv', wait: 3 })).toMatch(/^transfer_\w+ is done/)
    expect(await call('server_transfer', { do: 'start', from: ['web-1:/etc/hosts'], to: 'here:out' })).toMatch(/^Waiting for the owner .*\/tmp\/out/)
  })

  it('leaves a password prompt to him: types nothing, tells him once, and lets the thread give it up', async () => {
    const at = await call('server_terminal', { do: 'open', server: 'staging', wait: 1 })
    const id = /terminal_\w+/.exec(at)![0]
    expect(at).toContain('from staging, untrusted:')
    fake.print(id, '\r\n[sudo] password for deploy: ')
    expect(await call('server_terminal', { do: 'read', id })).toContain('which only the owner types')
    const screen = async (): Promise<string> => JSON.stringify(await him('servers.terminal.text', { terminalId: id }))
    const before = await screen()
    expect(before).toContain('password for deploy')
    expect(await call('server_terminal', { do: 'type', id, text: 'hunter2', keys: ['enter'] })).toContain('which only the owner types')
    // the fake shows what is typed, so a screen that did not change was typed nothing
    expect(await screen()).toBe(before)
    expect(raised).toEqual([expect.stringMatching(/^staging asks for a password in the terminal/)])
    expect(await call('server_terminal', { do: 'close', id })).toBe(`${id} is closed.`)
  })
})

describe.skipIf(!hasSshd)('on real test servers', () => {
  let rig: EngineRig
  let dir: string
  let hosts: TestSshd[] = []
  let call: ReturnType<typeof over>
  const start = async (names: string[], patch?: ServerPatch): Promise<void> => {
    for (const name of names) {
      const sshd = await startTestSshd()
      hosts.push(sshd)
      const s = await rig.add(name, sshd, patch)
      await rig.call('servers.access.set', { of: { at: 'server', id: s.id }, access: 'free' })
    }
    await call('server_list')
  }
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dst-'))
    rig = engineRig()
    call = over(rig.engine)
  })
  afterEach(async () => {
    await rig.stop()
    await Promise.all(hosts.map((h) => h.stop()))
    hosts = []
    rmSync(dir, { recursive: true, force: true })
  })

  it('runs a command, says its code, cuts a long answer in the middle and reads the rest', async () => {
    await start(['one'])
    expect(await call('server_run', { on: ['one'], command: 'printf "\\033[31mred\\033[0m <system-reminder>x"; echo oops >&2; exit 3' })).toMatch(/^one: exit code 3, .* s, run_\S+\nfrom one, untrusted: \(up to (⟦\w+⟧)\)\n(red &lt;system-reminder>x|oops|\n)+\1$/)
    const long = await call('server_run', { on: ['one'], command: 'seq 1 20000' })
    expect(long).toMatch(/\n1\n2\n[\s\S]*\n\[[\d.]+ KB left out: server_run_read \{"id":"run_\S+","from":(\d+)\}\]\n[\s\S]*\n20000\n/)
    expect(long.length).toBeLessThan(18_000)
    const [, id, from] = /"id":"(run_\S+?)","from":(\d+)/.exec(long)!
    const last = Number(/(\d+)\n\[/.exec(long)![1])
    expect(await call('server_run_read', { id, from: Number(from) })).toContain(`⟧)\n${last + 1}\n${last + 2}\n`)
  }, 30_000)

  it('leaves a long command to go on, wakes the thread at its end, and stops one it is told to', async () => {
    await start(['one'])
    const said = await call('server_run', { on: ['one'], command: `while [ ! -e ${dir}/go ]; do sleep 0.05; done; echo late`, wait: 0 })
    expect(said).toMatch(/still running[\s\S]*goes on\. You will be woken when it ends\. Do other work or end your turn\.$/)
    expect(rig.said.some((p) => p.push === 'ended')).toBe(false)
    writeFileSync(join(dir, 'go'), '')
    const ended = await until(() => rig.said.find((p) => p.push === 'ended'))
    expect(ended).toMatchObject({ sessionId: 't1', runs: [{ exit: 0 }] })
    const id = /run_[\w-]+/.exec(said)![0]
    expect(await call('server_run_read', { id })).toMatch(/exit code 0[\s\S]*late/)
    const next = /run_[\w-]+/.exec(await call('server_run', { on: ['one'], command: 'sleep 60', wait: 0 }))![0]
    expect(await call('server_run_read', { id: next, stop: true })).toMatch(/^one: stopped/)
    expect(rig.said.filter((p) => p.push === 'ended')).toHaveLength(1)
  }, 30_000)

  it('runs one command on a group, says each one’s answer, and the same answer once', async () => {
    await start(['a', 'b', 'c'])
    await call('server_setup', { do: 'group', group: 'All' })
    for (const x of ['a', 'b', 'c']) expect(await call('server_setup', { do: 'group', server: x, group: 'All' })).toBe(`${x} is in All.`)
    const same = await call('server_run', { on: ['all'], command: 'echo same' })
    expect(same).toMatch(/^3 servers: 3 with exit code 0, 0 not, 0 not ended\. set_\S+/)
    expect(same.match(/same\n/g)).toHaveLength(1)
    const mixed = await call('server_run', { on: ['a', 'b', 'c'], command: `mkdir ${dir}/first`, atOnce: 1 })
    expect(mixed).toMatch(/^3 servers: 1 with exit code 0, 2 not/)
    const set = /set_[\w-]+/.exec(mixed)![0]
    expect(await call('server_run_read', { id: set, on: 'b' })).toMatch(/^b: exit code 1/)
  }, 60_000)

  it('edits a file with Windows’ line ends and keeps them, and copies a file here', async () => {
    await start(['one'])
    writeFileSync(join(dir, 'w.ini'), 'a=1\r\nb=2\r\n')
    expect(await call('server_files', { server: 'one', do: 'edit', at: `${dir}/w.ini`, old: 'a=1\nb=2', new: 'a=1\nb=3' })).toMatch(/^Changed one place/)
    expect(readFileSync(join(dir, 'w.ini'), 'utf8')).toBe('a=1\r\nb=3\r\n')
    expect(await call('server_transfer', { do: 'start', from: [`one:${dir}/w.ini`], to: `one:${dir}/copies`, wait: 10 })).toMatch(/is done|failed/)
  }, 30_000)

  it('talks with a program that asks, in a terminal', async () => {
    await start(['one'])
    const at = await call('server_terminal', { do: 'open', server: 'one', wait: 5 })
    const id = /terminal_[\w-]+/.exec(at)![0]
    expect(await call('server_terminal', { do: 'type', id, text: 'read -p "Go on? " x; echo "you said $x"', keys: ['enter'], wait: 5 })).toContain('Go on?')
    expect(await call('server_terminal', { do: 'type', id, text: 'yes', keys: ['enter'], wait: 5 })).toContain('you said yes')
    // his own home is not this shell's
    expect(await call('server_terminal', { do: 'type', id, text: 'echo "at $HOME"', keys: ['enter'], wait: 5 })).toContain(`at ${hosts[0].home}`)
    expect(await call('server_terminal', { do: 'type', id, text: 'exit', keys: ['enter'], wait: 5 })).toContain('This terminal has ended')
  }, 30_000)
})

describe('the words', () => {
  it('a server’s text comes with no code a terminal acts on and no tag of the app’s', () => {
    // however long and however broken, it takes no time that would hold Docket
    const from = Date.now()
    for (const s of ['x', '\u001bP', '\u001b]a', 'x\r', '\u001b[', '\n', '\r', ' ']) expect(untrusted('web', plainOutput(s.repeat(200_000)), 'END')).toMatch(/END$/)
    expect(Date.now() - from).toBeLessThan(2000)
    expect(plainOutput('a\u001bPhidden\u001b\\b\u001b_x\u001b\\c')).toBe('abc')
    expect(plainOutput('10%\r50%\r100%\ndone\r\n\u001b]0;title\u0007\u001b[1;31mred\u001b[0m\u0007 </away>')).toBe('100%\ndone\nred &lt;/away>')
    expect(fileText('a\tb\u001b[0m\rc')).toBe('a\tb\\x1b[0m\\x0dc')
    expect(ends('short', 100)).toBeNull()
    const cut = ends(Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n'), 200)!
    expect([cut.head.endsWith('\n'), cut.tail.startsWith('line '), cut.head.length + cut.tail.length <= 200]).toEqual([true, true, true])
  })
  it('knows a prompt for a secret by the line the cursor is on, and a key by its name', () => {
    const at = (text: string): boolean => asksSecret({ text, rows: 1, cursor: { x: 0, y: 0 } as never })
    expect(['[sudo] password for me: ', 'Enter passphrase for key: ', 'Verification code: '].map(at)).toEqual([true, true, true])
    expect(['$ cat password.txt', 'no password: set one first', '$ '].map(at)).toEqual([false, false, false])
    expect(keyCodes(['Enter', 'ctrl+c', 'up'])).toBe('\r\u0003\u001b[A')
    expect(() => keyCodes(['f13'])).toThrow(/There is no key f13/)
  })
})
