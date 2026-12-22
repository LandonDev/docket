import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import { HARNESS_CHUNK_BYTES } from '@shared/contract-harness'
import { requiredCapability } from '@shared/capabilities'
import { HarnessSync, handleHarness, harnessSyncDefault, judge, PATH_MAP_KEY, stripHostBoundEnv } from './harnessSync'
import { setLagForTests } from '../stalls'
import { MANAGED_SYNC_REFUSAL } from '../devices/managedFence'
import { PeerHomes } from './peerHomes'
import { HARNESS_SET_LABELS } from '@shared/harnessSets'
import { HARNESS_SET, RETIRED_ROOTS, SKILL_BINARY_CACHE, buildManifest, commandExecutable, hookPaths, inSet, isMachO, isRetired, isSecretPath, markUnrunnableHooks, missingHookExecutables, skippedHook, ruleFor, ruleRoot, setCounts, validRelPath, type SetRule } from './harnessSet'

/** A Mach-O header: the 64-bit little-endian magic the Mac's arm64 binaries carry, then anything. */
const machO = (body = 'engine'): Buffer => Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0, 0, 1]), Buffer.from(body)])

let root: string
let mac: string
let box: string
let work: string
const put = (home: string, rel: string, body: string | Buffer, mode?: number): void => {
  mkdirSync(dirname(join(home, rel)), { recursive: true })
  writeFileSync(join(home, rel), body)
  if (mode !== undefined) chmodSync(join(home, rel), mode)
}
const read = (home: string, rel: string): string => readFileSync(join(home, rel), 'utf8')
const has = (home: string, rel: string): boolean => existsSync(join(home, rel))

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-harness-')))
  mac = join(root, 'mac-home')
  box = join(root, 'box-home')
  work = join(root, 'work')
  for (const d of [mac, box, work]) mkdirSync(d, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const store = () => {
  const rows: Record<string, string> = {}
  return {
    rows,
    getSetting: (key: string) => rows[key] ?? null,
    setSetting: (key: string, value: string | null) => {
      if (value === null) delete rows[key]
      else rows[key] = value
    }
  }
}

/**
 * The Mac's HarnessSync and the box's, joined by a link that round-trips
 * every request through JSON and the contract's schema (what the socket
 * does) before the box's dispatch answers it.
 */
function pair(opts: { rules?: readonly SetRule[]; macEnabled?: boolean; policy?: () => 'off' | 'follow' | 'edit' } = {}) {
  const boxLog: string[] = []
  const macLog: string[] = []
  const sent: { method: string; params: unknown }[] = []
  const boxStore = store()
  const receiver = new HarnessSync({
    environmentId: 'env_box',
    store: boxStore,
    peers: { get: () => undefined, all: () => [] },
    dataDir: join(root, 'box-data'),
    defaultEnabled: false,
    home: () => box,
    workRoot: () => work,
    rules: opts.rules,
    log: (l) => boxLog.push(l),
    pathEnv: () => '/usr/bin:/bin'
  })
  let seq = 0
  const link = {
    id: 'env_box',
    env: { name: 'box' },
    connected: true,
    request: async <T,>(method: string, params?: unknown): Promise<T> => {
      sent.push({ method, params })
      const req = ClientRequestSchema.parse(JSON.parse(JSON.stringify({ id: `r${++seq}`, method, params })))
      expect(requiredCapability(req)).toBe('admin')
      const out = await handleHarness(req, receiver)
      if (!out.handled) throw new Error(`unhandled ${method}`)
      return JSON.parse(JSON.stringify(out.result ?? null)) as T
    }
  }
  const macStore = store()
  const sender = new HarnessSync({
    environmentId: 'env_mac',
    store: macStore,
    peers: { get: (id: string) => (id === 'env_box' ? (link as never) : undefined), all: () => [link as never] },
    dataDir: join(root, 'mac-data'),
    defaultEnabled: opts.macEnabled ?? true,
    home: () => mac,
    rules: opts.rules,
    policy: opts.policy,
    log: (l) => macLog.push(l)
  })
  return { sender, receiver, link, sent, boxLog, macLog, boxStore, macStore, methods: () => sent.map((s) => s.method) }
}

describe('a managed computer (devices/managedFence.ts)', () => {
  it('sends nothing whatever its setting says, and refuses a switch that would turn it on', () => {
    const settings = new Map<string, string>()
    let fenced = true
    const sync = new HarnessSync({
      environmentId: 'env_pc',
      store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
      peers: { get: () => undefined, all: () => [] },
      dataDir: join(tmpdir(), 'tc-harness-managed'),
      defaultEnabled: true,
      fenced: () => fenced,
      log: () => undefined
    })
    expect(sync.enabled()).toBe(false)
    expect(() => sync.setSettings({ enabled: true })).toThrow(MANAGED_SYNC_REFUSAL)
    fenced = false
    expect(sync.enabled()).toBe(true)
  })
})

describe('the sync set', () => {
  it('covers commands, agents, hooks, settings, plugins, codex prompts/config/hooks and Muse settings/hooks; no skill folder and nothing else', () => {
    for (const rel of [
      '.claude/commands/x.md',
      '.claude/agents/y.md',
      '.claude/hooks/lint.sh',
      '.claude/settings.json',
      '.claude/plugins/installed_plugins.json',
      '.claude/plugins/cache/mkt/p/1.0/plugin.json',
      '.codex/prompts/p.md',
      '.codex/config.toml',
      '.codex/hooks.json',
      '.config/muse/settings.json',
      '.config/muse/hooks/pre.sh'
    ])
      expect(inSet(rel), rel).toBe(true)
    for (const rel of [
      // Skills are the store's now: every skill root is retired.
      '.claude/skills/a/SKILL.md',
      '.codex/skills/s/SKILL.md',
      '.agents/skills/z/SKILL.md',
      '.agents/skills/impeccable/scripts/impeccable',
      '.config/muse/skills/review/SKILL.md',
      '.claude/skills/synced/b/SKILL.md',
      '.agents/skills/impeccable/scripts/bin/darwin-arm64/impeccable',
      '.claude/skills/impeccable/scripts/bin/darwin-arm64/impeccable',
      '.codex/skills/impeccable/scripts/bin/linux-x64/impeccable',
      '.codex/hooks.json.bak',
      '.codex/memories_1.sqlite',
      '.claude/plugins/synced/x.json',
      '.claude/plugins/plugin-directory-cache-v2.json',
      '.codex/skills/.system/s/SKILL.md',
      '.claude/settings.local.json',
      '.claude/.credentials.json',
      '.codex/auth.json',
      '.claude.json',
      '.claude/projects/p/x.jsonl',
      '.codex/sessions/a.jsonl',
      '.codex/state_5.sqlite',
      '.claude/plugins/marketplaces/m/.git/HEAD',
      '.claude/commands/a/.DS_Store',
      '.claude/commands/a/server.pem',
      '.claude/commands/a/id.key'
    ])
      expect(inSet(rel), rel).toBe(false)
    for (const root of RETIRED_ROOTS) {
      expect(HARNESS_SET.some((r) => ruleRoot(r) === root || ruleRoot(r).startsWith(root + '/')), root).toBe(false)
      expect(isRetired(`${root}/x/SKILL.md`)).toBe(true)
    }
    expect(isRetired('.claude/commands/x.md')).toBe(false)
    // The renderer's list of labels is the set's, in its order.
    expect(HARNESS_SET.map((r) => r.label)).toEqual([...HARNESS_SET_LABELS])
  })

  it('refuses a path that is not a clean relative posix path', () => {
    for (const rel of ['../x', '.claude/../.ssh/id', '/etc/passwd', './.claude/settings.json', '.claude//x', '.claude\\x', 'a/./b', '']) expect(validRelPath(rel), rel).toBe(false)
    expect(ruleFor('.claude/commands/../../.ssh/id')).toBeNull()
  })

  it('every rule has a label, and setCounts files each manifest entry under its label', () => {
    for (const rule of HARNESS_SET) expect(rule.label.length, JSON.stringify(rule)).toBeGreaterThan(0)
    expect(new Set(HARNESS_SET.map((r) => r.label)).size).toBe(HARNESS_SET.length)
    const counts = setCounts([{ relPath: '.claude/commands/a.md' }, { relPath: '.claude/commands/b.md' }, { relPath: '.codex/hooks.json' }, { relPath: '.agents/skills/z/SKILL.md' }, { relPath: 'not/in/set' }])
    expect(counts).toMatchObject({ 'Claude commands': 2, 'Codex hooks': 1, 'Claude agents': 0 })
    expect(Object.keys(counts)).toEqual(HARNESS_SET.map((r) => r.label))
  })

  it('tells a Mach-O header from everything else, a universal binary from a Java class file', async () => {
    expect(isMachO(machO())).toBe(true)
    expect(isMachO(Buffer.from([0xfe, 0xed, 0xfa, 0xce, 0, 0, 0, 12]))).toBe(true)
    expect(isMachO(Buffer.from([0xfe, 0xed, 0xfa, 0xcf, 0, 0, 0, 12]))).toBe(true)
    expect(isMachO(Buffer.from([0xce, 0xfa, 0xed, 0xfe, 12, 0, 0, 0]))).toBe(true)
    expect(isMachO(Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2, 1, 2, 3, 4]))).toBe(true)
    expect(isMachO(Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65, 1, 2, 3, 4])), 'a Java class file, major version 65').toBe(false)
    expect(isMachO(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0])), 'ELF').toBe(false)
    expect(isMachO(Buffer.from('#!/bin/sh\nexec engine'))).toBe(false)
    expect(isMachO(Buffer.from([0xcf, 0xfa]))).toBe(false)
    expect(SKILL_BINARY_CACHE.test('impeccable/scripts/bin/darwin-arm64/impeccable')).toBe(true)
    expect(SKILL_BINARY_CACHE.test('impeccable/scripts/impeccable')).toBe(false)
  })

  it('never lets a secret in, even when the globs are widened to whole dirs', async () => {
    const wide: SetRule[] = [{ kind: 'tree', root: '.claude', label: 'c' }, { kind: 'tree', root: '.codex', label: 'x' }, { kind: 'tree', root: '.ssh', label: 's' }]
    for (const rel of ['.claude/.credentials.json', '.claude/settings.local.json', '.codex/auth.json', '.ssh/id.key', '.ssh/server.pem', '.claude/x/apns.p8']) {
      expect(isSecretPath(rel), rel).toBe(true)
      expect(inSet(rel, wide), rel).toBe(false)
    }
    put(mac, '.claude/.credentials.json', '{"claudeAiOauth":{}}')
    put(mac, '.claude/settings.local.json', '{}')
    put(mac, '.claude/settings.json', '{}')
    put(mac, '.codex/auth.json', '{}')
    put(mac, '.ssh/deploy.key', 'k')
    put(mac, '.ssh/cert.pem', 'p')
    put(mac, '.ssh/known_hosts', 'h')
    const rels = (await buildManifest(mac, { rules: wide })).entries.map((e) => e.relPath)
    expect(rels).toContain('.claude/settings.json')
    expect(rels).toContain('.ssh/known_hosts')
    for (const secret of ['.claude/.credentials.json', '.claude/settings.local.json', '.codex/auth.json', '.ssh/deploy.key', '.ssh/cert.pem']) expect(rels).not.toContain(secret)
  })
})

describe('the manifest', () => {
  it('lists the set with size, hash, mode and mtime; follows a symlink inside HOME, skips one out of reach, a .git dir and an oversize file', async () => {
    put(mac, '.claude/commands/a/x.md', '# a')
    put(mac, '.claude/commands/a/run.sh', '#!/bin/sh\n', 0o755)
    put(mac, 'IdeaProjects/repo/commands/linked/y.md', '# linked')
    symlinkSync(join(mac, 'IdeaProjects/repo/commands/linked'), join(mac, '.claude/commands/linked'))
    put(mac, '.ssh/id_ed25519', 'private')
    symlinkSync(join(mac, '.ssh'), join(mac, '.claude/commands/ssh'))
    put(root, 'outside/z.md', 'outside')
    symlinkSync(join(root, 'outside'), join(mac, '.claude/commands/outside'))
    put(mac, '.claude/plugins/marketplaces/m/.git/objects/pack/p.pack', 'x')
    put(mac, '.claude/plugins/marketplaces/m/README.md', 'r')
    put(mac, '.claude/plugins/plugin-directory-cache-v2.json', '{}')
    put(mac, '.claude/plugins/cache/m/p/1.0/big.bin', randomBytes(2048))
    put(mac, '.claude/commands/a/engine', machO(), 0o755)
    // A skill folder is walked no more: the store carries skills.
    put(mac, '.claude/skills/s/SKILL.md', '# s')
    put(mac, '.agents/skills/t/SKILL.md', '# t')
    const cache = new Map()
    const m = await buildManifest(mac, { maxBytes: 1024, cache })
    const rels = m.entries.map((e) => e.relPath)
    expect(rels).toEqual(['.claude/commands/a/run.sh', '.claude/commands/a/x.md', '.claude/commands/linked/y.md', '.claude/plugins/marketplaces/m/README.md'])
    expect(m.entries.find((e) => e.relPath.endsWith('run.sh'))?.mode).toBe(0o755)
    expect(m.skipped.map((s) => `${s.relPath}:${s.reason}`).sort()).toEqual([
      '.claude/commands/a/engine:native-binary',
      '.claude/commands/outside:symlink-out-of-reach',
      '.claude/commands/ssh:symlink-out-of-reach',
      '.claude/plugins/cache/m/p/1.0/big.bin:too-large'
    ])
    // the Mach-O verdict is cached with the hash: the next manifest does not read it again, and still leaves it out
    expect(cache.get(realpathSync(join(mac, '.claude/commands/a/engine')))?.native).toBe(true)
    unlinkSync(join(mac, '.claude/commands/a/engine'))
    put(mac, '.claude/commands/a/engine', 'now a script')
    const again = await buildManifest(mac, { maxBytes: 1024, cache })
    expect(again.entries.map((e) => e.relPath)).toContain('.claude/commands/a/engine')
  })

  it('walks a dir that is a symlink as a dir: into another rule root, or a package cache under HOME', async () => {
    put(mac, '.claude/commands/team/review.md', '# review')
    put(mac, '.claude/commands/team/run.sh', '#!/bin/sh\nexec review "$@"\n', 0o755)
    mkdirSync(join(mac, '.claude/agents'), { recursive: true })
    symlinkSync(join('..', 'commands', 'team'), join(mac, '.claude/agents/team'))
    put(mac, 'Library/Caches/pkg/prompts/cached/p.md', '# cached')
    mkdirSync(join(mac, '.codex/prompts'), { recursive: true })
    symlinkSync(join(mac, 'Library/Caches/pkg/prompts/cached'), join(mac, '.codex/prompts/cached'))
    const m = await buildManifest(mac)
    expect(m.entries.map((e) => e.relPath)).toEqual([
      '.claude/agents/team/review.md',
      '.claude/agents/team/run.sh',
      '.claude/commands/team/review.md',
      '.claude/commands/team/run.sh',
      '.codex/prompts/cached/p.md'
    ])
    expect(m.skipped).toEqual([])
    // the script is listed executable, under both roots, with the same hash
    const scripts = m.entries.filter((e) => e.relPath.endsWith('team/run.sh'))
    expect(scripts.map((e) => e.mode)).toEqual([0o755, 0o755])
    expect(scripts[0].sha256).toBe(scripts[1].sha256)
  })

  it('waits for a quiet loop before each directory it walks, and a busy loop only delays it', async () => {
    put(mac, '.claude/commands/a/x.md', 'a')
    put(mac, '.claude/commands/a/scripts/run.sh', 'r')
    put(mac, '.claude/commands/b/y.md', 'b')
    put(mac, '.claude/agents/c.md', 'c')
    const dirs: number[] = []
    const between = async (): Promise<void> => void dirs.push(dirs.length)
    const m = await buildManifest(mac, { between })
    expect(m.entries.map((e) => e.relPath)).toEqual(['.claude/agents/c.md', '.claude/commands/a/scripts/run.sh', '.claude/commands/a/x.md', '.claude/commands/b/y.md'])
    // commands, a, a/scripts, b, agents
    expect(dirs).toHaveLength(5)
    // The default wait is the loop's own: a busy loop holds the walk until it is quiet or the bound passes.
    setLagForTests({ meanMs: 120, maxMs: 300, ewmaMs: 120 })
    let done = false
    const walk = buildManifest(mac).then((r) => ((done = true), r))
    await new Promise((r) => setTimeout(r, 150))
    expect(done).toBe(false)
    setLagForTests(null)
    expect((await walk).entries).toHaveLength(4)
  })

  it('carries only enabledPlugins and mcpServers of ~/.claude.json', async () => {
    put(mac, '.claude.json', JSON.stringify({ oauthAccount: { email: 'x' }, projects: {}, enabledPlugins: { 'a@m': true }, mcpServers: { s: { command: 'x' } } }))
    expect((await buildManifest(mac)).claudeJson).toEqual({ enabledPlugins: { 'a@m': true }, mcpServers: { s: { command: 'x' } } })
    put(mac, '.claude.json', '{"half')
    expect((await buildManifest(mac)).claudeJson).toBeUndefined()
  })
})

describe('mac → box', () => {
  const seed = (): void => {
    put(mac, '.claude/settings.json', JSON.stringify({ statusLine: { command: `${mac}/.claude/statusline.sh` }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'tc-no-such-tool -e beep' }, { type: 'command', command: '/bin/sh -c true' }] }] } }))
    put(mac, '.claude/commands/deploy/run.md', `Run ${mac}/IdeaProjects/shop/bin/deploy and ${mac}/Desktop/Websites/site/x, see /Users/landon/IdeaProjects/temp-code/CLAUDE.md`)
    put(mac, '.claude/commands/deploy/go.sh', `#!/bin/sh\ncd ${mac}/IdeaProjects/shop\n`, 0o755)
    put(mac, '.claude/commands/deploy/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0x2f, 0x55]))
    // Skill folders stay where they are: the store carries skills now.
    put(mac, '.claude/skills/tidy/SKILL.md', 'tidy')
    put(mac, '.claude/commands/ship.md', 'ship it')
    put(mac, '.claude/agents/rev.md', 'review')
    put(mac, '.claude/plugins/installed_plugins.json', JSON.stringify({ plugins: { 'p@m': [{ installPath: `${mac}/.claude/plugins/cache/m/p/1.0` }] } }))
    put(mac, '.claude/plugins/cache/m/p/1.0/plugin.json', '{}')
    put(mac, '.codex/config.toml', `model = "gpt"\n[projects."${mac}/IdeaProjects/shop"]\ntrust_level = "trusted"\n\n[hooks.state]\n\n[hooks.state."${mac}/.codex/hooks.json:post_tool_use:0:0"]\ntrusted_hash = "sha256:84ec1c77"\n`)
    put(mac, '.codex/prompts/p.md', 'prompt')
    put(mac, '.agents/skills/z/SKILL.md', 'z')
    put(mac, '.codex/hooks.json', JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: '"$HOME/.agents/skills/z/scripts/z" hook', timeout: 5 }] }] } }))
    put(mac, '.claude/hooks/lint.sh', `#!/bin/sh\n${mac}/IdeaProjects/shop/bin/lint\n`, 0o755)
    put(mac, '.claude/.credentials.json', '{"secret":1}')
    put(mac, '.codex/auth.json', '{"secret":1}')
    put(mac, '.claude/settings.local.json', '{"local":1}')
    put(mac, '.claude.json', JSON.stringify({ oauthAccount: { emailAddress: 'mac@x' }, projects: { a: 1 }, enabledPlugins: { 'p@m': true }, mcpServers: { fs: { command: `${mac}/bin/mcp-fs` } } }))
    // the box's own: its account bucket, its local settings, its sign-in
    put(box, '.claude/skills/synced/b/SKILL.md', 'box bucket')
    put(box, '.claude/settings.local.json', '{"boxLocal":1}')
    put(box, '.claude/.credentials.json', '{"box":1}')
    put(box, '.claude.json', JSON.stringify({ oauthAccount: { emailAddress: 'box@x' }, machineID: 'box' }))
  }

  it('a round that changed nothing writes neither the ledger nor the link, and reads the path map once a request', async () => {
    for (let i = 0; i < 20; i++) put(mac, `.claude/commands/c${i}.md`, `Run ${mac}/IdeaProjects/shop/bin/c${i}`)
    const { sender, receiver, boxStore, methods } = pair()
    await sender.syncWith('env_box')
    const ledgerPath = join(root, 'box-data/harness-sync/ledger.json')
    const linkDir = join(root, 'mac-data/harness-sync/links')
    const files = () => [statSync(ledgerPath), ...readdirSync(linkDir).map((n) => statSync(join(linkDir, n)))].map((st) => `${st.ino}:${st.mtimeMs}`)
    const before = files()
    const reads: string[] = []
    const getSetting = boxStore.getSetting
    boxStore.getSetting = (key: string) => (reads.push(key), getSetting(key))
    const mark = methods().length
    await sender.syncWith('env_box')
    expect(methods().slice(mark)).toEqual(['harness.manifest', 'harness.commit', 'harness.pull'])
    // Twenty landed text files, each judged against its writer's map: the map is read once by the manifest, once by the commit.
    expect(reads.filter((k) => k === PATH_MAP_KEY)).toHaveLength(2)
    expect(files()).toEqual(before)
    expect(receiver.translationFor(mac).prefixes[mac]).toBe(box)
  })

  it('drops env entries that point at the sender\'s loopback from settings.json and says so', async () => {
    seed()
    put(mac, '.claude/settings.json', JSON.stringify({ model: 'opus', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787/claude', HTTPS_PROXY: 'http://localhost:3128', KEEP_ME: 'https://example.com' } }))
    const { sender, boxLog } = pair()
    await sender.syncWith('env_box')
    expect(JSON.parse(read(box, '.claude/settings.json'))).toEqual({ model: 'opus', env: { KEEP_ME: 'https://example.com' } })
    expect(boxLog).toContain('settings.json: dropped env ANTHROPIC_BASE_URL, HTTPS_PROXY (a loopback address on the sender means nothing here)')
    expect(stripHostBoundEnv('{"env":{"ANTHROPIC_BASE_URL":"http://[::1]:1/x"}}')).toEqual({ text: '{}\n', dropped: ['ANTHROPIC_BASE_URL'] })
    expect(stripHostBoundEnv('not json')).toEqual({ text: 'not json', dropped: [] })
  })

  it('lands the set translated, binaries byte for byte, modes kept; secrets and the box\'s own files untouched', async () => {
    seed()
    const { sender, macStore, boxLog, methods } = pair()
    await sender.syncWith('env_box')
    // The first round takes what the box holds, then sends, then reads what another computer changed.
    expect(methods()[0]).toBe('harness.pull')
    expect(methods().slice(1, 2)).toEqual(['harness.manifest'])
    expect(methods().slice(-2)).toEqual(['harness.commit', 'harness.pull'])
    expect(read(box, '.claude/commands/deploy/run.md')).toBe(`Run ${work}/shop/bin/deploy and ${work}/site/x, see /srv/agents/work/temp-code/CLAUDE.md`)
    expect(read(box, '.claude/commands/deploy/go.sh')).toBe(`#!/bin/sh\ncd ${work}/shop\n`)
    expect(statSync(join(box, '.claude/commands/deploy/go.sh')).mode & 0o777).toBe(0o755)
    expect(readFileSync(join(box, '.claude/commands/deploy/logo.png')).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0x2f, 0x55]))).toBe(true)
    // No skill folder crosses.
    expect(has(box, '.claude/skills/tidy')).toBe(false)
    expect(has(box, '.agents/skills/z')).toBe(false)
    expect(JSON.parse(read(box, '.claude/settings.json')).statusLine.command).toBe(`${box}/.claude/statusline.sh`)
    expect(JSON.parse(read(box, '.claude/plugins/installed_plugins.json')).plugins['p@m'][0].installPath).toBe(`${box}/.claude/plugins/cache/m/p/1.0`)
    expect(read(box, '.codex/config.toml')).toContain(`[projects."${work}/shop"]`)
    for (const rel of ['.claude/commands/ship.md', '.claude/agents/rev.md', '.codex/prompts/p.md', '.claude/plugins/cache/m/p/1.0/plugin.json']) expect(has(box, rel), rel).toBe(true)
    // Codex's hooks: hooks.json lands byte for byte (it names $HOME), and its trust row in config.toml names the box's copy
    expect(read(box, '.codex/hooks.json')).toBe(read(mac, '.codex/hooks.json'))
    expect(read(box, '.codex/config.toml')).toContain(`[hooks.state."${box}/.codex/hooks.json:post_tool_use:0:0"]\ntrusted_hash = "sha256:84ec1c77"`)
    expect(read(box, '.claude/hooks/lint.sh')).toBe(`#!/bin/sh\n${work}/shop/bin/lint\n`)
    expect(statSync(join(box, '.claude/hooks/lint.sh')).mode & 0o777).toBe(0o755)
    // secrets never crossed; the box's own are as they were
    expect(read(box, '.claude/.credentials.json')).toBe('{"box":1}')
    expect(read(box, '.claude/settings.local.json')).toBe('{"boxLocal":1}')
    expect(has(box, '.codex/auth.json')).toBe(false)
    expect(read(box, '.claude/skills/synced/b/SKILL.md')).toBe('box bucket')
    // ~/.claude.json: the two keys merged, translated; the box's identity kept; no other Mac key
    const cj = JSON.parse(read(box, '.claude.json'))
    expect(cj).toEqual({ oauthAccount: { emailAddress: 'box@x' }, machineID: 'box', enabledPlugins: { 'p@m': true }, mcpServers: { fs: { command: `${box}/bin/mcp-fs` } } })
    // the hook line names what cannot run here
    expect(boxLog).toContain('settings.json landed; hook commands not on this host\'s PATH: tc-no-such-tool')
    const status = sender.status()
    expect(status.environments[0]).toMatchObject({ id: 'env_box', connected: true, files: 12, error: null })
    expect(status.environments[0].sets).toEqual({
      'Claude commands': 4,
      'Claude agents': 1,
      'Claude hooks': 1,
      'Claude settings': 1,
      'Claude plugins': 2,
      'Codex prompts': 1,
      'Codex config': 1,
      'Codex hooks': 1,
      'Muse settings': 0,
      'Muse hooks': 0
    })
    expect(status.environments[0].syncedAt).toBeGreaterThan(0)
    expect(JSON.parse(macStore.rows['harness.sync.status']).env_box.files).toBe(12)
  })

  it('a dir that is a symlink lands as a real dir with the target\'s files', async () => {
    put(mac, '.claude/commands/team/review.md', '# review')
    put(mac, '.claude/commands/team/run.sh', '#!/bin/sh\nexec review "$@"\n', 0o755)
    mkdirSync(join(mac, '.claude/agents'), { recursive: true })
    symlinkSync(join('..', 'commands', 'team'), join(mac, '.claude/agents/team'))
    const { sender, boxLog } = pair()
    await sender.syncWith('env_box')
    for (const root of ['.claude/commands', '.claude/agents']) {
      expect(lstatSync(join(box, root, 'team')).isSymbolicLink(), root).toBe(false)
      expect(read(box, `${root}/team/review.md`)).toBe('# review')
      expect(statSync(join(box, root, 'team/run.sh')).mode & 0o777).toBe(0o755)
    }
    expect(boxLog.some((l) => l.includes('refused'))).toBe(false)
    expect(sender.status().environments[0].sets).toMatchObject({ 'Claude commands': 2, 'Claude agents': 2 })
  })

  it('a Mach-O file never crosses: left out of the manifest, and refused on landing when a manifest names one anyway', async () => {
    put(mac, '.claude/commands/tool/readme.md', '# tool')
    put(mac, '.claude/commands/tool/engine', machO(), 0o755)
    put(mac, '.claude/commands/tool/fat', Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2]), randomBytes(64)]), 0o755)
    put(mac, '.claude/commands/tool/Main.class', Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65]), randomBytes(64)]))
    const { sender, receiver, link, boxLog } = pair()
    await sender.syncWith('env_box')
    expect(has(box, '.claude/commands/tool/readme.md')).toBe(true)
    expect(has(box, '.claude/commands/tool/Main.class'), 'a class file is not a Mach-O').toBe(true)
    expect(has(box, '.claude/commands/tool/engine')).toBe(false)
    expect(has(box, '.claude/commands/tool/fat')).toBe(false)
    expect(sender.status().skipped).toBe(2)
    // a sender that lists one anyway: the receiver stages it and refuses it at commit, nothing lands
    const bytes = machO('smuggled')
    const entry = { relPath: '.claude/commands/tool/smuggled', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), mode: 0o755, mtime: Date.now() }
    const answer = await link.request<{ need: string[] }>('harness.manifest', { from: 'env_mac', home: mac, generation: 'g-macho', entries: [entry] })
    expect(answer.need).toContain(entry.relPath)
    await link.request('harness.file', { generation: 'g-macho', relPath: entry.relPath, chunkIndex: 0, chunks: 1, dataBase64: bytes.toString('base64') })
    const done = await link.request<{ written: number }>('harness.commit', { generation: 'g-macho' })
    expect(done.written).toBe(0)
    expect(has(box, '.claude/commands/tool/smuggled')).toBe(false)
    expect(boxLog).toContain('refused ".claude/commands/tool/smuggled" from env_mac: a macOS binary')
    expect(receiver.status().enabled).toBe(false)
  })

  it('sends only what changed, restores a file edited on the box, and mirrors a deletion without touching a file the box made itself', async () => {
    seed()
    const { sender, sent } = pair()
    await sender.syncWith('env_box')
    const files = (from: number) => sent.slice(from).filter((s) => s.method === 'harness.file').map((s) => (s.params as { relPath: string }).relPath)

    let mark = sent.length
    await sender.syncWith('env_box')
    expect(files(mark)).toEqual([])

    put(mac, '.claude/commands/ship.md', 'ship it now')
    put(box, '.claude/agents/rev.md', 'box edit')
    put(box, '.claude/commands/own.md', 'made on the box')
    mark = sent.length
    await sender.syncWith('env_box')
    // The box's edit is put back from the Mac's file as the box keeps it: nothing is sent again for it.
    expect(files(mark).sort()).toEqual(['.claude/commands/ship.md'])
    expect(read(box, '.claude/commands/ship.md')).toBe('ship it now')
    expect(read(box, '.claude/agents/rev.md')).toBe('review')

    rmSync(join(mac, '.claude/commands/deploy'), { recursive: true })
    unlinkSync(join(mac, '.codex/prompts/p.md'))
    mark = sent.length
    await sender.syncWith('env_box')
    const answer = sent[mark]
    expect(answer.method).toBe('harness.manifest')
    expect(has(box, '.claude/commands/deploy')).toBe(false)
    expect(has(box, '.codex/prompts/p.md')).toBe(false)
    expect(has(box, '.codex/prompts')).toBe(true) // the rule root itself stays
    expect(read(box, '.claude/commands/own.md')).toBe('made on the box')
    expect(read(box, '.claude/skills/synced/b/SKILL.md')).toBe('box bucket')
  })

  it('drops a ~/.claude.json key the Mac no longer has, and only one a sync wrote', async () => {
    seed()
    const { sender } = pair()
    await sender.syncWith('env_box')
    put(mac, '.claude.json', JSON.stringify({ enabledPlugins: { 'p@m': false } }))
    await sender.syncWith('env_box')
    expect(JSON.parse(read(box, '.claude.json'))).toEqual({ oauthAccount: { emailAddress: 'box@x' }, machineID: 'box', enabledPlugins: { 'p@m': false } })
  })

  it('streams a big file in chunks of at most HARNESS_CHUNK_BYTES and lands it whole', async () => {
    const big = randomBytes(HARNESS_CHUNK_BYTES * 2 + 123)
    put(mac, '.claude/plugins/cache/m/p/1.0/bin/tool', big, 0o755)
    const { sender, sent } = pair()
    await sender.syncWith('env_box')
    const chunks = sent.filter((s) => s.method === 'harness.file').map((s) => s.params as { chunkIndex: number; chunks: number; dataBase64: string })
    expect(chunks.map((c) => c.chunkIndex)).toEqual([0, 1, 2])
    expect(chunks.every((c) => c.chunks === 3 && Buffer.from(c.dataBase64, 'base64').length <= HARNESS_CHUNK_BYTES)).toBe(true)
    expect(readFileSync(join(box, '.claude/plugins/cache/m/p/1.0/bin/tool')).equals(big)).toBe(true)
  })

  it('re-lands translated files when the path map changes, and the pathMap setting maps a root', async () => {
    put(mac, '.claude/commands/a.md', `${mac}/Special/proj/run`)
    put(mac, '.claude/commands/b.bin', 'bytes')
    const { sender, receiver, sent } = pair()
    await sender.syncWith('env_box')
    expect(read(box, '.claude/commands/a.md')).toBe(`${box}/Special/proj/run`)
    receiver.setSettings({ pathMap: { roots: { [`${mac}/Special/proj`]: '/opt/proj' }, prefixes: {} } })
    const mark = sent.length
    await sender.syncWith('env_box')
    // Landed again from the Mac's bytes as the box keeps them, under the new map: nothing sent.
    expect(sent.slice(mark).filter((s) => s.method === 'harness.file')).toEqual([])
    expect(read(box, '.claude/commands/a.md')).toBe('/opt/proj/run')
    expect(() => receiver.setSettings({ pathMap: { roots: { relative: '/x' } } })).toThrow(/absolute/)
  })

  it('a file that cannot land holds nothing else back; the status names it and the next sync retries it', async () => {
    put(mac, '.claude/commands/a.md', 'a')
    put(mac, '.claude/commands/b.md', 'b')
    mkdirSync(join(box, '.claude/commands/b.md/inside'), { recursive: true })
    const { sender } = pair()
    await sender.syncWith('env_box')
    expect(read(box, '.claude/commands/a.md')).toBe('a')
    expect(sender.status().environments[0].error).toMatch(/1 file\(s\) did not land here, first \.claude\/commands\/b\.md/)
    rmSync(join(box, '.claude/commands/b.md'), { recursive: true })
    await sender.syncWith('env_box')
    expect(read(box, '.claude/commands/b.md')).toBe('b')
    expect(sender.status().environments[0].error).toBeNull()
  })

  it('a link that came back, or a nudge, with the set as the last round left it lists nothing again and only pulls', async () => {
    put(mac, '.claude/commands/a.md', 'a')
    const p = pair()
    // The first round of this run is whole, whatever started it.
    await p.sender.syncWith('env_box', 'link-up')
    expect(p.methods()).toContain('harness.manifest')
    expect(read(box, '.claude/commands/a.md')).toBe('a')
    const since = (n: number): string[] => p.methods().slice(n)
    let n = p.sent.length
    await p.sender.syncWith('env_box', 'link-up')
    await p.sender.syncWith('env_box', 'nudge')
    expect(since(n)).toEqual(['harness.pull', 'harness.pull'])
    expect(p.sender.status().environments[0].error).toBeNull()
    // A file changed here: the next link-up is whole again, and the box takes it.
    put(mac, '.claude/commands/a.md', 'a2')
    n = p.sent.length
    await p.sender.syncWith('env_box', 'link-up')
    expect(since(n)).toEqual(['harness.manifest', 'harness.file', 'harness.commit', 'harness.pull'])
    expect(read(box, '.claude/commands/a.md')).toBe('a2')
    // The 15 minutes and his press are always whole: they put back what changed on the box itself.
    put(box, '.claude/commands/a.md', 'edited on the box')
    n = p.sent.length
    await p.sender.syncWith('env_box', 'link-up')
    expect(since(n)).toEqual(['harness.pull'])
    await p.sender.syncWith('env_box', 'periodic')
    expect(read(box, '.claude/commands/a.md')).toBe('a2')
  })

  it('a round that failed, and a box whose ledger was made again, are not skipped', async () => {
    put(mac, '.claude/commands/a.md', 'a')
    const p = pair()
    await p.sender.syncWith('env_box', 'link-up')
    // The commit fails once: nothing says the box holds the set, so the next link-up lists it whole.
    put(mac, '.claude/commands/b.md', 'b')
    const request = p.link.request
    p.link.request = (async (method: string, params?: unknown) => {
      if (method === 'harness.commit') throw new Error('the socket closed')
      return request(method, params)
    }) as typeof request
    await p.sender.syncWith('env_box', 'link-up')
    expect(p.sender.status().environments[0].error).toMatch(/the socket closed/)
    p.link.request = request
    let n = p.sent.length
    await p.sender.syncWith('env_box', 'link-up')
    expect(p.methods().slice(n)).toContain('harness.manifest')
    expect(read(box, '.claude/commands/b.md')).toBe('b')
    // The box's ledger is gone and made again: the pull answers under another epoch and the whole set is listed.
    rmSync(join(root, 'box-data', 'harness-sync', 'ledger.json'))
    n = p.sent.length
    await p.sender.syncWith('env_box', 'link-up')
    expect(p.methods().slice(n)).toEqual(expect.arrayContaining(['harness.pull', 'harness.manifest', 'harness.commit']))
    expect(p.sender.status().environments[0].error).toBeNull()
  })

  it('a watch event with nothing new sends nothing; sending off sends nothing at all', async () => {
    put(mac, '.claude/commands/a.md', 'a')
    const p = pair()
    await p.sender.syncWith('env_box', 'watch')
    const n = p.sent.length
    await p.sender.syncWith('env_box', 'watch')
    expect(p.sent.length).toBe(n)
    await p.sender.syncWith('env_box', 'periodic')
    expect(p.sent.length).toBe(n + 3) // manifest, commit and pull, no files
    const off = pair({ macEnabled: false })
    await off.sender.syncWith('env_box')
    expect(off.sent).toEqual([])
  })

  it('off in its sync options sends nothing and says off, the switch on or not', async () => {
    put(mac, '.claude/commands/a.md', 'a')
    const off = pair({ policy: () => 'off' })
    await off.sender.syncWith('env_box')
    expect(off.sent).toEqual([])
    expect(off.sender.syncRecords()[0].state).toBe('off')
    expect(off.sender.enabled()).toBe(true)
  })
})

describe('its sync record (L1a)', () => {
  it('is behind before the first sync, in step after, failed when a file cannot land, and off when sending is off', async () => {
    put(mac, '.claude/commands/a.md', 'a')
    put(mac, '.claude/commands/b.md', 'b')
    const { sender } = pair()
    expect(sender.syncRecords()).toEqual([expect.objectContaining({ kind: 'harness', host: 'env_mac', state: 'behind', at: null })])
    await sender.syncWith('env_box')
    expect(sender.syncRecords()[0].state).toBe('in-step')
    mkdirSync(join(box, '.claude/commands/c.md/inside'), { recursive: true })
    put(mac, '.claude/commands/c.md', 'c')
    await sender.syncWith('env_box')
    expect(sender.syncRecords()[0]).toMatchObject({ state: 'failed', detail: expect.stringMatching(/did not land/) })
    rmSync(join(box, '.claude/commands/c.md'), { recursive: true })
    expect(pair({ macEnabled: false }).sender.syncRecords()[0].state).toBe('off')
  })
})

describe('the receiver', () => {
  const entry = (relPath: string, body: string) => ({ relPath, size: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex'), mode: 0o644, mtime: Date.now() })
  const b64 = (s: string): string => Buffer.from(s).toString('base64')

  it('refuses paths outside the set, secrets, traversal and a landing through a symlink that points out; none of it is written', async () => {
    const { receiver, boxLog } = pair()
    mkdirSync(join(root, 'outside'))
    mkdirSync(join(box, '.claude/commands'), { recursive: true })
    symlinkSync(join(root, 'outside'), join(box, '.claude/commands/evil'))
    const entries = [
      entry('../escape.md', 'x'),
      entry('.claude/.credentials.json', 'x'),
      entry('.codex/auth.json', 'x'),
      entry('.claude/settings.local.json', 'x'),
      entry('.ssh/authorized_keys', 'x'),
      entry('.claude/commands/evil/x.md', 'x'),
      entry('.claude/commands/ok.md', 'ok')
    ]
    const answer = await receiver.handleManifest({ from: 'env_mac', home: '/Users/landon', generation: 'g1', entries })
    expect(answer).toEqual({ need: ['.claude/commands/ok.md'], remove: [], refused: 6, behind: [] })
    expect(boxLog.filter((l) => l.startsWith('refused')).length).toBe(6)
    await expect(receiver.handleFile({ generation: 'g1', relPath: '.claude/.credentials.json', chunkIndex: 0, chunks: 1, dataBase64: b64('x') })).rejects.toThrow(/not a file this generation needs/)
    await receiver.handleFile({ generation: 'g1', relPath: '.claude/commands/ok.md', chunkIndex: 0, chunks: 1, dataBase64: b64('ok') })
    await receiver.handleCommit({ generation: 'g1' })
    expect(read(box, '.claude/commands/ok.md')).toBe('ok')
    expect(existsSync(join(root, 'outside/x.md'))).toBe(false)
    expect(has(box, '.claude/.credentials.json')).toBe(false)
  })

  it('discards a generation a newer manifest replaced, and refuses a commit whose bytes do not match the hash', async () => {
    const { receiver } = pair()
    const e = entry('.claude/commands/a.md', 'right')
    await receiver.handleManifest({ from: 'env_mac', home: '/Users/landon', generation: 'g1', entries: [e] })
    await receiver.handleFile({ generation: 'g1', relPath: e.relPath, chunkIndex: 0, chunks: 1, dataBase64: b64('right') })
    await receiver.handleManifest({ from: 'env_mac', home: '/Users/landon', generation: 'g2', entries: [e] })
    await expect(receiver.handleFile({ generation: 'g1', relPath: e.relPath, chunkIndex: 0, chunks: 1, dataBase64: b64('right') })).rejects.toThrow(/not the current generation/)
    await expect(receiver.handleCommit({ generation: 'g1' })).rejects.toThrow(/not the current generation/)
    await expect(receiver.handleCommit({ generation: 'g2' })).rejects.toThrow(/incomplete/)
    await receiver.handleManifest({ from: 'env_mac', home: '/Users/landon', generation: 'g3', entries: [e] })
    await receiver.handleFile({ generation: 'g3', relPath: e.relPath, chunkIndex: 0, chunks: 1, dataBase64: b64('wrong') })
    await expect(receiver.handleCommit({ generation: 'g3' })).rejects.toThrow(/does not match its hash/)
    expect(has(box, e.relPath)).toBe(false)
    expect(existsSync(join(root, 'box-data/harness-sync/staging'))).toBe(false)
  })

  it('a landed file touched but unchanged is not needed, and the ledger takes its new time', async () => {
    const { receiver } = pair()
    const e = entry('.claude/commands/a.md', 'same')
    await receiver.handleManifest({ from: 'env_mac', home: '/Users/landon', generation: 'g1', entries: [e] })
    await receiver.handleFile({ generation: 'g1', relPath: e.relPath, chunkIndex: 0, chunks: 1, dataBase64: b64('same') })
    await receiver.handleCommit({ generation: 'g1' })
    const later = new Date(Date.now() + 120_000)
    utimesSync(join(box, e.relPath), later, later)
    expect((await receiver.handleManifest({ from: 'env_mac', home: '/Users/landon', generation: 'g2', entries: [e] })).need).toEqual([])
    const ledger = JSON.parse(readFileSync(join(root, 'box-data/harness-sync/ledger.json'), 'utf8'))
    expect(Math.floor(ledger.files[e.relPath].mtimeMs)).toBe(Math.floor(statSync(join(box, e.relPath)).mtimeMs))
  })

  it('an older sender\'s skill files are neither needed nor refused, said in one line per manifest', async () => {
    const { receiver, boxLog } = pair()
    const entries = [entry('.claude/skills/a/SKILL.md', 'a'), entry('.agents/skills/b/SKILL.md', 'b'), entry('.config/muse/skills/c/SKILL.md', 'c'), entry('.claude/commands/ok.md', 'ok')]
    const answer = await receiver.handleManifest({ from: 'env_mac', home: '/Users/landon', generation: 'g1', entries })
    expect(answer).toEqual({ need: ['.claude/commands/ok.md'], remove: [], refused: 0, behind: [] })
    expect(boxLog.filter((l) => l.includes('retired skill roots ignored'))).toEqual(['3 files under retired skill roots ignored (skills come from the store)'])
    expect(boxLog.some((l) => l.startsWith('refused'))).toBe(false)
  })

  it('forgets the skill files an earlier build landed, at start and at a manifest, and leaves them on disk', async () => {
    const { receiver, boxLog } = pair()
    // What an earlier build's sync landed and recorded.
    put(box, '.claude/skills/old/SKILL.md', 'landed by an old sync')
    put(box, '.agents/skills/shared/SKILL.md', 'landed too')
    put(box, '.claude/commands/kept.md', 'kept')
    const land = (relPath: string, body: string) => ({ src: createHash('sha256').update(body).digest('hex'), landed: createHash('sha256').update(body).digest('hex'), size: body.length, mtimeMs: statSync(join(box, relPath)).mtimeMs, mode: 0o644, tx: '' })
    mkdirSync(join(root, 'box-data/harness-sync'), { recursive: true })
    const ledgerPath = join(root, 'box-data/harness-sync/ledger.json')
    writeFileSync(
      ledgerPath,
      JSON.stringify({
        version: 1,
        from: 'env_mac',
        claudeKeys: [],
        files: { '.claude/skills/old/SKILL.md': land('.claude/skills/old/SKILL.md', 'landed by an old sync'), '.agents/skills/shared/SKILL.md': land('.agents/skills/shared/SKILL.md', 'landed too'), '.claude/commands/kept.md': land('.claude/commands/kept.md', 'kept') }
      })
    )
    receiver.start()
    for (let i = 0; i < 100 && !boxLog.some((l) => l.startsWith('forgot')); i++) await new Promise((r) => setTimeout(r, 5))
    expect(Object.keys(JSON.parse(readFileSync(ledgerPath, 'utf8')).files)).toEqual(['.claude/commands/kept.md'])
    expect(boxLog).toContain('forgot 2 landed files under the retired skill roots; they stay on disk (skills come from the store)')
    // A new manifest lists no skill: nothing is removed under the retired roots, the files stay.
    const answer = await receiver.handleManifest({ from: 'env_mac', home: '/Users/landon', generation: 'g1', entries: [entry('.claude/commands/kept.md', 'kept')] })
    expect(answer.remove).toEqual([])
    expect(read(box, '.claude/skills/old/SKILL.md')).toBe('landed by an old sync')
    expect(read(box, '.agents/skills/shared/SKILL.md')).toBe('landed too')
    // A ledger an old build writes again (between restarts) is cleaned at the next manifest too.
    const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'))
    ledger.files['.claude/skills/old/SKILL.md'] = land('.claude/skills/old/SKILL.md', 'landed by an old sync')
    writeFileSync(ledgerPath, JSON.stringify(ledger))
    const again = await receiver.handleManifest({ from: 'env_mac', home: '/Users/landon', generation: 'g2', entries: [] })
    expect(again.remove).toEqual(['.claude/commands/kept.md'])
    expect(has(box, '.claude/skills/old/SKILL.md')).toBe(true)
  })

  it('uses the shipped history map until the setting replaces it', () => {
    const { receiver, boxStore } = pair()
    expect(receiver.translationFor('/Users/landon').roots['/Users/landon/IdeaProjects/temp-code']).toBe('/srv/agents/work/temp-code')
    boxStore.setSetting(PATH_MAP_KEY, JSON.stringify({ roots: {}, prefixes: {} }))
    expect(receiver.translationFor('/Users/landon')).toEqual({ roots: {}, prefixes: { '/Users/landon/IdeaProjects': work, '/Users/landon/Desktop/Websites': work, '/Users/landon': box } })
  })
})

describe('hooks on a PC (G3)', () => {
  it('names the absolute, drive and ~/ paths of a command; a word with a variable is not judged', () => {
    expect(hookPaths('bash ~/.claude/hooks/a.sh "C:\\tools\\x.exe" $HOME/y /opt/z --flag')).toEqual(['~/.claude/hooks/a.sh', 'C:\\tools\\x.exe', '/opt/z'])
  })
  it('marks a hook whose path is missing, quoting it so it comes back whole; elsewhere only takes marks off', () => {
    const odd = "/opt/x -m 'it''s'"
    const text = JSON.stringify({ hooks: { Stop: [{ hooks: [{ command: odd }, { command: 'echo ok' }] }] } }, null, 2)
    const marked = markUnrunnableHooks(text, { pc: true, home: 'C:/Users/tc', kept: ['.claude/hooks'], exists: () => false })
    expect(marked.skipped).toEqual([odd])
    const mark = (JSON.parse(marked.text) as { hooks: { Stop: { hooks: { command: string }[] }[] } }).hooks.Stop[0]!.hooks[0]!.command
    expect(skippedHook(mark)).toBe(odd)
    // The file keeps its form: only the one string changed.
    expect(marked.text.split('\n').length).toBe(text.split('\n').length)
    expect(markUnrunnableHooks(marked.text, { pc: false, home: '/Users/landon', kept: [] }).text).toBe(text)
    // A path that is there, or under a root the sync fills, is run as written.
    expect(markUnrunnableHooks(text, { pc: true, home: 'C:/Users/tc', kept: [], exists: (p) => p === '/opt/x' }).skipped).toEqual([])
    expect(markUnrunnableHooks('not json', { pc: true, home: 'C:/Users/tc', kept: [] }).text).toBe('not json')
    expect(skippedHook('echo ok')).toBe(null)
  })
})

describe('hook executables', () => {
  it('names the executable past env assignments and quotes', () => {
    expect(commandExecutable('FOO=1 BAR="a b" terminal-notifier -message hi')).toBe('terminal-notifier')
    expect(commandExecutable('"/opt/my tool/run" x')).toBe('/opt/my tool/run')
  })
  it('lists the ones not found, absolute or on PATH; builtins and variables are not judged', () => {
    const settings = JSON.stringify({
      hooks: {
        Stop: [{ hooks: [{ type: 'command', command: 'tc-no-such-tool -e x' }, { type: 'command', command: 'sh -c true' }, { type: 'command', command: 'echo hi' }] }],
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/Applications/X.app/bin/x' }, { type: 'command', command: '$HOME/bin/y' }] }]
      }
    })
    expect(missingHookExecutables(settings, { PATH: '/usr/bin:/bin', home: box }).sort()).toEqual(['/Applications/X.app/bin/x', 'tc-no-such-tool'])
  })
})

it('HARNESS_SET roots are clean relative paths', () => {
  for (const r of HARNESS_SET) expect(validRelPath(r.kind === 'tree' ? r.root : r.path)).toBe(true)
})

describe('stripHostBoundToml', () => {
  it('drops a top-level base_url that points at the sender loopback and keeps everything else', async () => {
    const { stripHostBoundToml } = await import('./harnessSync')
    const toml = 'model = "x"\nchatgpt_base_url = "https://127.0.0.1:8789/codex"\n[model_providers.a]\nbase_url = "http://localhost:1/keep"\n'
    const r = stripHostBoundToml(toml)
    expect(r.dropped).toEqual(['chatgpt_base_url'])
    expect(r.text).toBe('model = "x"\n[model_providers.a]\nbase_url = "http://localhost:1/keep"\n')
    expect(stripHostBoundToml('model = "x"\nchatgpt_base_url = "https://example.com/codex"\n').dropped).toEqual([])
  })
})

describe('harnessSyncDefault', () => {
  it('a Mac sends by default; the box receives; a PC sends by its kind: as his own, never on an old full key (G3)', () => {
    expect(harnessSyncDefault(false, 'darwin')).toBe(true)
    expect(harnessSyncDefault(true, 'linux')).toBe(false)
    expect(harnessSyncDefault(false, 'win32')).toBe(false)
    expect(harnessSyncDefault(false, 'win32', 'own')).toBe(true)
    expect(harnessSyncDefault(false, 'win32', 'given')).toBe(false)
    expect(harnessSyncDefault(false, 'win32', 'managed')).toBe(false)
  })
})

/**
 * The box and several computers (lane C3): each computer's link round-trips every request through JSON and the
 * contract's schema to the box's dispatch, as the socket does; the box's nudges are recorded. Homes are scratch dirs.
 */
function fleet() {
  const boxLog: string[] = []
  const nudged: { frame: unknown; except: string }[] = []
  const boxData = join(root, 'box-data')
  const names: Record<string, string> = { env_giver: 'MacBook Pro', env_mini: 'Mac mini', env_given: 'PURDUE-LT' }
  const kinds: Record<string, 'own' | 'given' | 'managed' | null> = {}
  const homes = new PeerHomes(store())
  const hub = new HarnessSync({
    homes,
    peerKind: (id) => kinds[id] ?? null,
    environmentId: 'env_box',
    store: store(),
    peers: { get: () => undefined, all: () => [] },
    dataDir: boxData,
    defaultEnabled: false,
    home: () => box,
    workRoot: () => work,
    log: (l) => boxLog.push(l),
    nameOf: (id) => names[id] ?? null,
    nudgePeers: (frame, except) => nudged.push({ frame, except }),
    pathEnv: () => '/usr/bin:/bin'
  })
  let seq = 0
  /** `pc`: a PC's home as its manifests name it (`C:\\Users\\tc`); its files live in a folder here. */
  const computer = (id: string, opts: { holds?: boolean; kind?: 'own' | 'given' | 'managed' | null; policy?: () => 'off' | 'follow' | 'edit'; pc?: string; /** Its work root is its home. */ flat?: boolean; exists?: (path: string) => boolean } = {}) => {
    kinds[id] = opts.kind ?? null
    const home = join(root, `${id}-home`)
    mkdirSync(home, { recursive: true })
    const log: string[] = []
    const sent: string[] = []
    const link = {
      id: 'env_box',
      env: { name: 'The box' },
      connected: true,
      request: async <T,>(method: string, params?: unknown): Promise<T> => {
        sent.push(method)
        const spelled = opts.pc && method === 'harness.manifest' ? { ...(params as object), home: opts.pc, workRoot: opts.flat ? opts.pc : `${opts.pc}\\IdeaProjects` } : params
        const req = ClientRequestSchema.parse(JSON.parse(JSON.stringify({ id: `r${++seq}`, method, params: spelled })))
        const out = await handleHarness(req, hub)
        if (!out.handled) throw new Error(`unhandled ${method}`)
        return JSON.parse(JSON.stringify(out.result ?? null)) as T
      }
    }
    const sync = new HarnessSync({
      environmentId: id,
      store: store(),
      peers: { get: (e: string) => (e === 'env_box' ? (link as never) : undefined), all: () => [link as never] },
      dataDir: join(root, `${id}-data`),
      defaultEnabled: true,
      kind: () => opts.kind ?? null,
      holds: () => opts.holds ?? false,
      policy: opts.policy,
      home: () => home,
      ...(opts.pc ? { platform: 'win32' as const, workRoot: () => (opts.flat ? home : join(home, 'IdeaProjects')) } : {}),
      ...(opts.exists ? { exists: opts.exists } : {}),
      log: (l) => log.push(l)
    })
    return { id, home, sync, log, sent, round: () => sync.syncWith('env_box') }
  }
  return { hub, homes, kinds, boxLog, nudged, boxData, computer }
}

/** A file written at a given time, so "newest" is decided by the test, not the clock. */
const putAt = (home: string, rel: string, body: string, at: number): void => {
  put(home, rel, body)
  utimesSync(join(home, rel), new Date(at), new Date(at))
}
const NOW = Date.now()
const conflictsUnder = (dataDir: string): string[] => {
  const dir = join(dataDir, 'harness-sync', 'conflicts')
  if (!existsSync(dir)) return []
  const out: string[] = []
  const walk = (d: string, rel: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      if (statSync(p).isDirectory()) walk(p, rel ? `${rel}/${name}` : name)
      else out.push(`${rel}/${name}`.replace(/^[^/]+\//, ''))
    }
  }
  walk(dir, '')
  return out.map((p) => p).sort()
}

describe('judge (the box, per file)', () => {
  const row = (over: Record<string, unknown> = {}) => ({ src: 'a'.repeat(64), landed: 'a'.repeat(64), size: 1, mtimeMs: 0, mode: 0o644, tx: '', from: 'env_giver', home: '/h', at: 1_000, seq: 1, ...over })
  const e = (over: Record<string, unknown> = {}) => ({ sha256: 'b'.repeat(64), mtime: 2_000, ...over })
  it('takes a new file, the writer\'s own change and a change on top of the box\'s version; a clash goes to the newer', () => {
    expect(judge(e(), undefined, 'env_mini')).toBe('need')
    expect(judge(e(), row({ from: 'env_mini' }), 'env_mini')).toBe('need')
    expect(judge(e({ base: 'a'.repeat(64) }), row(), 'env_mini')).toBe('need')
    expect(judge(e({ base: 'c'.repeat(64), mtime: 2_000 }), row(), 'env_mini')).toBe('win')
    expect(judge(e({ base: 'c'.repeat(64), mtime: 500 }), row(), 'env_mini')).toBe('behind')
  })
  it('a file unchanged since an older version is behind; the same bytes are in step', () => {
    expect(judge(e({ base: 'c'.repeat(64), same: true }), row(), 'env_mini')).toBe('behind')
    expect(judge(e({ base: 'a'.repeat(64), same: true }), row(), 'env_mini')).toBe('same')
    expect(judge(e({ sha256: 'a'.repeat(64) }), row(), 'env_mini')).toBe('same')
  })
  it('a deletion stands against a file left as it was, and gives way to a newer edit', () => {
    expect(judge(e({ same: true, base: 'a'.repeat(64) }), row({ deleted: true }), 'env_mini')).toBe('behind')
    expect(judge(e({ mtime: 2_000 }), row({ deleted: true }), 'env_mini')).toBe('need')
    expect(judge(e({ mtime: 500 }), row({ deleted: true }), 'env_mini')).toBe('behind')
  })
})

describe('his computers through the box (C3)', () => {
  it('a file one computer writes reaches the other, its paths moved onto that computer\'s home; the box nudges the others', async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    const mini = f.computer('env_mini', { kind: 'own' })
    put(giver.home, '.claude/commands/ship.md', `run ${giver.home}/bin/ship`)
    await giver.round()
    expect(read(box, '.claude/commands/ship.md')).toBe(`run ${box}/bin/ship`)
    expect(f.nudged.at(-1)).toEqual({ frame: { push: 'harness.nudge', from: 'env_box' }, except: 'env_giver' })
    await mini.round()
    expect(read(mini.home, '.claude/commands/ship.md')).toBe(`run ${mini.home}/bin/ship`)
    // Taken, then in step: the next round sends nothing for it and takes nothing.
    const mark = mini.sent.length
    await mini.round()
    expect(mini.sent.slice(mark)).toEqual(['harness.manifest', 'harness.commit', 'harness.pull'])
  })

  it("follow in its sync options: takes the box's files and sends none of its own", async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    const mini = f.computer('env_mini', { kind: 'own', policy: () => 'follow' })
    put(giver.home, '.claude/commands/ship.md', 'ship')
    await giver.round()
    put(mini.home, '.claude/agents/mine.md', 'only the mini')
    await mini.round()
    expect(read(mini.home, '.claude/commands/ship.md')).toBe('ship')
    expect(has(box, '.claude/agents/mine.md')).toBe(false)
    expect(mini.sent).not.toContain('harness.manifest')
    expect(mini.sent).toContain('harness.pull')
  })

  it('newest wins: a later edit on one computer replaces the file on the box and on the other', async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    const mini = f.computer('env_mini', { kind: 'own' })
    putAt(giver.home, '.claude/agents/rev.md', 'v1', NOW - 60_000)
    await giver.round()
    await mini.round()
    putAt(mini.home, '.claude/agents/rev.md', 'v2 from the mini', NOW)
    await mini.round()
    expect(read(box, '.claude/agents/rev.md')).toBe('v2 from the mini')
    await giver.round()
    expect(read(giver.home, '.claude/agents/rev.md')).toBe('v2 from the mini')
    expect(conflictsUnder(join(root, 'env_giver-data'))).toEqual([])
  })

  it('a deletion crosses: the computer that deleted the box\'s last version removes it everywhere', async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    const mini = f.computer('env_mini', { kind: 'own' })
    put(giver.home, '.codex/prompts/p.md', 'prompt')
    await giver.round()
    await mini.round()
    expect(read(mini.home, '.codex/prompts/p.md')).toBe('prompt')
    // The mini deletes a file the giver wrote.
    unlinkSync(join(mini.home, '.codex/prompts/p.md'))
    await mini.round()
    expect(has(box, '.codex/prompts/p.md')).toBe(false)
    await giver.round()
    expect(has(giver.home, '.codex/prompts/p.md')).toBe(false)
    // And it stays gone: the giver's next round brings nothing back.
    await giver.round()
    expect(has(box, '.codex/prompts/p.md')).toBe(false)
  })

  it('two senders never delete each other\'s files: a file only the mini has stays on the box after the giver\'s round', async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    const mini = f.computer('env_mini', { kind: 'own' })
    put(giver.home, '.claude/commands/a.md', 'a')
    await giver.round()
    put(mini.home, '.claude/commands/b.md', 'b')
    await mini.round()
    // The giver has never seen b.md: its manifest leaves it out, and the box keeps it.
    put(giver.home, '.claude/commands/a.md', 'a2')
    const giverHold = f.computer('env_giver', { holds: true })
    await giverHold.round()
    expect(read(box, '.claude/commands/b.md')).toBe('b')
    expect(read(box, '.claude/commands/a.md')).toBe('a2')
  })

  it('a clash goes to the newer file; the loser is kept under harness-sync/conflicts where it lost', async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    const mini = f.computer('env_mini', { kind: 'own' })
    putAt(giver.home, '.claude/settings.json', '{"v":1}', NOW - 120_000)
    await giver.round()
    await mini.round()
    // Both change it apart: the giver first and older, the mini later and newer.
    putAt(giver.home, '.claude/settings.json', '{"v":"giver"}', NOW - 60_000)
    putAt(mini.home, '.claude/settings.json', '{"v":"mini"}', NOW)
    await giver.round()
    expect(read(box, '.claude/settings.json')).toBe('{"v":"giver"}')
    await mini.round()
    expect(read(box, '.claude/settings.json')).toBe('{"v":"mini"}')
    // The box kept the giver's version it replaced.
    expect(conflictsUnder(f.boxData)).toEqual(['.claude/settings.json'])
    // The giver takes the newer one; its own was already the box's loser, and nothing of its own differs now.
    await giver.round()
    expect(read(giver.home, '.claude/settings.json')).toBe('{"v":"mini"}')
    // The other way round: an edit older than the box's loses on its own computer and is kept there.
    putAt(mini.home, '.claude/settings.json', '{"v":"mini again"}', NOW + 60_000)
    putAt(giver.home, '.claude/settings.json', '{"v":"giver older"}', NOW + 30_000)
    await mini.round()
    await giver.round()
    expect(read(giver.home, '.claude/settings.json')).toBe('{"v":"mini again"}')
    expect(conflictsUnder(join(root, 'env_giver-data'))).toEqual(['.claude/settings.json'])
    expect(readFileSync(join(root, 'env_giver-data', 'harness-sync', 'conflicts', readdirSync(join(root, 'env_giver-data', 'harness-sync', 'conflicts'))[0], '.claude/settings.json'), 'utf8')).toBe('{"v":"giver older"}')
  })

  it('a new computer\'s first round takes what the box holds; its own differing file loses and is kept', async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    putAt(giver.home, '.claude/settings.json', '{"his":true}', NOW - 3_600_000)
    await giver.round()
    const mini = f.computer('env_mini', { kind: 'own' })
    // A fresh install's default, newer by the clock than his.
    putAt(mini.home, '.claude/settings.json', '{"fresh":true}', NOW)
    await mini.round()
    expect(read(mini.home, '.claude/settings.json')).toBe('{"his":true}')
    expect(read(box, '.claude/settings.json')).toBe('{"his":true}')
    expect(conflictsUnder(join(root, 'env_mini-data'))).toEqual(['.claude/settings.json'])
  })

  it('the keys of ~/.claude.json cross key by key; every other key stays as each computer has it', async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    const mini = f.computer('env_mini', { kind: 'own' })
    put(giver.home, '.claude.json', JSON.stringify({ oauthAccount: 'giver', mcpServers: { a: { command: `${giver.home}/bin/a` } } }))
    put(mini.home, '.claude.json', JSON.stringify({ oauthAccount: 'mini' }))
    await giver.round()
    await mini.round()
    expect(JSON.parse(read(mini.home, '.claude.json'))).toEqual({ oauthAccount: 'mini', mcpServers: { a: { command: `${mini.home}/bin/a` } } })
    // The mini adds a key of its own; the giver takes it, keeps its own mcpServers and its account.
    const later = new Date(Date.now() + 60_000)
    writeFileSync(join(mini.home, '.claude.json'), JSON.stringify({ ...JSON.parse(read(mini.home, '.claude.json')), enabledPlugins: { 'p@m': true } }))
    utimesSync(join(mini.home, '.claude.json'), later, later)
    await mini.round()
    await giver.round()
    expect(JSON.parse(read(giver.home, '.claude.json'))).toEqual({ oauthAccount: 'giver', mcpServers: { a: { command: `${giver.home}/bin/a` } }, enabledPlugins: { 'p@m': true } })
  })

  it('on the giver, files another computer wrote wait for his press; Take lands them', async () => {
    const f = fleet()
    const giver = f.computer('env_giver', { holds: true })
    const mini = f.computer('env_mini', { kind: 'own' })
    put(giver.home, '.claude/commands/his.md', 'his')
    await giver.round()
    await mini.round()
    put(mini.home, '.claude/commands/new.md', 'from the mini')
    put(mini.home, '.claude/agents/x.md', 'x')
    unlinkSync(join(mini.home, '.claude/commands/his.md'))
    await mini.round()
    await giver.round()
    // Nothing moved on the giver yet, and its round never sends his.md back or removes the mini's files.
    expect(has(giver.home, '.claude/commands/new.md')).toBe(false)
    expect(read(giver.home, '.claude/commands/his.md')).toBe('his')
    expect(has(box, '.claude/commands/his.md')).toBe(false)
    expect(giver.sync.status().environments[0].held).toEqual({ files: 3, from: ['Mac mini'] })
    await giver.sync.take()
    expect(read(giver.home, '.claude/commands/new.md')).toBe('from the mini')
    expect(read(giver.home, '.claude/agents/x.md')).toBe('x')
    expect(has(giver.home, '.claude/commands/his.md')).toBe(false)
    expect(giver.sync.status().environments[0].held).toEqual({ files: 0, from: [] })
  })

  it('a given or managed computer sends nothing and takes nothing, whatever its setting says', async () => {
    const f = fleet()
    for (const kind of ['given', 'managed'] as const) {
      const c = f.computer(`env_${kind}`, { kind })
      put(c.home, '.claude/commands/x.md', 'x')
      c.sync.setSettings({ enabled: true })
      await c.round()
      expect(c.sent).toEqual([])
      expect(c.sync.enabled()).toBe(false)
      c.sync.close()
    }
    expect(harnessSyncDefault(false, 'darwin', 'given')).toBe(false)
    expect(harnessSyncDefault(false, 'darwin', 'own')).toBe(true)
    expect(harnessSyncDefault(false, 'darwin', null)).toBe(true)
  })

  it('a PC of his own sends and takes through the box: its drive paths land under each home, each home\'s under its own (G3)', async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    const pc = f.computer('env_pc', { kind: 'own', pc: 'C:\\Users\\tc' })
    expect(pc.sync.enabled()).toBe(true)
    // In JSON a PC's backslashes are written twice; in markdown once.
    put(pc.home, '.claude/commands/build.md', 'cd C:\\Users\\tc\\IdeaProjects\\shop && bun run build')
    put(pc.home, '.codex/config.toml', '[projects."C:\\\\Users\\\\tc\\\\IdeaProjects\\\\shop"]\ntrust_level = "trusted"\n')
    await pc.round()
    expect(read(box, '.claude/commands/build.md')).toBe(`cd ${work}/shop && bun run build`)
    expect(read(box, '.codex/config.toml')).toBe(`[projects."${work}/shop"]\ntrust_level = "trusted"\n`)
    await giver.round()
    expect(read(giver.home, '.claude/commands/build.md')).toBe(`cd ${giver.home}/IdeaProjects/shop && bun run build`)
    // The other way: a Mac's file reaches the PC under its own home.
    put(giver.home, '.claude/commands/ship.md', `run ${giver.home}/bin/ship`)
    await giver.round()
    await pc.round()
    expect(read(pc.home, '.claude/commands/ship.md')).toBe(`run ${pc.home}/bin/ship`)
  })

  it('a PC whose work root is its home: its hook, config and ~/.claude.json paths land under each home, never under a work root', async () => {
    // Its one path stands for the home here. Memory sync reads the same path as the work root for its project
    // folders (peerHomes.ts memoryTranslationBetween); that reading must never reach these files.
    const f = fleet()
    const giver = f.computer('env_giver')
    const pc = f.computer('env_pc', { kind: 'own', pc: 'C:\\Users\\tc', flat: true })
    put(pc.home, '.claude/hooks/x.sh', 'echo hi')
    put(pc.home, '.claude/settings.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'bash C:\\Users\\tc\\.claude\\hooks\\x.sh' }] }] } }, null, 2))
    put(pc.home, '.codex/config.toml', 'notify = ["C:\\\\Users\\\\tc\\\\.codex\\\\bin\\\\notify"]\n')
    put(pc.home, '.claude.json', JSON.stringify({ mcpServers: { fs: { command: 'C:\\Users\\tc\\.claude\\bin\\mcp-fs' } } }))
    await pc.round()
    const hookOf = (home: string): string => (JSON.parse(read(home, '.claude/settings.json')) as { hooks: { Stop: { hooks: { command: string }[] }[] } }).hooks.Stop[0]!.hooks[0]!.command
    expect(hookOf(box)).toBe(`bash ${box}/.claude/hooks/x.sh`)
    expect(read(box, '.codex/config.toml')).toBe(`notify = ["${box}/.codex/bin/notify"]\n`)
    expect(JSON.parse(read(box, '.claude.json')).mcpServers).toEqual({ fs: { command: `${box}/.claude/bin/mcp-fs` } })
    expect(read(box, '.claude/settings.json')).not.toContain(work)
    await giver.round()
    expect(hookOf(giver.home)).toBe(`bash ${giver.home}/.claude/hooks/x.sh`)
    expect(JSON.parse(read(giver.home, '.claude.json')).mcpServers).toEqual({ fs: { command: `${giver.home}/.claude/bin/mcp-fs` } })
    // The map's hash for that PC is the one origin/master gave: a changed hash lands every file it wrote again.
    const map = f.hub.translationFor('C:\\Users\\tc', 'C:\\Users\\tc', { roots: {}, prefixes: {} })
    expect(JSON.stringify(map)).toBe(JSON.stringify({ roots: {}, prefixes: { 'C:/Users/tc': box } }))
  })

  it('a PC joined after boot turns on when the giver makes it his own: the default is read at each ask (G3)', () => {
    let kind: 'own' | null = null
    const pc = new HarnessSync({
      environmentId: 'env_pc',
      store: store(),
      peers: { get: () => undefined, all: () => [] },
      dataDir: join(root, 'pc-late-data'),
      defaultEnabled: () => harnessSyncDefault(false, 'win32', kind),
      kind: () => kind,
      platform: 'win32'
    })
    expect(pc.enabled()).toBe(false)
    kind = 'own'
    expect(pc.enabled()).toBe(true)
    pc.close()
  })

  it('the box turns away a PC that is not his own, and a PC on an old full key sends nothing (G3)', async () => {
    const f = fleet()
    const pc = f.computer('env_pc', { kind: 'own', pc: 'C:\\Users\\tc' })
    put(pc.home, '.claude/commands/x.md', 'x')
    await pc.round()
    expect(has(box, '.claude/commands/x.md')).toBe(true)
    // The box's binding turns it given: its manifest and its pulls are refused there.
    f.kinds.env_pc = 'given'
    put(pc.home, '.claude/commands/y.md', 'y')
    await pc.round()
    expect(has(box, '.claude/commands/y.md')).toBe(false)
    await expect(f.hub.handlePull({ from: 'env_pc', since: 0 })).rejects.toThrow(/only as one of his own/)
    // A PC on an old full key (the Purdue PC's today) sends nothing, and the box would refuse it anyway.
    const old = f.computer('env_old', { kind: null, pc: 'C:\\Users\\purdue' })
    put(old.home, '.claude/commands/z.md', 'z')
    expect(old.sync.enabled()).toBe(false)
    await old.round()
    expect(old.sent).toEqual([])
    await expect(f.hub.handleManifest({ from: 'env_old', generation: 'g9', home: 'C:\\Users\\purdue', entries: [] } as never)).rejects.toThrow(/only as one of his own/)
  })

  it('on a PC a hook naming a path it lacks is kept, marked and never run; the mark comes off where the path is (G3)', async () => {
    const f = fleet()
    const giver = f.computer('env_giver')
    const pc = f.computer('env_pc', { kind: 'own', pc: 'C:\\Users\\tc', exists: () => false })
    const notify = '/opt/homebrew/bin/terminal-notifier -message done'
    put(
      giver.home,
      '.claude/settings.json',
      JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `bash ${giver.home}/.claude/hooks/a.sh` }, { type: 'command', command: notify }, { type: 'command', command: '/usr/bin/env true' }] }] } }, null, 2)
    )
    put(giver.home, '.claude/hooks/a.sh', 'echo hi')
    await giver.round()
    await pc.round()
    const landed = JSON.parse(read(pc.home, '.claude/settings.json')) as { hooks: { Stop: { hooks: { command: string }[] }[] } }
    const commands = landed.hooks.Stop[0]!.hooks.map((h) => h.command)
    // The hook script comes with the sync and Git Bash has /usr/bin: both run. The notifier is a Mac's alone.
    expect(commands[0]).toBe(`bash ${pc.home}/.claude/hooks/a.sh`)
    expect(commands[1]).toBe(`: docket-skipped '${notify}'`)
    expect(skippedHook(commands[1]!)).toBe(notify)
    expect(commands[2]).toBe('/usr/bin/env true')
    expect(pc.log.some((l) => l.includes('1 hook skipped'))).toBe(true)
    // Unchanged since it landed, the PC sends it back to no one; edited there, it goes up and the box takes the mark off.
    await pc.round()
    expect(read(box, '.claude/settings.json')).not.toContain('docket-skipped')
    put(pc.home, '.claude/settings.json', read(pc.home, '.claude/settings.json').replace('"hooks"', '"model": "opus",\n  "hooks"'))
    await pc.round()
    const onBox = read(box, '.claude/settings.json')
    expect(onBox).toContain('"model": "opus"')
    expect(onBox).toContain(JSON.stringify(notify))
    expect(onBox).not.toContain('docket-skipped')
  })

  it('a box from before C3 is read again: its one sender\'s rows are taken once more, then offered to the others', async () => {
    put(mac, '.claude/commands/a.md', `${mac}/x`)
    const { sender, receiver, sent } = pair()
    await sender.syncWith('env_box')
    // The box's ledger as an older build wrote it: one sender, no home, nothing kept as sent.
    const ledgerPath = join(root, 'box-data/harness-sync/ledger.json')
    const v2 = JSON.parse(readFileSync(ledgerPath, 'utf8')) as { files: Record<string, Record<string, unknown>> }
    const files = Object.fromEntries(Object.entries(v2.files).map(([k, r]) => [k, { src: r.src, landed: r.landed, size: r.size, mtimeMs: r.mtimeMs, mode: r.mode, tx: r.tx }]))
    writeFileSync(ledgerPath, JSON.stringify({ version: 1, from: 'env_mac', files, claudeKeys: [] }))
    rmSync(join(root, 'box-data/harness-sync/store'), { recursive: true, force: true })
    const pull = () => receiver.handlePull({ from: 'env_other', since: 0 })
    // A row with no home is not offered: another computer could not translate it.
    expect((await pull()).rows).toEqual([])
    const mark = sent.length
    await sender.syncWith('env_box')
    expect(sent.slice(mark).filter((s) => s.method === 'harness.file').map((s) => (s.params as { relPath: string }).relPath)).toEqual(['.claude/commands/a.md'])
    const rows = (await pull()).rows
    expect(rows.map((r) => [r.relPath, r.from, r.home])).toEqual([['.claude/commands/a.md', 'env_mac', mac]])
    expect(Buffer.from((await receiver.handlePullFile({ src: rows[0].src, chunkIndex: 0 })).dataBase64, 'base64').toString()).toBe(`${mac}/x`)
  })
})
