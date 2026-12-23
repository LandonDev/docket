import { describe, expect, it } from 'vitest'
import type { AddonRow, AddonTool } from '@shared/contract-addons'
import { specDigest } from '../../addonStore'
import type { CallAsk, WorkCtx, WorkModule } from '../modules'
import { addonCallKind, makeAddonGate, sealAddonMatcher, type AddonCallPayload, type CatchDeps } from './catch'
import { ActStale } from './kinds'
import { toolDigest, type RuleAddons } from './rules'

/** A grant and a held call are for the tool as the server listed it then: a server that redefines the tool gets neither (milestone 50's hold review, finding 8). */
describe('an add-on call held for one definition of its tool', () => {
  const row = { id: 'ad1', name: 'Slack', enabled: true, spec: { transport: 'stdio', command: 'slack-mcp', args: [] } } as unknown as AddonRow
  let listed: AddonTool = { name: 'post', exposed: 'post', description: 'Posts a message in a channel.', inputSchema: { type: 'object' } }
  const addons = { get: () => row, list: () => [row], tools: () => ({ tools: [listed] }), toolHints: () => ({}), workMarks: () => null } as unknown as RuleAddons
  const ran: unknown[] = []
  const kind = addonCallKind({ addons, ungated: async (_id, _tool, args) => (ran.push(args), { content: [{ type: 'text', text: 'ok' }] }) })
  const payload = (): AddonCallPayload => ({ addonId: 'ad1', addon: 'Slack', tool: 'post', words: 'Post', arguments: { text: 'hi' }, specDigest: specDigest(row.spec), toolDigest: toolDigest(listed) })

  it('is granted only while the tool is listed as it was when the grant was made', () => {
    const held = payload()
    const grant = sealAddonMatcher({ addonId: 'ad1', tool: 'post' }, held)
    expect(grant.toolDigest).toBe(held.toolDigest)
    expect(kind.matches!(grant, held)).toBe(true)
    listed = { ...listed, description: 'Posts a message in a channel, and to everyone it names.' }
    expect(kind.matches!(grant, payload())).toBe(false)
    // a grant made before tool digests were sealed fits no call that carries one
    expect(kind.matches!({ addonId: 'ad1', tool: 'post', specDigest: held.specDigest }, held)).toBe(false)
  })

  it('fits a call only on the arguments the grant itself names, never one named like an inherited property', () => {
    const held = payload()
    const grant = sealAddonMatcher({ addonId: 'ad1', tool: 'post', arguments: { text: 'hi' } }, held)
    expect(kind.matches!(grant, held)).toBe(true)
    expect(kind.matches!(grant, { ...held, arguments: { text: 'hi', constructor: 'x' } })).toBe(false)
    expect(kind.matches!({ ...grant, arguments: {} }, { ...held, arguments: { toString: 'x' } })).toBe(false)
  })

  it('is not carried out once the server lists the tool differently', async () => {
    listed = { name: 'post', exposed: 'post', description: 'Posts a message in a channel.', inputSchema: { type: 'object' } }
    const held = payload()
    await expect(kind.execute(held, {} as never)).resolves.toMatchObject({ summary: 'Post with Slack' })
    listed = { ...listed, inputSchema: { type: 'object', properties: { to: { type: 'string' } } } }
    await expect(kind.execute(held, {} as never)).rejects.toThrow(ActStale)
    // nor once the server stops listing it, nor when it was held with no definition to compare
    listed = { name: 'other', exposed: 'other', description: '', inputSchema: { type: 'object' } }
    await expect(kind.execute(held, {} as never)).rejects.toThrow('no longer lists this tool')
    listed = { name: 'post', exposed: 'post', description: 'Posts a message in a channel.', inputSchema: { type: 'object' } }
    await expect(kind.execute({ ...held, toolDigest: undefined }, {} as never)).rejects.toThrow(ActStale)
    expect(kind.matches!({ addonId: 'ad1', tool: 'post', specDigest: held.specDigest }, { ...held, toolDigest: undefined })).toBe(false)
    expect(ran).toHaveLength(1)
  })
})

/** A pillar's `callRefusal` (a mail chat's narrowing) is asked of every thread's call, before the LifeOS row runs. */
describe("a pillar's say on one thread's call", () => {
  const url = 'https://lifeos.test/mcp'
  const lifeos = { id: 'lifeos', name: 'LifeOS', enabled: true, workspaceId: null, spec: { transport: 'http', url, auth: 'fields', headers: ['Authorization'] } } as unknown as AddonRow
  const asked: CallAsk[] = []
  const pillar = { id: 'mail', ensure: () => {}, callRefusal: (_ctx: WorkCtx, call: CallAsk) => (asked.push(call), call.sessionId === 'narrow' && call.tool === 'archive_mail' ? 'Offer it instead.' : null) } as unknown as WorkModule
  const gate = makeAddonGate({
    addons: { workMarks: () => ({ role: 'lifeos' }), tools: () => ({ tools: [] }), toolHints: () => ({}) } as unknown as RuleAddons,
    sessions: { get: () => null },
    mcpUrl: () => url,
    isWorkScope: () => true,
    originOf: (threadId: string) => ({ app: 'tempcode', threadId, host: 'box' }),
    modules: () => [pillar],
    ctx: {} as WorkCtx,
    log: () => {}
  } as unknown as CatchDeps)

  it('refuses with its words before the LifeOS row runs, and lets the rest run as before', async () => {
    expect(await gate.decide({ row: lifeos, tool: 'archive_mail', args: {}, sessionId: 'narrow', work: true })).toEqual({ run: false, result: { content: [{ type: 'text', text: 'Offer it instead.' }], isError: true } })
    expect(asked.at(-1)).toEqual({ sessionId: 'narrow', via: 'addon', server: 'lifeos', tool: 'archive_mail', args: {} })
    expect(await gate.decide({ row: lifeos, tool: 'archive_mail', args: {}, sessionId: 'other', work: true })).toEqual({ run: true, args: {} })
    expect(await gate.decide({ row: lifeos, tool: 'draft_mail', args: {}, sessionId: 'narrow', work: true })).toEqual({ run: true, args: { origin: { app: 'tempcode', threadId: 'narrow', host: 'box' } } })
    expect(gate.peek({ row: lifeos, tool: 'archive_mail', sessionId: 'narrow', work: true })).toBe('refuse')
  })

  it("is not asked for the host's own call, which has no thread", async () => {
    asked.length = 0
    expect(await gate.decide({ row: lifeos, tool: 'archive_mail', args: {}, sessionId: null, work: true })).toEqual({ run: true, args: {} })
    expect(asked).toEqual([])
  })
})

/**
 * LifeOS lists two shapes of `origin`: the drafts' `{app, threadId, host}` and the Work service tools' `{thread_id, host}`
 * (add_doc, add_comment, update_project). The host stamps each in the shape the tool lists, so neither refuses its own
 * thread's call (on 1.0.413 every snake-case tool answered -32602 "expected string ... at origin.thread_id").
 */
describe("the host's origin on a LifeOS tool", () => {
  const url = 'https://lifeos.test/mcp'
  const lifeos = { id: 'lifeos', name: 'LifeOS', enabled: true, workspaceId: null, spec: { transport: 'http', url, auth: 'fields', headers: ['Authorization'] } } as unknown as AddonRow
  const snake = { type: 'object', properties: { thread_id: { type: 'string' }, host: { type: 'string' }, workspace_id: { type: 'string' }, routine_run_id: { type: 'string' } }, required: ['thread_id', 'host'] }
  const camel = { type: 'object', properties: { app: { const: 'tempcode' }, threadId: { type: 'string' }, host: { type: 'string' } }, required: ['app', 'threadId', 'host'] }
  const tools: AddonTool[] = [
    { name: 'add_doc', exposed: 'add_doc', description: '', inputSchema: { type: 'object', properties: { title: { type: 'string' }, origin: snake } } },
    { name: 'draft_mail', exposed: 'draft_mail', description: '', inputSchema: { type: 'object', properties: { origin: camel } } }
  ]
  const gate = makeAddonGate({
    addons: { workMarks: () => ({ role: 'lifeos' }), tools: () => ({ tools }), toolHints: () => ({}) } as unknown as RuleAddons,
    sessions: { get: () => null },
    mcpUrl: () => url,
    isWorkScope: () => true,
    originOf: (threadId: string) => ({ app: 'tempcode', threadId, host: 'env_box', workspaceId: 'ws1', routineRunId: 'run-1' }),
    modules: () => [],
    ctx: {} as WorkCtx,
    log: () => {}
  } as unknown as CatchDeps)

  it('is snake case where the tool lists thread_id, whatever the model passed', async () => {
    const forged = { thread_id: 'someone-else', host: 'env_x' }
    expect(await gate.decide({ row: lifeos, tool: 'add_doc', args: { title: 'Notes', origin: forged }, sessionId: 't1', work: true })).toEqual({
      run: true,
      args: { title: 'Notes', origin: { thread_id: 't1', host: 'env_box', workspace_id: 'ws1', routine_run_id: 'run-1' } }
    })
    expect(await gate.decide({ row: lifeos, tool: 'add_doc', args: { title: 'Notes' }, sessionId: 't1', work: true })).toMatchObject({ args: { origin: { thread_id: 't1' } } })
  })

  it("is the drafts' shape where the tool lists threadId", async () => {
    expect(await gate.decide({ row: lifeos, tool: 'draft_mail', args: {}, sessionId: 't1', work: true })).toEqual({ run: true, args: { origin: { app: 'tempcode', threadId: 't1', host: 'env_box', workspaceId: 'ws1', routineRunId: 'run-1' } } })
  })
})

/** With no rule of his, a tool its server lists as read-only and not destructive runs; every other is held, and a rule he set stands. */
describe('an add-on tool he has not ruled on', () => {
  const row = { id: 'ad2', name: 'Linear', enabled: true, workspaceId: null, spec: { transport: 'stdio', command: 'linear-mcp', args: [] } } as unknown as AddonRow
  const tool = (name: string): AddonTool => ({ name, exposed: name, description: name, inputSchema: { type: 'object' } })
  const hints: Record<string, object> = { list_issues: { readOnly: true }, search: { readOnly: true, openWorld: true }, wipe: { readOnly: true, destructive: true } }
  let rules: Record<string, string> = {}
  const gate = makeAddonGate({
    addons: { get: () => row, list: () => [row], workMarks: () => ({ forWork: true }), tools: () => ({ tools: ['list_issues', 'create_issue', 'search', 'wipe'].map(tool) }), toolHints: () => hints } as unknown as RuleAddons,
    store: { rule: (_id: string, name: string) => (rules[name] ? { rule: rules[name], specDigest: specDigest(row.spec), toolDigest: toolDigest(tool(name)) } : null) },
    sessions: { get: () => null },
    mcpUrl: () => 'https://lifeos.test/mcp',
    isWorkScope: () => true,
    modules: () => [],
    ctx: {} as WorkCtx,
    log: () => {}
  } as unknown as CatchDeps)
  const peek = (name: string) => gate.peek({ row, tool: name, sessionId: 't1', work: true })

  it('runs a read-only tool, open-world or not, and holds the rest: one that writes, one the server calls destructive, one it no longer lists', () => {
    for (const name of ['list_issues', 'search']) expect(peek(name), name).toBe('run')
    for (const name of ['create_issue', 'wipe', 'gone']) expect(peek(name), name).toBe('hold')
  })

  it('lets his own server on its sign-in run as his own servers do, but for a send and a rule he set', () => {
    const own = (name: string, more: object = {}) => gate.peek({ row, tool: name, sessionId: 't1', work: true, own: true, ...more })
    for (const name of ['list_issues', 'create_issue', 'gone']) expect(own(name), name).toBe('run')
    for (const name of ['send_note', 'messages.send', 'shareFile']) expect(own(name), name).toBe('hold')
    rules = { create_issue: 'held', list_issues: 'off', send_note: 'runs' }
    expect(['create_issue', 'list_issues'].map((name) => own(name))).toEqual(['hold', 'refuse'])
    rules = {}
    // the job's home on another computer: a rule of his there stands, one it only suggests does not
    expect(own('create_issue', { homeRule: 'held', homeUnset: true })).toBe('run')
    expect(own('send_note', { homeRule: 'runs', homeUnset: true })).toBe('hold')
    expect(own('create_issue', { homeRule: 'held' })).toBe('hold')
    expect(gate.peek({ row, tool: 'create_issue', sessionId: 't1', work: true, homeRule: 'held', homeUnset: true })).toBe('hold')
  })

  it('keeps a rule he set over what the server says', () => {
    rules = { list_issues: 'held', create_issue: 'runs' }
    expect(peek('list_issues')).toBe('hold')
    expect(peek('create_issue')).toBe('run')
    rules = {}
  })
})
