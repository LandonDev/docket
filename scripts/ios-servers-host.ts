/**
 * A host with Servers for the phone in a simulator (docs/agents/servers.md "14. The phone"): throwaway SSH servers on
 * loopback, the real Servers service over them behind its own socket, and a real Docket host with two threads, none of
 * them near his data, his keys or his app.
 *
 *   bun scripts/ios-servers-host.ts
 *
 * prints one line of JSON: `pairingLink` for a key that may approve, `control`, and each server's `id` and home. What
 * an agent does is posted to the control panel, as that thread, and what he does at his desk with no thread:
 *
 *   POST /call   { thread?, method, params }  → what the service answers: { done } or { waits }. A thread's goes by the
 *                                               host, as its tools' calls do, so its row says which servers it used
 *   POST /say    { thread, text }             → a row of the agent's in that thread
 *   POST /notice { device, thread, wait, body } → the notice of an act that waits, as the hub sends it, to a simulator
 *   POST /touch  { server }                 → a sign-in there that wants a security key touched, for 60 s
 *   POST /quit
 *
 * Ctrl-C, or /quit, ends the three processes and the servers.
 */
import { noHarness, idleDrivers } from './lib/noHarness'
import { execFileSync, fork, type ChildProcess } from 'node:child_process'
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { build } from 'esbuild'
import { bundleNodeScript } from './lib/bundle-node-script'
import { serve, type Ask, type Row } from './lib/iosServersWire'
import { SERVICE_EXTERNAL } from './lib/serversServiceBuild'
import { notificationPayload } from '../src/main/server/remote/apnsPayload'
import { madeHome } from '../src/main/servers/openssh/openssh.testkit'
import { freePort, startTestSshd, type TestSshd } from './lib/testSshd'

const [role, ...rest] = process.argv.slice(2)

async function host(root: string, socket: string): Promise<void> {
  const { configure } = await import('aliax-core')
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async (url) => {
      throw new Error(`no network here: ${url}`)
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-e2e'
  })
  if (noHarness) idleDrivers((await import('../src/main/server/drivers')).BUILT_IN_DRIVERS)
  const { startServer } = await import('../src/main/server/index')
  const server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, servers: { place: { by: 'unit', socket, dir: join(root, 'servers') }, carried: () => null } })
  if (!server.remote?.port) throw new Error('the listener the phone needs did not bind')
  // each seeded turn is a row of its own: nothing is to run
  server.registry.scheduler.schedule = () => {}
  const repo = join(root, 'store')
  mkdirSync(repo)
  const workspace = await server.registry.createWorkspace(repo, 'Store')
  const project = await server.registry.createProject(workspace.id, 'shop', 'local')
  const say = (id: string, text: string): void => {
    server.registry.append(id, { type: 'assistant-text', text, delta: false, msgId: `${id}-${Date.now()}`, blockIndex: 0 })
    server.registry.append(id, { type: 'turn-complete' })
  }
  const talk = async (id: string, title: string, asked: string, said: string): Promise<void> => {
    await server.registry.create({ id, provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', agentType: 'implementer', permission: 'edits', projectId: project.id, threadType: 'implementation', title })
    server.registry.append(id, { type: 'user-text', text: asked })
    say(id, said)
  }
  await talk('release', 'Put release 214 live', 'Put release 214 live on web-1 and see why it was slow.', 'I read the log on web-1 first, then I put the release live.')
  await talk('backup', 'Check the nightly backup', 'Did last night’s backup finish?', 'I look on db-1.')
  const pairing = server.remoteAuth.createPairing({ name: 'ios-servers', audience: 'client', caps: ['operate', 'approve'], createdBy: 'local', ttlMs: 2 * 60 * 60_000 })
  serve(async (m: Ask) => ('say' in m ? say(m.say.thread, m.say.text) : server.servers.agent(m.call.thread!, m.call.method as never, m.call.params as never)), () => server.close())
  process.send!({ ready: { environmentId: server.environmentId, pairingLink: `http://127.0.0.1:${server.remote.port}/pair#${pairing.code}` } })
}

/** A picture to look at: a plain slope of two colours. */
function png(side: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(side)
  head.writeUInt32BE(side, 4)
  head.set([8, 2], 8)
  const rows = Buffer.alloc(side * (side * 3 + 1))
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) rows.set([40 + (x * 120) / side, 90 + (y * 100) / side, 200], y * (side * 3 + 1) + 1 + x * 3)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** What stands on a server: a prompt that names it, a small app, and a log that grows. */
function furnish(name: string, at: TestSshd): () => void {
  appendFileSync(join(at.home, '.zshenv'), 'unset SSH_AUTH_SOCK\n')
  writeFileSync(join(at.home, '.zshrc'), `PROMPT='%F{green}deploy@${name}%f %F{blue}%~%f $ '\n`)
  writeFileSync(join(at.home, '.bash_profile'), `cd\nPS1='\\[\\e[32m\\]deploy@${name}\\[\\e[0m\\] \\[\\e[34m\\]\\w\\[\\e[0m\\] $ '\n`)
  const app = join(at.home, 'shop')
  for (const dir of ['releases/212', 'releases/213', 'releases/214', 'uploads']) mkdirSync(join(app, dir), { recursive: true })
  const put = (file: string, body: string | Buffer, mode = 0o644): void => {
    writeFileSync(join(app, file), body)
    chmodSync(join(app, file), mode)
  }
  put('deploy.sh', `#!/bin/bash\nfor step in "Fetching release 214" "Checking its hash" "Stopping workers" "Unpacking 1,204 files" "Installing packages" "Running 3 migrations" "Building assets" "Warming the cache" "Starting workers" "Health check: 200 OK"; do printf '\\033[32m✓\\033[0m %s\\n' "$step"; sleep 0.5; done\necho "Release 214 is live"\n`, 0o755)
  put('restart.sh', `#!/bin/bash\nread -r -p "3 people are checking out. Restart now? [y/N] " a\nif [ "$a" = y ]; then echo "Restarted"; else echo "Left running"; fi\n`, 0o755)
  put('shop.conf', 'listen 8080;\nproxy_pass http://127.0.0.1:3000;\nproxy_read_timeout 30s;\n\n# the workers behind it\nworkers 4;\n')
  put('config.yml', 'name: shop\nrelease: 214\ncache:\n  size: 512mb\n  warm: true\nmail:\n  from: orders@example.test\n')
  put('.env', 'MODE=production\n')
  put('logo.png', png(480))
  const line = (n: number): string => `10.0.0.${(n * 7) % 250} GET /${['cart', 'checkout', 'items/42', 'health'][n % 4]} 200 ${(n * 13) % 90} ms\n`
  put('access.log', Array.from({ length: 400 }, (_, n) => line(n)).join(''))
  let n = 400
  const timer = setInterval(() => appendFileSync(join(app, 'access.log'), line(n++)), 1500)
  return () => clearInterval(timer)
}

async function launch(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'dkp-'))
  const repo = resolve(import.meta.dirname, '..')
  // the host's in the checkout, where it finds the packages it leaves out
  const files = { host: join(repo, 'out', `ios-servers-${process.pid}.mjs`), service: join(root, 'service.cjs') }
  mkdirSync(join(repo, 'out'), { recursive: true })
  const children: ChildProcess[] = []
  // a made-up home, named to the children in their environment: the real ~/.ssh is never read
  const home = madeHome()
  const servers: TestSshd[] = []
  const quiet: (() => void)[] = []
  let over = false
  const stop = async (): Promise<void> => {
    if (over) return
    over = true
    quiet.forEach((q) => q())
    await Promise.all(children.map((c) => new Promise<void>((done) => (c.exitCode !== null ? done() : (c.once('exit', () => done()), c.connected && c.disconnect(), setTimeout(() => (c.kill('SIGKILL'), done()), 5_000))))))
    await Promise.all(servers.map((s) => s.stop()))
    await home.stop()
    for (const gone of [root, files.host]) rmSync(gone, { recursive: true, force: true })
    process.exit()
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop())
  try {
    const wrong = await bundleNodeScript(repo, 'scripts/ios-servers-host.ts', files.host, { server: true })
    if (wrong) throw new Error(wrong)
    await build({ absWorkingDir: repo, entryPoints: ['scripts/lib/iosServersService.ts'], outfile: files.service, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', alias: { '@shared': join(repo, 'src/shared') }, external: SERVICE_EXTERNAL })
    const [web, db, mail] = await Promise.all([startTestSshd(), startTestSshd(), startTestSshd()])
    servers.push(web, db, mail)
    db.allow(readFileSync(`${home.key('id_ed25519', { passphrase: 'open sesame' })}.pub`, 'utf8'))
    quiet.push(furnish('web-1', web), furnish('db-1', db), furnish('mail', mail))
    const at = (name: string, s: TestSshd, more: Partial<Row> = {}): Row => ({ name, port: s.port, user: s.user, userKey: s.userKey, ...more })
    const rows = [
      at('web-1', web, { group: 'Production', access: 'free' }),
      at('web-2', web, { group: 'Production' }),
      at('db-1', db, { group: 'Production' }),
      at('staging', db, { group: 'Testing', access: 'free' }),
      { ...at('old-shop', web, { group: 'Testing' }), port: await freePort() },
      at('mail', mail),
      // through the system's own ssh, whose key has a passphrase: he is asked as he signs in
      at('vault', db, { openssh: true, access: 'free' })
    ]
    const socket = join(root, 's.sock')
    let n = 0
    const waiting = new Map<number, [(v: unknown) => void, (e: Error) => void]>()
    const start = <T>(what: keyof typeof files, ...args: string[]): Promise<{ child: ChildProcess; ready: T }> =>
      new Promise((done, fail) => {
        const child = fork(files[what], args, { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], execPath: process.env.TC_NODE ?? 'node', env: { ...process.env, SSH_AUTH_SOCK: '', TEMP_CODE_USER_DATA: root } })
        children.push(child)
        child.once('exit', (code) => (fail(new Error(`the ${what} ended (${code})`)), void stop()))
        child.on('message', (m: { ready?: T; n?: number; result?: unknown; error?: string }) => {
          if (m.ready) return done({ child, ready: m.ready })
          const [ok, bad] = waiting.get(m.n!) ?? []
          waiting.delete(m.n!)
          if (m.error !== undefined) bad?.(new Error(m.error))
          else ok?.(m.result)
        })
      })
    const engine = await start<{ ids: Record<string, string> }>('service', socket, JSON.stringify(rows))
    const docket = await start<{ pairingLink: string; environmentId: string }>('host', 'host', root, socket)
    const ask = (child: ChildProcess, m: object): Promise<unknown> => new Promise((ok, bad) => (waiting.set(++n, [ok, bad]), child.send({ n, ...m })))
    const call = (method: string, params: object, thread?: string): Promise<unknown> => ask(thread ? docket.child : engine.child, { call: { method, params, thread } })
    const notice = (n: { device: string; thread: string; wait: string; body: string }): void => {
      const { environmentId } = docket.ready
      const file = join(root, 'notice.json')
      writeFileSync(file, JSON.stringify(notificationPayload({ event: 'needs_you', kind: 'waiting', title: 'Check the nightly backup', body: n.body, hostId: environmentId, environmentId, threadId: n.thread, serverAsk: n.wait, ts: Date.now() })))
      execFileSync('xcrun', ['simctl', 'push', n.device, 'dev.landon.tempcode.ios', file])
    }
    // one that is off, and one that came back as another machine
    const { ids } = engine.ready
    await call('servers.test', { id: ids['old-shop'] }).catch(() => {})
    await call('servers.test', { id: ids.mail })
    await call('servers.disconnect', { id: ids.mail })
    await mail.newHostKey()
    await call('servers.test', { id: ids.mail }).catch(() => {})
    const panel = createServer((req, res) => {
      let body = ''
      req.on('data', (d) => (body += d))
      req.on('end', () => {
        const m = JSON.parse(body || '{}') as { thread?: string; text?: string; server?: string; method: string; params: object }
        if (req.url === '/quit') return void (res.end('{}'), void stop())
        const did = async (): Promise<unknown> => {
          if (req.url === '/say') return ask(docket.child, { say: { thread: m.thread, text: m.text } })
          if (req.url === '/touch') return ask(engine.child, { touch: { serverId: m.server } })
          if (req.url === '/notice') return notice(m as never)
          return call(m.method, m.params ?? {}, m.thread)
        }
        void did().then(
          (result) => res.end(JSON.stringify(result ?? null)),
          (err: Error) => res.writeHead(400).end(JSON.stringify({ error: err.message }))
        )
      })
    })
    await new Promise<void>((done) => panel.listen(0, '127.0.0.1', done))
    console.log(JSON.stringify({ ...docket.ready, control: `http://127.0.0.1:${(panel.address() as { port: number }).port}`, ids, homes: { 'web-1': web.home, 'db-1': db.home } }))
  } catch (err) {
    console.error(err)
    process.exitCode = 1
    await stop()
  }
}

void (role === 'host' ? host(rest[0], rest[1]) : launch())
