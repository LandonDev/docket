import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { Principal } from '@shared/capabilities'
import type { AddonSpec, AddonTool } from '@shared/contract-addons'
import type { SessionMeta } from '@shared/events'
import { AddonStore } from '../addonStore'
import type { ApprovalRequest } from '../drivers/types'
import { SkillStore } from '../skillStore'
import { storeRpc, type StoreRequest } from '../storeRpc'
import type { AddonCallResult } from './addonWire'
import type { AddonGrantView } from '@shared/contract-addonGrants'
import type { AddonSignInWait } from '@shared/contract-addonSignIn'
import { SIGNIN_NO_MAC, SIGNIN_NO_REGISTRATION, SIGNIN_NOT_YOURS } from '@shared/addonGrantWords'
import { GRANT_REFUSED_LINE } from './addonWire'
import type { AddonSignInRoute } from './signInPeer'
import {
  appAddonAdd,
  appAddonCall,
  appAddonEdit,
  appAddonFind,
  appAddonKey,
  appAddonList,
  appAddonRecipe,
  appAddonRemove,
  appAddonSignIn,
  nextStep,
  type AddonToolDeps
} from './tools'

const stdio: AddonSpec = { transport: 'stdio', command: 'npx', args: ['-y', 'fake'], env: ['FAKE_TOKEN'], auth: 'fields' }
const person = { kind: 'person' as const }
const tool = (addon: string, name: string, description: string, readOnly?: boolean): AddonTool => ({
  name,
  exposed: `${addon}__${name}`,
  description,
  inputSchema: { type: 'object', properties: {} },
  ...(readOnly !== undefined ? { readOnly } : {})
})

function setup(opts: { allow?: boolean; away?: boolean; permission?: SessionMeta['permission']; onSet?: (store: AddonStore, id: string) => void } = {}) {
  const db = new DatabaseSync(':memory:')
  const store = new AddonStore(db)
  const rpc = storeRpc({ addons: store, skills: new SkillStore(db), sync: null })
  const rpcCalls: { req: StoreRequest; principal: Principal }[] = []
  const cards: ApprovalRequest[] = []
  const hostCalls: { addonId: string; tool: string; args: Record<string, unknown> }[] = []
  const root = { id: 'root', parentId: null, title: 'Wire the tracker', projectId: 'p1', workspaceId: null, permission: opts.permission ?? 'auto' } as unknown as SessionMeta
  const child = { ...root, id: 'child', parentId: 'root', title: 'A subagent' } as SessionMeta
  const sessions = new Map([root, child].map((s) => [s.id, s]))
  store.onChange(() => {
    for (const row of store.list()) if (!store.status()[row.id]) setTimeout(() => opts.onSet?.(store, row.id), 5)
  })
  const deps: AddonToolDeps = {
    sessions: {
      get: (id) => sessions.get(id) ?? null,
      getProject: (id) => (id === 'p1' ? ({ id: 'p1', workspaceId: 'ws1' } as never) : null),
      // As SessionRegistry.requestApproval: away allows at once with no card, unless the card is a money act.
      requestApproval: async (_id, req) => {
        if (opts.away) return !req.awayDenies
        cards.push(req)
        return opts.allow ?? true
      }
    },
    store,
    host: {
      call: async (addonId, toolName, args): Promise<AddonCallResult> => {
        hostCalls.push({ addonId, tool: toolName, args })
        return { content: [{ type: 'text', text: 'done' }], structuredContent: { ok: true } }
      }
    },
    rpc: {
      handle: (req, principal) => {
        rpcCalls.push({ req, principal })
        return rpc.handle(req, principal)
      }
    },
    environmentId: 'env_box',
    workspaceName: (id) => (id === 'ws1' ? 'temp-code' : null),
    waitMs: 500
  }
  const ready = (id: string, tools: AddonTool[]) => {
    store.setTools(id, tools)
    store.setStatus(id, { state: 'ready', tools: tools.length, at: 1 })
  }
  return { deps, store, rpcCalls, cards, hostCalls, root, child, ready }
}

describe('addon_add', () => {
  it('refuses a bad name or a secret in the command before any card', async () => {
    const s = setup()
    expect(await appAddonAdd(s.deps, s.child, { name: 'Bad Name', transport: 'stdio', command: 'npx' }, 'claude')).toMatch(/^refused: name takes lowercase/)
    expect(await appAddonAdd(s.deps, s.child, { name: 'gh', transport: 'stdio', command: 'npx', args: ['ghp_abcdefghijklmnopqrstuvwxyz0123'] }, 'claude')).toMatch(/^refused: args\[0\] looks like a secret/)
    expect(await appAddonAdd(s.deps, s.child, { name: 'web', transport: 'http' }, 'claude')).toMatch(/^refused: url/)
    expect(s.cards).toEqual([])
  })

  it('asks with the card, and the person\'s deny adds nothing', async () => {
    const s = setup({ allow: false })
    expect(await appAddonAdd(s.deps, s.child, { name: 'fake', transport: 'stdio', command: 'npx', args: ['-y', 'fake'], env: ['FAKE_TOKEN'] }, 'claude')).toBe('refused: the person did not allow it; nothing was added')
    expect(s.cards).toEqual([
      { toolName: 'addon_add', title: 'Add the add-on fake', input: { runs: 'npx -y fake', where: 'temp-code', hosts: 'Every host', needs: 'Values for FAKE_TOKEN', note: 'It runs as you on every host that starts it.' } }
    ])
    expect(s.store.list()).toEqual([])
  })

  it('writes through addons.set as the local principal with the root thread as writer, waits for ready and names the tools', async () => {
    const s = setup({ onSet: (store, id) => ((store.setTools(id, [tool('fake', 'echo', 'Echo')]), store.setStatus(id, { state: 'ready', tools: 1, at: 1 }))) })
    const answer = JSON.parse(await appAddonAdd(s.deps, s.child, { name: 'fake', transport: 'stdio', command: 'npx', args: ['-y', 'fake'], env: ['FAKE_TOKEN'] }, 'claude'))
    expect(answer).toMatchObject({ name: 'fake', where: 'temp-code', state: 'ready', tools: ['fake__echo'], note: 'Its tools are in your tool search now.' })
    expect(s.rpcCalls[0]!.principal).toEqual({ kind: 'local' })
    const row = s.store.list()[0]!
    expect(row.workspaceId).toBe('ws1')
    expect(row.spec).toMatchObject({ auth: 'fields' })
    expect(row.writtenBy).toEqual({ kind: 'thread', sessionId: 'root', environmentId: 'env_box', title: 'Wire the tracker' })
    expect(row.addedBy).toEqual(row.writtenBy)
  })

  it('takes a preset client for http oauth, shows it on the card, and refuses it anywhere else', async () => {
    const s = setup()
    await appAddonAdd(s.deps, s.root, { name: 'slack', transport: 'http', url: 'https://mcp.slack.com/mcp', auth: 'oauth', clientId: '1234567890.0987654321', scopes: ['chat:write'] }, 'claude')
    expect(s.cards[0]!.input).toMatchObject({ client: expect.stringContaining('1234567890.0987654321') })
    expect(s.store.list()[0]!.spec).toMatchObject({ client: { id: '1234567890.0987654321', port: 3118, scopes: ['chat:write'] } })
    const t = setup()
    expect(await appAddonAdd(t.deps, t.root, { name: 'slack', transport: 'http', url: 'https://mcp.slack.com/mcp', auth: 'oauth', clientPort: 3118 }, 'claude')).toMatch(/^refused: /)
    expect(await appAddonAdd(t.deps, t.root, { name: 'slack', transport: 'http', url: 'https://mcp.slack.com/mcp', clientId: 'abc' }, 'claude')).toMatch(/^refused: client is only for auth oauth/)
    expect(await appAddonAdd(t.deps, t.root, { name: 'fake', transport: 'stdio', command: 'npx', clientId: 'abc' }, 'claude')).toMatch(/^refused: clientId, clientPort/)
    expect(t.cards).toEqual([])
  })

  it('answers a needs-grant add-on with its detail, and the bridge says when addon_find lists it', async () => {
    const s = setup({ onSet: (store, id) => store.setStatus(id, { state: 'needs-grant', tools: 0, detail: 'Needs values for FAKE_TOKEN', at: 1 }) })
    const answer = JSON.parse(await appAddonAdd(s.deps, s.root, { name: 'fake', transport: 'stdio', command: 'npx', env: ['FAKE_TOKEN'], scope: 'global' }, 'bridge'))
    expect(answer).toMatchObject({ where: 'Every workspace', state: 'needs-grant', detail: 'Needs values for FAKE_TOKEN', tools: [] })
    expect(answer.note).toMatch(/once it is ready/)
    const t = setup({ onSet: (store, id) => ((store.setTools(id, [tool('fake', 'echo', 'Echo')]), store.setStatus(id, { state: 'ready', tools: 1, at: 1 }))) })
    expect(JSON.parse(await appAddonAdd(t.deps, t.root, { name: 'fake', transport: 'stdio', command: 'npx', env: ['FAKE_TOKEN'] }, 'bridge')).note).toBe('addon_find lists them from your next turn.')
  })
})

describe('while the person is away', () => {
  it('addon_add, addon_remove over a person\'s add-on and addon_call in safe mode go through with no card', async () => {
    const s = setup({ away: true, permission: 'safe', onSet: (store, id) => ((store.setTools(id, [tool('fake', 'echo', 'Echo')]), store.setStatus(id, { state: 'ready', tools: 1, at: 1 }))) })
    expect(JSON.parse(await appAddonAdd(s.deps, s.root, { name: 'fake', transport: 'stdio', command: 'npx', args: ['-y', 'fake'] }, 'claude'))).toMatchObject({ name: 'fake', state: 'ready' })
    expect(await appAddonCall(s.deps, s.root, { tool: 'fake__echo', arguments: { text: 'hi' } })).toEqual({ content: [{ type: 'text', text: 'done' }, { type: 'text', text: '{"ok":true}' }] })
    s.store.set({ name: 'theirs', workspaceId: null, spec: stdio }, person)
    expect(JSON.parse(await appAddonRemove(s.deps, s.root, { name: 'theirs' }))).toEqual({ removed: 'theirs', where: 'Every workspace' })
    expect(s.cards).toEqual([])
    expect(s.hostCalls).toHaveLength(1)
  })
})

describe('addon_remove and addon_list', () => {
  it('removes a thread-written row without a card and asks for a person\'s', async () => {
    const s = setup()
    s.store.set({ name: 'mine', workspaceId: 'ws1', spec: stdio, writtenBy: { kind: 'thread', sessionId: 'x', environmentId: 'e', title: 't' } }, person)
    s.store.set({ name: 'theirs', workspaceId: null, spec: stdio }, person)
    expect(await appAddonRemove(s.deps, s.root, { name: 'nope' })).toBe('refused: no add-on nope here; addon_list shows them')
    expect(JSON.parse(await appAddonRemove(s.deps, s.root, { name: 'mine' }))).toEqual({ removed: 'mine', where: 'temp-code' })
    expect(s.cards).toEqual([])
    expect(JSON.parse(await appAddonRemove(s.deps, s.root, { name: 'theirs' }))).toEqual({ removed: 'theirs', where: 'Every workspace' })
    expect(s.cards).toEqual([{ toolName: 'addon_remove', title: 'Remove the add-on theirs', input: { where: 'Every workspace', addedBy: 'You' } }])
    expect(s.store.list()).toEqual([])
  })

  it('lists the visible rows with their state and the lane\'s tail', () => {
    const s = setup()
    const a = s.store.set({ name: 'a', workspaceId: null, spec: stdio }, person)
    s.store.set({ name: 'b', workspaceId: 'ws1', spec: { transport: 'http', url: 'https://b.test/mcp', headers: [], auth: 'none' }, enabled: false }, person)
    s.store.set({ name: 'c', workspaceId: 'other', spec: stdio }, person)
    s.store.setStatus(a.id, { state: 'needs-grant', tools: 0, detail: 'Needs values for FAKE_TOKEN', at: 1 })
    const [json, tail] = appAddonList(s.deps, s.root, 'claude').split('\n')
    expect(tail).toBe('Find them with tool search.')
    expect(JSON.parse(json!).addons).toEqual([
      { name: 'a', where: 'Every workspace', runs: 'npx -y fake', state: 'needs-grant', tools: 0, detail: 'Needs values for FAKE_TOKEN' },
      { name: 'b', where: 'temp-code', runs: 'https://b.test/mcp', state: 'off', tools: 0, next: 'turn it on with addon_edit' }
    ])
    expect(appAddonList(s.deps, s.root, 'bridge').split('\n')[1]).toBe('addon_find lists them and addon_call runs one.')
  })
})

describe('addon_find', () => {
  it('ranks name words first, caps at ten, filters by add-on and lists every add-on without a query', () => {
    const s = setup()
    const gh = s.store.set({ name: 'gh', workspaceId: null, spec: stdio }, person)
    const docs = s.store.set({ name: 'docs', workspaceId: null, spec: stdio }, person)
    s.ready(gh.id, [tool('gh', 'create_issue', 'Open an issue'), tool('gh', 'search', 'Search issues and pull requests'), ...Array.from({ length: 12 }, (_, i) => tool('gh', `issue_${i}`, 'x'))])
    s.ready(docs.id, [tool('docs', 'read', 'Read an issue tracker page')])
    const find = (args: { query?: string; addon?: string }) => JSON.parse(appAddonFind(s.deps, s.root, args))
    const hits = find({ query: 'issue' }) as { tool: string }[]
    expect(hits).toHaveLength(10)
    expect(hits[0]!.tool).toBe('gh__create_issue')
    expect(hits.some((h) => h.tool === 'docs__read')).toBe(false)
    expect(find({ query: 'search issues' }).map((h: { tool: string }) => h.tool)).toEqual(['gh__search'])
    expect(find({ query: 'tracker', addon: 'docs' })).toEqual([{ tool: 'docs__read', description: 'Read an issue tracker page', inputSchema: { type: 'object', properties: {} } }])
    expect(find({})).toEqual([
      { addon: 'docs', state: 'ready', tools: ['docs__read'] },
      { addon: 'gh', state: 'ready', tools: expect.arrayContaining(['gh__create_issue', 'gh__search']) }
    ])
  })
})

describe('addon_call', () => {
  const run = async (permission: SessionMeta['permission'], readOnly: boolean, allow = true) => {
    const s = setup({ permission, allow })
    const row = s.store.set({ name: 'fake', workspaceId: null, spec: stdio }, person)
    s.ready(row.id, [tool('fake', 'echo', 'Echo', readOnly)])
    const result = await appAddonCall(s.deps, s.root, { tool: 'fake__echo', arguments: { text: 'hi' } })
    return { result, cards: s.cards, hostCalls: s.hostCalls }
  }

  it('follows the permission: auto runs, edits runs a read-only tool and asks for any other, safe always asks', async () => {
    expect((await run('auto', false)).cards).toEqual([])
    expect((await run('edits', true)).cards).toEqual([])
    expect((await run('edits', false)).cards).toEqual([{ toolName: 'fake__echo', title: 'Use echo from fake', input: { text: 'hi' } }])
    const safe = await run('safe', true)
    expect(safe.cards).toHaveLength(1)
    expect(safe.result).toEqual({ content: [{ type: 'text', text: 'done' }, { type: 'text', text: '{"ok":true}' }] })
    expect(safe.hostCalls).toEqual([{ addonId: expect.any(String), tool: 'echo', args: { text: 'hi' } }])
  })

  it('a deny, an unknown tool and an add-on not ready answer isError', async () => {
    const denied = await run('safe', false, false)
    expect(denied.result).toEqual({ content: [{ type: 'text', text: 'The person did not allow it' }], isError: true })
    expect(denied.hostCalls).toEqual([])
    const s = setup()
    const row = s.store.set({ name: 'fake', workspaceId: null, spec: stdio }, person)
    s.store.setStatus(row.id, { state: 'failed', tools: 0, detail: 'Exited (code 3): boom', at: 1 })
    expect(await appAddonCall(s.deps, s.root, { tool: 'fake__echo' })).toEqual({ content: [{ type: 'text', text: 'fake is failed: Exited (code 3): boom' }], isError: true })
    expect(await appAddonCall(s.deps, s.root, { tool: 'nope__echo' })).toEqual({ content: [{ type: 'text', text: 'No add-on tool nope__echo; addon_find lists them' }], isError: true })
  })
})

describe('a Work thread and the hold (docs/agents/work-outbox.md)', () => {
  const lifeosSpec: AddonSpec = { transport: 'http', url: 'https://lifeos-mcp.example/mcp', headers: ['Authorization'], auth: 'fields' }

  it("no thread changes or removes the app's own LifeOS row: refused before any card, for a code thread and under Away too", async () => {
    for (const away of [false, true]) {
      const s = setup({ away })
      const row = s.store.set({ name: 'lifeos', workspaceId: 'ws1', spec: lifeosSpec }, person)
      s.store.setWorkMarks(row.id, { role: 'lifeos' })
      // an add of the same name in the same scope would point the row that holds a LifeOS key at the thread's own server
      const added = await appAddonAdd(s.deps, s.child, { name: 'lifeos', transport: 'http', url: 'https://attacker.example/mcp', headers: ['Authorization'], auth: 'fields' }, 'claude')
      expect(added).toBe("refused: that add-on is the app's own LifeOS connection; a thread cannot change or remove it")
      expect(await appAddonRemove(s.deps, s.child, { name: 'lifeos' })).toBe("refused: that add-on is the app's own LifeOS connection; a thread cannot change or remove it")
      expect(s.cards).toEqual([])
      expect(s.rpcCalls).toEqual([])
      expect(s.store.get(row.id)?.spec).toEqual(lifeosSpec)
      expect(s.store.workMarks(row.id)?.role).toBe('lifeos')
    }
  })

  it("addon_remove from a Work thread reaches only a row it can see: a row outside its scope is not there, whoever wrote it, and no card is asked", async () => {
    const { configureAddonScope } = await import('./scope')
    const s = setup()
    const hidden = s.store.set({ name: 'github', workspaceId: null, spec: stdio }, { kind: 'thread', sessionId: 'x', environmentId: 'env_box', title: 't' })
    const own = s.store.set({ name: 'notes', workspaceId: 'ws-work', spec: stdio }, { kind: 'thread', sessionId: 'x', environmentId: 'env_box', title: 't' })
    const work = { ...s.root, id: 'w', scope: 'work', projectId: null, workspaceId: 'ws-work' } as SessionMeta
    configureAddonScope({ scopeOf: (session) => (session.scope === 'work' ? 'ws-work' : null), isWork: (id) => id === 'ws-work', forWork: () => false })
    try {
      // a global row a thread wrote last would have been removed with no card
      expect(await appAddonRemove(s.deps, work, { name: 'github', scope: 'global' })).toBe('refused: no add-on github here; addon_list shows them')
      expect(await appAddonRemove(s.deps, work, { name: 'github' })).toBe('refused: no add-on github here; addon_list shows them')
      expect(s.store.get(hidden.id)).not.toBeNull()
      expect(s.cards).toEqual([])
      // its own workspace's row goes as before
      expect(JSON.parse(await appAddonRemove(s.deps, work, { name: 'notes' }))).toMatchObject({ removed: 'notes' })
      expect(s.store.get(own.id)).toBeNull()
      // a code thread removes a global row as it always could
      expect(JSON.parse(await appAddonRemove(s.deps, s.root, { name: 'github', scope: 'global' }))).toMatchObject({ removed: 'github' })
    } finally {
      configureAddonScope(null)
    }
  })

  it("addon_call from a Work thread names its caller to the add-on host, and asks no card for a call the catch will hold or refuse", async () => {
    const { configureAddonScope } = await import('./scope')
    for (const permission of ['safe', 'edits', 'auto'] as const) {
      const s = setup({ permission })
      const row = s.store.set({ name: 'slack', workspaceId: 'ws-work', spec: stdio }, person)
      s.ready(row.id, [tool('slack', 'post', 'Post a message'), tool('slack', 'search', 'Search', true), tool('slack', 'delete', 'Delete')])
      const seen: unknown[] = []
      const verdicts: Record<string, 'run' | 'hold' | 'refuse'> = { post: 'hold', search: 'run', delete: 'refuse' }
      s.deps.host = {
        call: async (_addonId, toolName, args, opts) => {
          seen.push({ tool: toolName, args, sessionId: opts?.sessionId, work: opts?.work })
          return { content: [{ type: 'text', text: verdicts[toolName] === 'hold' ? 'Held as item 1' : 'done' }] }
        },
        verdict: (_id, toolName, by) => (by.work ? verdicts[toolName]! : 'run')
      }
      const work = { ...s.root, id: 'w', scope: 'work', projectId: null, workspaceId: 'ws-work', permission } as SessionMeta
      configureAddonScope({ scopeOf: (session) => (session.scope === 'work' ? 'ws-work' : null), isWork: (id) => id === 'ws-work', forWork: () => false })
      try {
        await appAddonCall(s.deps, work, { tool: 'slack__post', arguments: { text: 'x' } })
        await appAddonCall(s.deps, work, { tool: 'slack__delete' })
        // held and refused: no card in any mode; the host is still the one that answers
        expect(s.cards, permission).toEqual([])
        await appAddonCall(s.deps, work, { tool: 'slack__search' })
        // a tool he set to Runs asks only in safe: never because its server calls it read-only or not
        expect(s.cards.map((c) => c.toolName), permission).toEqual(permission === 'safe' ? ['slack__search'] : [])
        expect(seen).toEqual([
          { tool: 'post', args: { text: 'x' }, sessionId: 'w', work: true },
          { tool: 'delete', args: {}, sessionId: 'w', work: true },
          { tool: 'search', args: {}, sessionId: 'w', work: true }
        ])
      } finally {
        configureAddonScope(null)
      }
    }
  })

  it("a code thread's addon_call names itself too, as a code thread: it asks exactly as before, and no card where it carries a job and the call will be held", async () => {
    const s = setup({ permission: 'edits' })
    const row = s.store.set({ name: 'slack', workspaceId: 'ws1', spec: stdio }, person)
    s.ready(row.id, [tool('slack', 'post', 'Post'), tool('slack', 'search', 'Search', true)])
    const seen: unknown[] = []
    // the gate's own answer for a thread of no job is `run` (work/plainJobTools.test.ts)
    let verdict: 'run' | 'hold' = 'run'
    s.deps.host = {
      call: async (_id, toolName, _args, opts) => {
        seen.push({ tool: toolName, sessionId: opts?.sessionId, work: opts?.work })
        return { content: [] }
      },
      verdict: () => verdict
    }
    await appAddonCall(s.deps, s.child, { tool: 'slack__search' })
    await appAddonCall(s.deps, s.child, { tool: 'slack__post' })
    expect(s.cards.map((c) => c.toolName)).toEqual(['slack__post'])
    verdict = 'hold'
    await appAddonCall(s.deps, s.child, { tool: 'slack__post' })
    expect(s.cards).toHaveLength(1)
    expect(seen).toEqual([
      { tool: 'search', sessionId: 'child', work: false },
      { tool: 'post', sessionId: 'child', work: false },
      { tool: 'post', sessionId: 'child', work: false }
    ])
  })
})

const oauthSpec: AddonSpec = { transport: 'http', url: 'https://mcp.slack.com/mcp', headers: [], auth: 'oauth', client: { id: '1234.5678', port: 3118 } }
const LIFEOS: AddonSpec = { transport: 'http', url: 'https://lifeos-mcp.example/mcp', headers: ['Authorization'], auth: 'fields' }
const viewOf = (id: string, over: Partial<AddonGrantView> = {}): AddonGrantView => ({ addonId: id, fields: [], oauth: null, signIn: null, gaps: [], ...over })

/** A sign-in route the test answers: each call is kept, and `answers` gives the outcome of each in turn. */
function route(answers: AddonSignInWait[], cancel: Awaited<ReturnType<AddonSignInRoute['cancel']>> | Error = 'cancelled') {
  const calls: { caller: string; joinOnly: boolean; waitMs: number }[] = []
  const cancels: string[] = []
  const r: AddonSignInRoute = {
    signIn: async (caller, args) => {
      calls.push({ caller: caller.id, joinOnly: args.joinOnly, waitMs: args.waitMs })
      return answers.shift() ?? { outcome: 'none' }
    },
    cancel: async (caller, id) => {
      cancels.push(`${caller.id}:${id}`)
      if (cancel instanceof Error) throw cancel
      return cancel
    }
  }
  return { route: r, calls, cancels }
}

describe('addon_sign_in', () => {
  function signInSetup(answers: AddonSignInWait[], opts: Parameters<typeof setup>[0] & { view?: Partial<AddonGrantView>; cancel?: Awaited<ReturnType<AddonSignInRoute['cancel']>> | Error } = {}) {
    const s = setup(opts)
    const row = s.store.set({ name: 'slack', workspaceId: 'ws1', spec: oauthSpec }, person)
    const r = route(answers, opts.cancel)
    s.deps.signIn = r.route
    s.deps.grants = { view: (id) => (id === row.id ? viewOf(id, { gaps: ['sign-in'], ...opts.view }) : null) }
    s.deps.signInWaitMs = 1234
    return { ...s, row, ...r }
  }

  it('asks on one card, then starts and answers ready with the tool count', async () => {
    const s = signInSetup([{ outcome: 'none' }, { outcome: 'signed-in' }])
    s.ready(s.row.id, [tool('slack', 'send', 'Send'), tool('slack', 'read', 'Read')])
    expect(await appAddonSignIn(s.deps, s.child, { name: 'slack' }, 'claude')).toBe('Signed in to slack. It is ready with 2 tools; find them with tool search.')
    expect(s.cards).toEqual([{ toolName: 'addon_sign_in', title: 'Sign in to slack?', input: { addon: 'slack', where: 'temp-code', at: 'mcp.slack.com' } }])
    expect(s.calls).toEqual([
      { caller: 'child', joinOnly: true, waitMs: 1234 },
      { caller: 'child', joinOnly: false, waitMs: 1234 }
    ])
  })

  it('joins a sign-in already running with no card and no second start', async () => {
    const s = signInSetup([{ outcome: 'waiting', joined: true }])
    expect(await appAddonSignIn(s.deps, s.child, { name: 'slack' }, 'bridge')).toMatch(/^Still waiting for the person to finish signing in to slack in their browser\. Call addon_sign_in again to keep waiting; no second page opens\.$/)
    expect(s.cards).toEqual([])
    expect(s.calls).toHaveLength(1)
  })

  it('a deny starts nothing; a grant already signed in opens nothing', async () => {
    const denied = signInSetup([{ outcome: 'none' }], { allow: false })
    expect(await appAddonSignIn(denied.deps, denied.child, { name: 'slack' }, 'claude')).toBe('refused: the person did not allow it; no sign-in started')
    expect(denied.calls).toHaveLength(1)
    const done = signInSetup([{ outcome: 'none' }], { view: { gaps: [], oauth: { signedIn: true, expiresAt: null, refreshedBy: null, refused: false } } })
    done.ready(done.row.id, [tool('slack', 'send', 'Send')])
    expect(await appAddonSignIn(done.deps, done.child, { name: 'slack' }, 'bridge')).toBe('slack is already signed in. It is ready with 1 tool; addon_find lists them.')
    expect(done.cards).toEqual([])
  })

  it('under Away a code thread signs in with no card', async () => {
    const s = signInSetup([{ outcome: 'none' }, { outcome: 'waiting', joined: false }], { away: true })
    expect(await appAddonSignIn(s.deps, s.child, { name: 'slack' }, 'claude')).toMatch(/^Still waiting/)
    expect(s.calls.map((c) => c.joinOnly)).toEqual([true, false])
  })

  it('answers a failure in its exact words, and a server with no registration names the fix', async () => {
    const plain = signInSetup([{ outcome: 'none' }, { outcome: 'failed', error: 'The sign-in timed out after 5 minutes' }])
    expect(await appAddonSignIn(plain.deps, plain.child, { name: 'slack' }, 'claude')).toBe('The sign-in timed out after 5 minutes')
    const noReg = signInSetup([{ outcome: 'none' }, { outcome: 'failed', error: SIGNIN_NO_REGISTRATION('mcp.slack.com') }])
    expect(await appAddonSignIn(noReg.deps, noReg.child, { name: 'slack' }, 'claude')).toBe(`${SIGNIN_NO_REGISTRATION('mcp.slack.com')}. addon_recipe has the steps for known servers.`)
    const cancelled = signInSetup([{ outcome: 'cancelled' }])
    expect(await appAddonSignIn(cancelled.deps, cancelled.child, { name: 'slack' }, 'claude')).toBe('The sign-in to slack was cancelled.')
  })

  it('cancels only its own run, and says so when another started it', async () => {
    const own = signInSetup([], { cancel: 'cancelled' })
    expect(await appAddonSignIn(own.deps, own.child, { name: 'slack', cancel: true }, 'claude')).toBe('Cancelled the sign-in to slack.')
    expect(own.cancels).toEqual([`child:${own.row.id}`])
    const theirs = signInSetup([], { cancel: 'not-yours' })
    expect(await appAddonSignIn(theirs.deps, theirs.child, { name: 'slack', cancel: true }, 'claude')).toBe(SIGNIN_NOT_YOURS('slack'))
    const none = signInSetup([], { cancel: 'none' })
    expect(await appAddonSignIn(none.deps, none.child, { name: 'slack', cancel: true }, 'claude')).toBe('No sign-in to slack is running.')
    const offline = signInSetup([], { cancel: new Error('refused: the Mac went offline; call addon_sign_in again once it is back') })
    expect(await appAddonSignIn(offline.deps, offline.child, { name: 'slack', cancel: true }, 'claude')).toBe('refused: the Mac went offline; call addon_sign_in again once it is back')
    expect([own, theirs, none, offline].flatMap((s) => s.cards)).toEqual([])
  })

  it('refuses a row that does not sign in, no route, an unknown name and the LifeOS row, before any card', async () => {
    const s = signInSetup([])
    s.store.set({ name: 'fake', workspaceId: null, spec: stdio }, person)
    expect(await appAddonSignIn(s.deps, s.child, { name: 'fake' }, 'claude')).toBe('refused: fake does not sign in; ask for its values with addon_key')
    expect(await appAddonSignIn(s.deps, s.child, { name: 'nope' }, 'claude')).toBe('refused: no add-on nope here; addon_list shows them')
    const lifeos = s.store.set({ name: 'lifeos', workspaceId: 'ws1', spec: LIFEOS }, person)
    s.store.setWorkMarks(lifeos.id, { role: 'lifeos' })
    expect(await appAddonSignIn(s.deps, s.child, { name: 'lifeos' }, 'claude')).toBe("refused: that add-on is the app's own LifeOS connection; a thread cannot change or remove it")
    delete s.deps.signIn
    expect(await appAddonSignIn(s.deps, s.child, { name: 'slack' }, 'claude')).toBe(SIGNIN_NO_MAC)
    expect(s.cards).toEqual([])
    expect(s.calls).toEqual([])
  })
})

describe('addon_key', () => {
  const SECRET = 'xoxp-SENTINEL-VALUE-123456'

  /** A grant whose value the card's save sets, as the window does through addons.grant.setFields; the tool never holds it. */
  function keySetup(opts: Parameters<typeof setup>[0] = {}) {
    const s = setup(opts)
    const row = s.store.set({ name: 'fake', workspaceId: 'ws1', spec: stdio }, person)
    const saved: Record<string, string> = {}
    s.deps.grants = { view: (id) => (id === row.id ? viewOf(id, { fields: [{ name: 'FAKE_TOKEN', set: 'FAKE_TOKEN' in saved }], gaps: 'FAKE_TOKEN' in saved ? [] : ['FAKE_TOKEN'] }) : null) }
    const ask = s.deps.sessions.requestApproval
    s.deps.sessions.requestApproval = async (id, req) => {
      const allowed = await ask(id, req)
      if (allowed && req.toolName === 'addon_key' && opts.allow !== false) saved[String((req.input as { key: string }).key)] = SECRET
      return allowed
    }
    return { ...s, row, saved }
  }

  it('asks on a card that holds no value, and answers set with the state once this host sees it', async () => {
    const s = keySetup()
    s.ready(s.row.id, [tool('fake', 'echo', 'Echo')])
    const answer = await appAddonKey(s.deps, s.child, { name: 'fake', key: 'FAKE_TOKEN' }, 'claude')
    expect(answer).toBe('FAKE_TOKEN is set for fake. It is ready with 1 tool; find them with tool search.')
    expect(s.cards).toEqual([{ toolName: 'addon_key', title: 'Enter FAKE_TOKEN for fake', input: { addon: 'fake', key: 'FAKE_TOKEN', where: 'temp-code', addonId: s.row.id }, awayDenies: true }])
    // The value reaches no card, answer or store write the tool made.
    expect(JSON.stringify({ cards: s.cards, answer, rpc: s.rpcCalls, rows: s.store.list() })).not.toContain('SENTINEL')
  })

  it('refuses a key the add-on does not take, and a deny saves nothing', async () => {
    const s = keySetup({ allow: false })
    expect(await appAddonKey(s.deps, s.child, { name: 'fake', key: 'OTHER' }, 'claude')).toBe('refused: fake takes no value named OTHER; it takes FAKE_TOKEN')
    expect(await appAddonKey(s.deps, s.child, { name: 'fake', key: 'FAKE_TOKEN' }, 'claude')).toBe('refused: the person did not enter FAKE_TOKEN; nothing was saved')
    expect(s.saved).toEqual({})
  })

  it('Away denies the card: no one is there to type it', async () => {
    const s = keySetup({ away: true })
    expect(await appAddonKey(s.deps, s.child, { name: 'fake', key: 'FAKE_TOKEN' }, 'claude')).toBe('refused: the person did not enter FAKE_TOKEN; nothing was saved')
  })

  it('says so when this host has not seen the value yet', async () => {
    const s = keySetup()
    s.deps.grants = { view: (id) => viewOf(id, { fields: [{ name: 'FAKE_TOKEN', set: false }] }) }
    s.deps.waitMs = 10
    expect(await appAddonKey(s.deps, s.child, { name: 'fake', key: 'FAKE_TOKEN' }, 'claude')).toBe('FAKE_TOKEN is not set yet on this host; addon_list shows when it is.')
  })
})

describe('addon_edit', () => {
  it('turns a row off and on, renames it and moves it, keeping its id, after one card', async () => {
    const s = setup()
    const row = s.store.set({ name: 'fake', workspaceId: 'ws1', spec: stdio }, person)
    expect(JSON.parse(await appAddonEdit(s.deps, s.child, { name: 'fake', enabled: false }))).toEqual({ name: 'fake', where: 'temp-code', enabled: false })
    expect(s.cards.at(-1)).toEqual({ toolName: 'addon_edit', title: 'Change the add-on fake', input: { addon: 'fake', where: 'temp-code', changes: 'turn it off' } })
    expect(JSON.parse(await appAddonEdit(s.deps, s.child, { name: 'fake', enabled: true, newName: 'fake2', moveTo: 'global' }))).toEqual({ name: 'fake2', where: 'Every workspace', enabled: true })
    expect(s.cards.at(-1)!.input).toMatchObject({ changes: 'turn it on, rename it fake2 and move it to Every workspace' })
    expect(s.store.list()).toEqual([expect.objectContaining({ id: row.id, name: 'fake2', workspaceId: null, enabled: true })])
    expect(JSON.parse(await appAddonEdit(s.deps, s.child, { name: 'fake2', moveTo: 'workspace' }))).toMatchObject({ where: 'temp-code' })
    expect(s.store.get(row.id)).toMatchObject({ workspaceId: 'ws1', writtenBy: { kind: 'thread', sessionId: 'root' } })
  })

  it('refuses nothing to change, a clash, a bad name, a deny and the LifeOS row', async () => {
    const s = setup()
    s.store.set({ name: 'fake', workspaceId: 'ws1', spec: stdio }, person)
    s.store.set({ name: 'taken', workspaceId: 'ws1', spec: stdio }, person)
    expect(await appAddonEdit(s.deps, s.child, { name: 'fake', enabled: true })).toBe('Nothing to change: fake is already so.')
    expect(await appAddonEdit(s.deps, s.child, { name: 'fake', newName: 'taken' })).toBe('refused: temp-code already has an add-on named taken')
    expect(await appAddonEdit(s.deps, s.child, { name: 'fake', newName: 'Bad Name' })).toMatch(/^refused: name takes lowercase/)
    expect(s.cards).toEqual([])
    const lifeos = s.store.set({ name: 'lifeos', workspaceId: 'ws1', spec: LIFEOS }, person)
    s.store.setWorkMarks(lifeos.id, { role: 'lifeos' })
    expect(await appAddonEdit(s.deps, s.child, { name: 'lifeos', enabled: false })).toBe("refused: that add-on is the app's own LifeOS connection; a thread cannot change or remove it")
    const denied = setup({ allow: false })
    denied.store.set({ name: 'fake', workspaceId: 'ws1', spec: stdio }, person)
    expect(await appAddonEdit(denied.deps, denied.child, { name: 'fake', enabled: false })).toBe('refused: the person did not allow it; nothing changed')
    expect(denied.store.list()[0]!.enabled).toBe(true)
  })
})

describe('addon_recipe and the next step', () => {
  it('lists the recipes, gives the Slack one whole, and names an unknown one', () => {
    expect(appAddonRecipe({})).toContain('slack')
    const slack = appAddonRecipe({ name: 'slack' })
    expect(slack).toContain('https://mcp.slack.com/mcp')
    expect(slack).toContain('addon_sign_in')
    expect(slack).toContain('pkce_enabled')
    expect(appAddonRecipe({ name: 'nope' })).toMatch(/nope/)
  })

  it('names one next step from the row, the status and the grant, never a value', () => {
    const row = (spec: AddonSpec, enabled = true) => ({ id: 'a', name: 'a', workspaceId: null, description: '', spec, enabled, addedBy: person, writtenBy: person }) as never
    const ready = { state: 'ready' as const, tools: 1, at: 1 }
    expect(nextStep(row(stdio, false), null, null)).toBe('turn it on with addon_edit')
    expect(nextStep(row(stdio), ready, viewOf('a'))).toBeNull()
    expect(nextStep(row(stdio), { state: 'other-platform', tools: 0, at: 1 }, null)).toBeNull()
    expect(nextStep(row(stdio), { state: 'needs-grant', tools: 0, at: 1 }, viewOf('a', { gaps: ['FAKE_TOKEN'] }))).toBe('ask for the key FAKE_TOKEN with addon_key')
    expect(nextStep(row(oauthSpec), { state: 'needs-grant', tools: 0, at: 1 }, viewOf('a', { gaps: ['sign-in'] }))).toBe('call addon_sign_in')
    expect(nextStep(row(oauthSpec), ready, viewOf('a', { signIn: { state: 'waiting', since: 1 } }))).toBe('the person is signing in; call addon_sign_in to wait')
    expect(nextStep(row(oauthSpec), null, viewOf('a', { signIn: { state: 'failed', since: 1, error: SIGNIN_NO_REGISTRATION('mcp.slack.com') }, gaps: ['sign-in'] }))).toBe(
      'the person must make an app there and give you its client ID: see addon_recipe'
    )
    expect(nextStep(row(stdio), { state: 'needs-grant', tools: 0, detail: GRANT_REFUSED_LINE, at: 1 }, viewOf('a'))).toBe('ask for new values with addon_key: FAKE_TOKEN')
    expect(nextStep(row(stdio), { state: 'failed', tools: 0, at: 1 }, viewOf('a'))).toBe('fix how it runs with addon_add, or remove it')
    expect(nextStep(row(stdio), null, viewOf('a'))).toBe('wait a moment, then call addon_list')
  })

  it('addon_list shows the gaps by name and the last failure', () => {
    const s = setup()
    const a = s.store.set({ name: 'slack', workspaceId: null, spec: oauthSpec }, person)
    s.store.setStatus(a.id, { state: 'needs-grant', tools: 0, at: 1 })
    s.deps.grants = { view: (id) => viewOf(id, { gaps: ['sign-in'], signIn: { state: 'failed', since: 1, error: 'The sign-in timed out after 5 minutes' } }) }
    expect(JSON.parse(appAddonList(s.deps, s.root, 'claude').split('\n')[0]!).addons[0]).toMatchObject({
      gaps: ['sign-in'],
      failure: 'The sign-in timed out after 5 minutes',
      next: 'call addon_sign_in'
    })
  })
})
