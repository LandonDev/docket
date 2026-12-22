import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeExtraArgs, skillClauseEnd, SKILL_LISTING_DESC_CHARS } from './drivers/claude'
import clauses from './drivers/fixtures/skill-clauses.json'
import { codexServerConfig, refusedServer } from './drivers/codex'
import { USER_SERVERS_SETTING, UserServerRules, configureUserServers, declaredIn, userServersHeldBack } from './userServers'

let dir: string
let settings: Map<string, string>
const make = (over: { headless?: boolean; exists?: (p: string) => boolean } = {}): UserServerRules =>
  new UserServerRules({
    claudeJson: () => join(dir, '.claude.json'),
    codexToml: () => join(dir, 'config.toml'),
    getSetting: (key) => settings.get(key) ?? null,
    setSetting: (key, value) => void (value === null ? settings.delete(key) : settings.set(key, value)),
    headless: over.headless ?? true,
    workspaces: () => [
      { id: 'w1', name: 'LifeOS' },
      { id: 'w2', name: 'Docket' }
    ],
    workspaceOf: (s) => s.workspaceId,
    exists: over.exists ?? ((p) => !p.startsWith('/Applications/') && !p.endsWith('/gone-mcp')),
    home: '/home/him'
  })
const thread = (workspaceId: string | null, cwd = dir) => ({ workspaceId, projectId: null, cwd })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'user-servers-'))
  settings = new Map()
  writeFileSync(
    join(dir, '.claude.json'),
    JSON.stringify({
      mcpServers: {
        convex: { command: 'npx', args: ['-y', 'convex@latest', 'mcp', 'start'] },
        heroui: { type: 'stdio', command: 'npx', args: ['-y', '@heroui/native-mcp@latest'] },
        node_repl: { command: '/Applications/Codex.app/node_repl' },
        kobra: { type: 'http', url: 'https://kobra.example' }
      }
    })
  )
  writeFileSync(join(dir, 'config.toml'), '[mcp_servers.convex]\ncommand = "npx"\nargs = ["-y", "convex@latest", "mcp", "start"]\n\n[mcp_servers.local]\ncommand = "~/bin/local-mcp"\n')
})
afterEach(() => {
  configureUserServers(null)
  rmSync(dir, { recursive: true, force: true })
})

describe('his own MCP servers on a computer', () => {
  it('looks a bare command up on the PATH the agent apps get: one found nowhere is not started and is said to be missing, one with a PATH of its own is tried', () => {
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: { here: { command: 'npx' }, gone: { command: 'uvx' }, own: { command: 'uvx', env: { Path: '/opt/tools' } } } }))
    writeFileSync(join(dir, 'config.toml'), '[mcp_servers.gone]\ncommand = "uvx"\n\n[mcp_servers.own]\ncommand = "uvx"\n\n[mcp_servers.own.env]\nPATH = "/opt/tools"\n')
    const of = (onPath?: (command: string) => boolean) => new UserServerRules({ claudeJson: () => join(dir, '.claude.json'), codexToml: () => join(dir, 'config.toml'), getSetting: () => null, setSetting: () => {}, headless: false, workspaces: () => [], workspaceOf: () => null, ...(onPath ? { onPath } : {}) })
    const rules = of((command) => command === 'npx')
    expect(rules.list().servers.map((s) => [s.name, s.missing])).toEqual([['gone', true], ['here', false], ['own', false]])
    for (const app of ['claude', 'codex'] as const) {
      expect(rules.heldBack(app, thread('w1'))).toEqual(['gone'])
      expect(rules.heldBackIn(app, dir, ['w1'])).toEqual(['gone'])
      expect(rules.absentHere(app, dir)).toEqual(['gone'])
    }
    // the PATH not known: every one is tried, as before
    expect(of().heldBack('claude', thread('w1'))).toEqual([])
  })

  it('lists each stdio server once, with the apps that name it, the rule in force and whether its file is here, and never its command line', () => {
    expect(make().list()).toEqual({
      servers: [
        { name: 'convex', apps: ['claude', 'codex'], missing: false, rule: [] },
        { name: 'heroui', apps: ['claude'], missing: false, rule: [] },
        { name: 'local', apps: ['codex'], missing: false, rule: [] },
        { name: 'node_repl', apps: ['claude'], missing: true, rule: [] }
      ],
      workspaces: [
        { id: 'w1', name: 'LifeOS' },
        { id: 'w2', name: 'Docket' }
      ]
    })
    expect(make({ headless: false }).list().servers.map((s) => s.rule)).toEqual(['all', 'all', 'all', 'all'])
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: { keyed: { command: 'npx', args: ['--token', 'sk-secret'], env: { KEY: 'sk-env' } } } }))
    expect(JSON.stringify(make().list())).not.toContain('sk-')
  })

  it('looks for a ~/ command under the home', () => {
    const asked: string[] = []
    make({ exists: (p) => (asked.push(p), true) }).list()
    expect(asked).toContain('/home/him/bin/local-mcp')
  })

  it('keeps a rule he sets, drops a workspace that is gone from what it shows, and writes only its own setting', () => {
    const rules = make()
    expect(rules.set('convex', ['w1', 'w1', 'gone']).servers[0].rule).toEqual(['w1'])
    expect(JSON.parse(settings.get(USER_SERVERS_SETTING)!)).toEqual({ convex: ['w1', 'gone'] })
    expect(rules.set('heroui', 'all').servers[1].rule).toBe('all')
    expect([...settings.keys()]).toEqual([USER_SERVERS_SETTING])
  })

  it('holds back, per app, what the thread is not to start', () => {
    const rules = make()
    rules.set('convex', ['w1'])
    expect(rules.heldBack('claude', thread('w1'))).toEqual(['heroui', 'node_repl'])
    expect(rules.heldBack('claude', thread('w2'))).toEqual(['convex', 'heroui', 'node_repl'])
    expect(rules.heldBack('codex', thread('w2'))).toEqual(['convex', 'local'])
    expect(rules.heldBack('codex', thread('w1'))).toEqual(['local'])
    settings.clear()
    expect(make({ headless: false }).heldBack('claude', thread(null))).toEqual(['node_repl'])
  })

  it('judges a command that hangs on the folder from the thread\'s own folder, and never for the whole computer', () => {
    writeFileSync(join(dir, 'config.toml'), '[mcp_servers.rel]\ncommand = "./bin/gone-mcp"\n\n[mcp_servers.kept]\ncommand = "./bin/kept-mcp"\n')
    const rules = make({ headless: false })
    expect(rules.list().servers.filter((s) => s.apps.includes('codex')).map((s) => s.missing)).toEqual([false, false])
    expect(rules.heldBack('codex', thread('w1'))).toEqual(['rel'])
  })

  it('reads a server named like something every object has, and keeps its rule', () => {
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: { constructor: { command: 'npx' }, convex: { command: 'npx' } } }))
    const rules = make()
    expect(rules.list().servers.map((s) => [s.name, s.rule])).toContainEqual(['constructor', []])
    expect(rules.heldBack('claude', thread('w1'))).toEqual(['constructor', 'convex'])
    rules.set('constructor', 'all')
    expect(rules.heldBack('claude', thread('w1'))).toEqual(['convex'])
  })

  it('leaves Claude a server the thread\'s own folder names in .mcp.json', () => {
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { heroui: { command: 'npx' } } }))
    expect(declaredIn(dir)).toEqual(['heroui'])
    expect(declaredIn(join(dir, 'nowhere'))).toEqual([])
    expect(make().heldBack('claude', thread('w2'))).toEqual(['convex', 'node_repl'])
  })

  it('reads a config again once the file changes, even one put in its place with the same size and time', () => {
    const rules = make()
    const toml = join(dir, 'config.toml')
    expect(rules.heldBack('codex', thread('w2'))).toEqual(['convex', 'local'])
    writeFileSync(toml, '[mcp_servers.convex]\ncommand = "npx"\n')
    utimesSync(toml, new Date(), new Date(Date.now() + 5000))
    expect(rules.heldBack('codex', thread('w2'))).toEqual(['convex'])
    // As the harness sync lands a file: written beside it, given the source's time, renamed over it.
    const before = statSync(toml)
    mkdirSync(join(dir, 'staged'))
    writeFileSync(join(dir, 'staged', 'config.toml'), '[mcp_servers.heroui]\ncommand = "npx"\n')
    utimesSync(join(dir, 'staged', 'config.toml'), before.atime, before.mtime)
    renameSync(join(dir, 'staged', 'config.toml'), toml)
    expect(statSync(toml).size).toBe(before.size)
    expect(rules.heldBack('codex', thread('w2'))).toEqual(['heroui'])
  })

  it('holds nothing back with no config file, and nothing when it is not configured', () => {
    rmSync(join(dir, 'config.toml'))
    expect(make().heldBack('codex', thread('w2'))).toEqual([])
    expect(userServersHeldBack('claude', thread('w2'))).toEqual([])
    configureUserServers(make())
    expect(userServersHeldBack('claude', thread('w2'))).toEqual(['convex', 'heroui', 'node_repl'])
  })
})

describe('what each app is told', () => {
  it('names the held servers to the Claude CLI as denied, and says nothing when none is held', () => {
    const session = { model: 'claude-opus-5-5' }
    expect(JSON.parse(claudeExtraArgs(session, ['convex', 'heroui']).settings).deniedMcpServers).toEqual([{ serverName: 'convex' }, { serverName: 'heroui' }])
    expect('deniedMcpServers' in JSON.parse(claudeExtraArgs(session).settings)).toBe(false)
    expect(claudeExtraArgs(session, [])).toEqual(claudeExtraArgs(session))
  })

  it("cuts each skill's listed description only past its last trigger or never clause, for every thread, a Work thread's too", () => {
    const session = { model: 'claude-opus-5-5' }
    for (const scope of ['code', 'work'] as const) expect(JSON.parse(claudeExtraArgs({ ...session, scope }).settings).skillListingMaxDescChars).toBe(SKILL_LISTING_DESC_CHARS)
    // No override takes a skill off the listing or out of reach.
    expect(JSON.parse(claudeExtraArgs(session, ['convex']).settings)).not.toHaveProperty('skillOverrides')
    // Every description of the box's real listing keeps its clauses under the cap (measured; the words of his own skills are left out).
    const { skills } = clauses as { skills: { name: string; length: number; clauseEnd: number; description?: string }[] }
    expect(skills.length).toBeGreaterThan(70)
    const cut = skills.filter((s) => s.clauseEnd > SKILL_LISTING_DESC_CHARS).map((s) => `${s.name}: a clause ends at ${s.clauseEnd}`)
    expect(cut, 'a cap that cuts into a "Use when", "only" or "never" clause drops an instruction').toEqual([])
    // The measures are the finder's own: where a description is public, it reads the same end from the words.
    for (const s of skills.filter((x) => x.description)) {
      expect(s.description!.length, s.name).toBe(s.length)
      expect(skillClauseEnd(s.description!), s.name).toBe(s.clauseEnd)
    }
    // The cap stays under the CLI's own 1,536: it is the cut, never a raise.
    expect(SKILL_LISTING_DESC_CHARS).toBeLessThanOrEqual(1_536)
  })

  it("finds where a description's last trigger or never clause ends", () => {
    expect(skillClauseEnd('Polish the UI. Use when the user asks for polish. Covers radius and depth.')).toBe('Polish the UI. Use when the user asks for polish.'.length)
    expect(skillClauseEnd('Build a page. Only runs when explicitly invoked; it does not trigger on its own')).toBe('Build a page. Only runs when explicitly invoked; it does not trigger on its own'.length)
    expect(skillClauseEnd('A glossary of motion words.')).toBe(0)
    expect(skillClauseEnd('Review a diff. Never use the max level on your own judgment. Pass --fix to apply.')).toBe('Review a diff. Never use the max level on your own judgment.'.length)
  })

  it('turns the held servers off in a Codex thread\'s config and keeps the app\'s bridge', () => {
    const bridge = { command: 'node', args: ['bridge.mjs'] }
    expect(codexServerConfig(bridge, ['convex'])).toEqual({ convex: { enabled: false }, app: bridge })
    // A server of his named `app` never takes the bridge's place.
    expect(codexServerConfig(bridge, ['app'])).toEqual({ app: bridge })
    expect(codexServerConfig(null, ['convex'])).toEqual({ convex: { enabled: false } })
    expect(codexServerConfig(bridge, [])).toEqual({ app: bridge })
  })

  it('reads which held server a refused Codex config names, and nothing from any other refusal', () => {
    const refusal = new Error('failed to load configuration: invalid transport\nin `mcp_servers.nosuch`\n')
    expect(refusedServer(refusal, ['convex', 'nosuch'])).toBe('nosuch')
    expect(refusedServer(refusal, ['convex'])).toBeNull()
    expect(refusedServer(new Error('invalid transport in `mcp_servers."node repl"`'), ['node repl'])).toBe('node repl')
    expect(refusedServer(new Error('no rollout found for thread'), ['convex'])).toBeNull()
    expect(refusedServer('model not found', ['convex'])).toBeNull()
  })
})
