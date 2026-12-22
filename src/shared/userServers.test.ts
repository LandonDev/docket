import { describe, expect, it } from 'vitest'
import { claudeOwnServers, codexOwnServers, ownServerStrings, claudeUserServers, codexUserServers, defaultUserServerRule, heldBack, isAbsoluteCommand, isPathCommand, parseUserServerRules, startsIn, type UserServerRule } from './userServers'

const CLAUDE = JSON.stringify({
  oauthAccount: { emailAddress: 'x' },
  mcpServers: {
    heroui: { type: 'stdio', command: 'npx', args: ['-y', '@heroui/native-mcp@latest'] },
    convex: { command: 'npx', args: ['-y', 'convex@latest', 'mcp', 'start'] },
    node_repl: { type: 'stdio', command: '/Applications/Codex.app/Contents/Resources/cua_node/bin/node_repl', args: [] },
    kobra: { type: 'http', url: 'https://kobra.example/api/mcp' },
    old: { type: 'sse', url: 'https://old.example/sse', command: 'ignored' },
    broken: 'not an object'
  }
})

const CODEX = `
model = "gpt-5.5"

[mcp_servers.heroui]
command = "npx"
args = ["-y", "@heroui/native-mcp@latest"]

[mcp_servers.convex] # his
command = 'npx'
args = ["-y", "convex@latest", "mcp", "start"]

[mcp_servers.convex.tools.status]
approval_mode = "approve"

[mcp_servers."node repl"]
args = []
command = "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl"

[mcp_servers.node_repl.env]
command = "not the server's"

[mcp_servers.off]
command = "npx"
enabled = false

[mcp_servers.kobra]
url = "https://kobra.example/api/mcp"

[shell_environment_policy.set]
EXAMPLE = '''
[mcp_servers.phantom]
command = "npx"
'''
OTHER = """
[mcp_servers.phantom2]
command = "npx" '''
"""
ONE_LINE = """a"""

[mcp_servers.after]
command = "after-mcp"

[features]
command = "nothing"
`

describe('his own MCP servers', () => {
  it('reads the stdio servers of a .claude.json and nothing with an address', () => {
    expect(claudeUserServers(CLAUDE)).toEqual([
      { name: 'heroui', command: 'npx' },
      { name: 'convex', command: 'npx' },
      { name: 'node_repl', command: '/Applications/Codex.app/Contents/Resources/cua_node/bin/node_repl' }
    ])
    expect(claudeUserServers('{')).toEqual([])
    expect(claudeUserServers('{"mcpServers":null}')).toEqual([])
  })

  it('reads the stdio server tables of a config.toml: no sub-table, no address, none the file turns off, no header inside a multi-line string', () => {
    expect(codexUserServers(CODEX)).toEqual([
      { name: 'heroui', command: 'npx' },
      { name: 'convex', command: 'npx' },
      { name: 'node repl', command: '/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl' },
      { name: 'after', command: 'after-mcp' }
    ])
    expect(codexUserServers(CODEX.replace(/\n/g, '\r\n'))).toHaveLength(4)
    expect(codexUserServers('')).toEqual([])
  })

  it('counts a multi-line string mark only in code: a comment or a one-line value holding one opens nothing (C R5-S2)', () => {
    const toml = [
      '# Use """ for a long prompt',
      `model_instructions = "say ''' or \\"\\"\\" plainly"`,
      '[mcp_servers.convex]',
      'command = "npx"',
      '[mcp_servers.heroui]',
      'command = "npx" # """ here too',
      'prompt = """',
      '[mcp_servers.inside]',
      'command = "no"',
      '"""',
      '[mcp_servers.after]',
      'command = "after-mcp"'
    ].join('\n')
    expect(codexUserServers(toml).map((s) => s.name)).toEqual(['convex', 'heroui', 'after'])
  })

  it('tells a file from a name the PATH resolves, and a path that stands on its own from one that hangs on the folder', () => {
    expect(isPathCommand('/Applications/Codex.app/x')).toBe(true)
    expect(isPathCommand('~/bin/x')).toBe(true)
    expect(isPathCommand('C:\\Tools\\x.exe')).toBe(true)
    expect(isPathCommand('./bin/x')).toBe(true)
    expect(isPathCommand('npx')).toBe(false)
    expect(isAbsoluteCommand('/Applications/Codex.app/x')).toBe(true)
    expect(isAbsoluteCommand('~/bin/x')).toBe(true)
    expect(isAbsoluteCommand('C:\\Tools\\x.exe')).toBe(true)
    expect(isAbsoluteCommand('./bin/x')).toBe(false)
    expect(isAbsoluteCommand('bin/x')).toBe(false)
  })

  it('starts every server on a computer with a desk and none on a headless host, until he says', () => {
    expect(defaultUserServerRule(false)).toBe('all')
    expect(defaultUserServerRule(true)).toEqual([])
  })

  it('starts a server in the workspaces its rule names', () => {
    expect(startsIn('all', null)).toBe(true)
    expect(startsIn('all', 'w1')).toBe(true)
    expect(startsIn(['w1'], 'w1')).toBe(true)
    expect(startsIn(['w1'], 'w2')).toBe(false)
    expect(startsIn(['w1'], null)).toBe(false)
    expect(startsIn([], 'w1')).toBe(false)
  })

  it('reads stored rules and takes anything else for none', () => {
    expect([...parseUserServerRules('{"convex":["w1"],"heroui":"all"}')]).toEqual([
      ['convex', ['w1']],
      ['heroui', 'all']
    ])
    expect(parseUserServerRules('{"convex":"some"}').size).toBe(0)
    expect(parseUserServerRules('nope').size).toBe(0)
    expect(parseUserServerRules(null).size).toBe(0)
  })

  const entries = claudeUserServers(CLAUDE)
  const missing = ({ command }: { command: string }): boolean => command.startsWith('/Applications/')
  const rules = (given: Record<string, UserServerRule> = {}): Map<string, UserServerRule> => new Map(Object.entries(given))

  it('holds back on a headless host every server he has not turned on for the workspace, and one whose file is missing', () => {
    expect(heldBack(entries, { rules: rules(), headless: true, workspaceId: 'w1', missing })).toEqual(['convex', 'heroui', 'node_repl'])
    expect(heldBack(entries, { rules: rules({ convex: ['w1'] }), headless: true, workspaceId: 'w1', missing })).toEqual(['heroui', 'node_repl'])
    expect(heldBack(entries, { rules: rules({ convex: ['w1'] }), headless: true, workspaceId: 'w2', missing })).toEqual(['convex', 'heroui', 'node_repl'])
    expect(heldBack(entries, { rules: rules({ convex: 'all', heroui: 'all' }), headless: true, workspaceId: null, missing })).toEqual(['node_repl'])
  })

  it('holds back nothing on a desk computer but what he turned off or what cannot run there', () => {
    expect(heldBack(entries, { rules: rules(), headless: false, workspaceId: 'w1', missing: () => false })).toEqual([])
    expect(heldBack(entries, { rules: rules({ heroui: [] }), headless: false, workspaceId: 'w1', missing: () => false })).toEqual(['heroui'])
    expect(heldBack(entries, { rules: rules(), headless: false, workspaceId: 'w1', missing })).toEqual(['node_repl'])
  })

  it('leaves a server the project itself names, even one whose file in his own setup is missing: the project\'s entry is the one that runs', () => {
    expect(heldBack(entries, { rules: rules(), headless: true, workspaceId: 'w1', missing, declared: ['convex', 'node_repl'] })).toEqual(['heroui'])
  })

  it('finds no rule for a server named like something every object has', () => {
    const odd = [{ name: 'constructor', command: 'npx' }, { name: '__proto__', command: 'npx' }, { name: 'toString', command: 'npx' }]
    expect(heldBack(odd, { rules: rules(), headless: false, workspaceId: 'w1', missing: () => false })).toEqual([])
    expect(heldBack(odd, { rules: rules(), headless: true, workspaceId: 'w1', missing: () => false })).toEqual(['__proto__', 'constructor', 'toString'])
    expect(heldBack(odd, { rules: parseUserServerRules('{"constructor":"all"}'), headless: true, workspaceId: 'w1', missing: () => false })).toEqual(['__proto__', 'toString'])
  })
})

describe('his servers, whole', () => {
  it('reads every server a Claude CLI can mount from its entry: stdio, http and sse, and nothing malformed', () => {
    const servers = claudeOwnServers(CLAUDE)
    expect([...servers.keys()]).toEqual(['heroui', 'convex', 'node_repl', 'kobra', 'old'])
    expect(servers.get('kobra')).toEqual({ type: 'http', url: 'https://kobra.example/api/mcp' })
    expect(servers.get('convex')).toEqual({ command: 'npx', args: ['-y', 'convex@latest', 'mcp', 'start'] })
    expect(claudeOwnServers('{broken').size).toBe(0)
    expect(claudeOwnServers(JSON.stringify({ mcpServers: { a: { type: 'http' }, b: { type: 'stdio', url: 'https://x' }, c: [], constructor: { command: 'x' } } })).size).toBe(1)
  })

  it('reads a config.toml server whole with its sub-tables, and leaves out one it cannot read whole', () => {
    const servers = codexOwnServers([
      'model = "gpt"',
      '[mcp_servers.docs]',
      'url = "https://docs.example/mcp" # the docs',
      'startup_timeout_sec = 20',
      '[mcp_servers.docs.http_headers]',
      '"X-Toolsets" = "a,b"',
      "Authorization = 'Bearer k'",
      '[mcp_servers.docs.tools.status]',
      'approval_mode = "approve"',
      '[mcp_servers."node repl"]',
      'command = "/bin/node_repl"',
      'args = [',
      '  "--flag", # why',
      '  "a]b",',
      ']',
      'env = { KEY = "v", "OTHER-ONE" = "w" }',
      'env.DOTTED = "d"',
      '[mcp_servers.off]',
      'command = "x"',
      'enabled = false',
      '[mcp_servers.multiline]',
      'command = "x"',
      'note = """',
      '[mcp_servers.fake]',
      'command = "never"',
      '"""',
      '[mcp_servers.dated]',
      'command = "x"',
      'since = 2026-01-01',
      '[mcp_servers.bare]',
      'startup_timeout_sec = 5',
      '[other]',
      'command = "not a server"'
    ].join('\n'))
    expect([...servers.keys()]).toEqual(['docs', 'node repl'])
    expect(servers.get('docs')).toEqual({ url: 'https://docs.example/mcp', startup_timeout_sec: 20, http_headers: { 'X-Toolsets': 'a,b', Authorization: 'Bearer k' }, tools: { status: { approval_mode: 'approve' } } })
    expect(servers.get('node repl')).toEqual({ command: '/bin/node_repl', args: ['--flag', 'a]b'], env: { KEY: 'v', 'OTHER-ONE': 'w', DOTTED: 'd' } })
    expect(codexOwnServers(CODEX).has('heroui')).toBe(true)
  })

  it('never walks or writes a key of Object.prototype, and reads a table named like one', () => {
    const servers = codexOwnServers([
      '[mcp_servers.bad.__proto__]', 'polluted = true',
      '[mcp_servers.worse]', 'command = "x"', 'env.__proto__.polluted = true',
      '[mcp_servers.inline]', 'command = "x"', 'env = { __proto__ = { polluted = true } }',
      '[mcp_servers.fine]', 'command = "x"',
      '[mcp_servers.fine.env]', 'constructor = "a"', 'toString = "b"',
      '[mcp_servers.fine.tools.hasOwnProperty]', 'approval_mode = "approve"'
    ].join('\n'))
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect([...servers.keys()]).toEqual(['fine'])
    expect(servers.get('fine')).toEqual({ command: 'x', env: { constructor: 'a', toString: 'b' }, tools: { hasOwnProperty: { approval_mode: 'approve' } } })
    expect(Object.hasOwn(servers.get('fine')!.env as object, 'constructor')).toBe(true)
  })

  it('finds every string of an entry, where a key or an address would be', () => {
    expect(ownServerStrings({ url: 'u', headers: { A: 'b' }, args: ['c', 1, { d: 'e' }], n: 2 }).sort()).toEqual(['b', 'c', 'e', 'u'])
  })
})
