import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import { PeerCatalogs } from '../peerCatalogs'
import { HOST_FEATURES } from '@shared/capabilities'
import { DEFAULT_PLAN_SETTINGS } from '@shared/plans'
import { DEFAULT_REVIEW_SETTINGS } from '@shared/review'
import { balanceOn, HostSettingsSchema, NO_HOST_SETTINGS } from '@shared/hostOrder'
import { SEED_BOOK, withDefault } from '@shared/reviewBook'
import { DEFAULT_RULES, type OrchestrationRules } from '@shared/rules'
import { RULES_STATUS_KEY, RulesSync, SEEDED_KEY, refusal } from './rulesSync'
import { followRefusal, type SyncPolicyValue } from '@shared/syncPolicy'
import { addLine } from '@shared/playbook/page'
import { writePlaybook } from '../playbook/write'
import type { Principal } from '@shared/capabilities'

/** The Mac's link as the box sees it: a computer's key, never his press, judged by the box's sync options. */
const PEER: Principal = { kind: 'remote', keyId: 'mac-key', audience: 'peer', caps: ['read', 'operate', 'admin'] } as unknown as Principal

// Two real registries: the Mac (this host, the follower) and the box (the
// settings home), joined by a fake peer link that answers the box's RPCs the
// way server/index.ts does.

const MAC = 'env_mac'
const BOX = 'env_box'
const WS_LINK = 'wl_temp'

const MUSE_CATALOG = {
  muse: {
    id: 'muse',
    label: 'Muse Code',
    models: [{ id: 'muse-wonder-full-1.0', label: 'Muse Wonder Full 1.0', reasoning: ['low', 'medium', 'high', 'xhigh', 'max'] }],
    defaultModel: 'muse-wonder-full-1.0'
  }
}
const BOX_CATALOG = { muse: { id: 'muse', label: 'Muse Code', models: [], defaultModel: 'muse-spark-1.3' } }

interface World {
  dbs: ReturnType<typeof openDb>[]
  mac: SessionRegistry
  macStore: Store
  box: SessionRegistry
  link: {
    id: string
    env: { id: string; name: string }
    connected: boolean
    build: { platform: string; headless?: boolean } | null
    features: readonly string[] | null
    calls: string[]
    /** Methods the box answers as an older build would: unknown. */
    unknown: Set<string>
    /** The next request of this method reads now and answers after the wait. */
    hold: { method: string; wait: Promise<void> } | null
    /** What the Mac sent with catalog.exchange. */
    sentCatalog: unknown
    request: <T>(method: string, params?: unknown) => Promise<T>
  }
  peerCatalogs: PeerCatalogs
  logs: string[]
  sync: RulesSync
}

function host(id: string, path: string, linked: boolean): { db: ReturnType<typeof openDb>; store: Store; registry: SessionRegistry } {
  const db = openDb(':memory:')
  const store = new Store(db)
  store.insertWorkspace({ id: `w-${id}`, name: 'temp-code', path, git: true, createdAt: 1 })
  if (linked) store.setWorkspaceLink(`w-${id}`, WS_LINK)
  return { db, store, registry: new SessionRegistry(store) }
}

/** `me`, `platform`, `headless`: the follower's own id and hello (a Mac by default). */
function world(opts: { macLinked?: boolean; me?: string; platform?: string; headless?: boolean; policy?: () => SyncPolicyValue } = {}): World {
  const me = opts.me ?? MAC
  const mac = host(me, '/Users/me/IdeaProjects/temp-code', opts.macLinked !== false)
  const box = host(BOX, '/srv/agents/work/temp-code', true)
  const b = box.registry
  // The box's own RulesSync: it is the home, so a write there stays there (forward and forwardAddLine answer false).
  const boxSync = new RulesSync({ environmentId: BOX, platform: 'linux', headless: true, registry: b, store: box.store, peers: { get: () => undefined, all: () => [] } as never, log: () => {} })
  const link: World['link'] = {
    id: BOX,
    env: { id: BOX, name: 'box' },
    connected: true,
    build: { platform: 'linux', headless: true },
    features: [...HOST_FEATURES],
    calls: [],
    unknown: new Set(),
    hold: null,
    sentCatalog: null,
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (!link.connected) throw new Error('box is not connected')
      link.calls.push(method)
      if (link.unknown.has(method)) throw new Error(`unknown method ${method}`)
      const result = answer(method, (params ?? {}) as Record<string, any>)
      if (link.hold?.method === method) {
        const { wait } = link.hold
        link.hold = null
        await wait
      }
      return result as T
    }
  }

  function answer(method: string, p: Record<string, any>): unknown {
    switch (method) {
      case 'workspace.list':
        return b.listWorkspaces()
      case 'catalog.exchange':
        link.sentCatalog = p.catalog
        return { catalog: BOX_CATALOG }
      case 'rules.get': {
        const scoped = b.getOrchestrationRules(p.workspaceId)
        return { rules: scoped ?? b.getOrchestrationRules(null) ?? DEFAULT_RULES, overridden: scoped !== null }
      }
      case 'rules.set':
        return b.setOrchestrationRules(p.workspaceId, p.rules)
      case 'defaults.get': {
        const scoped = b.getThreadDefaults(p.workspaceId)
        return { defaults: scoped, overridden: scoped !== null }
      }
      case 'defaults.set':
        return b.setThreadDefaults(p.workspaceId, p.defaults)
      case 'plans.get': {
        expect(p).toEqual({ projectId: null })
        const settings = b.getPlanSettings(null)
        return { settings: settings ?? DEFAULT_PLAN_SETTINGS, overridden: settings !== null }
      }
      case 'plans.set':
        expect(p).toEqual({ projectId: null, settings: p.settings })
        return b.setPlanSettings(null, p.settings)
      case 'review.get':
        expect(p).toEqual({ projectId: null })
        return { override: null, global: b.getReviewSettings(null), ...b.effectiveReview(null) }
      case 'review.set':
        expect(p).toEqual({ projectId: null, settings: p.settings })
        return b.setReviewSettings(null, p.settings)
      case 'hosts.get': {
        expect(p).toEqual({})
        const settings = b.getHostSettings()
        return { settings: settings ?? NO_HOST_SETTINGS, overridden: settings !== null, computers: [] }
      }
      case 'hosts.set':
        expect(p).toEqual({ settings: p.settings })
        return b.setHostSettings(p.settings)
      case 'playbook.get': {
        const page = b.getPlaybook(p.workspaceId)
        return { page, overridden: page !== null }
      }
      case 'playbook.suggestions.list':
      case 'playbook.suggestions.dismiss':
        expect(p.workspaceId).toBe(`w-${BOX}`)
        return { suggestions: [] }
      case 'playbook.suggestions.accept': {
        expect(p).toEqual({ workspaceId: `w-${BOX}`, id: 'proposal' })
        const lines = b.getPlaybook(p.workspaceId)?.lines ?? []
        const page = { lines: [...lines, { text: 'Added here.', reach: 'master' as const, id: 'new', addedAt: 2 }] }
        b.setPlaybook(p.workspaceId, page)
        return { page, suggestions: [] }
      }
      // The box's own write path (playbook/write.ts), on a computer's link: its press check, its RulesSync, its append.
      case 'playbook.set':
      case 'playbook.addLine':
        return writePlaybook({ method, params: p } as never, PEER, { desktop: false, peer: true }, { registry: b, rulesSync: boxSync })
      case 'reviewRecipes.get': {
        expect(p).toEqual({})
        const book = b.getReviewBook()
        return { book: book ?? SEED_BOOK, overridden: book !== null }
      }
      case 'reviewRecipes.set':
        expect(p).toEqual({ book: p.book })
        return b.setReviewBook(p.book)
    }
    throw new Error(`unexpected ${method}`)
  }
  const peers = { get: (id: string) => (id === BOX ? link : undefined), all: () => [link] }
  const peerCatalogs = new PeerCatalogs(mac.store)
  const logs: string[] = []
  const sync = new RulesSync({
    environmentId: me,
    platform: opts.platform ?? 'darwin',
    headless: opts.headless,
    registry: mac.registry,
    store: mac.store,
    peers: peers as never,
    catalog: () => MUSE_CATALOG,
    peerCatalogs,
    policy: opts.policy,
    log: (line) => logs.push(line)
  })
  return { dbs: [mac.db, box.db], mac: mac.registry, macStore: mac.store, box: b, link, peerCatalogs, logs, sync }
}

const withModel = (rules: OrchestrationRules, key: string, policy: OrchestrationRules['models'][string]): OrchestrationRules => ({
  ...rules,
  models: { ...rules.models, [key]: policy }
})

let w: World
beforeEach(() => {
  w = world()
})
afterEach(() => {
  w.sync.close()
  for (const db of w.dbs) db.close()
})

describe('a managed computer (devices/managedFence.ts)', () => {
  it('follows nothing, and its purge puts every rule kind back to Docket\'s own but the order of computers', async () => {
    const theirs = withModel(DEFAULT_RULES, 'muse:muse-spark-1.3', { approved: true })
    w.box.setOrchestrationRules(null, theirs)
    await w.sync.syncWith(BOX)
    expect(w.mac.getOrchestrationRules(null)).toEqual(theirs)
    ;(w.sync as unknown as { deps: { fenced: () => boolean } }).deps.fenced = () => true
    w.link.calls = []
    w.box.setOrchestrationRules(null, withModel(theirs, 'muse:muse-spark-1.3', { approved: false }))
    await w.sync.syncWith(BOX)
    expect(w.link.calls).toEqual([])
    expect(w.mac.getOrchestrationRules(null)).toEqual(theirs)
    w.sync.clearHere([null, `w-${MAC}`])
    expect(w.mac.getOrchestrationRules(null)).toBeNull()
    expect(w.mac.getThreadDefaults(null)).toBeNull()
  })
})

describe('sync options', () => {
  let value: SyncPolicyValue = 'edit'
  beforeEach(() => {
    w.sync.close()
    for (const db of w.dbs) db.close()
    value = 'edit'
    w = world({ policy: () => value })
  })

  it('off: no round reads or writes the rules, the record says off, and a write is refused here', async () => {
    value = 'off'
    const mine = withModel(DEFAULT_RULES, 'muse:muse-spark-1.3', { approved: false })
    w.mac.setOrchestrationRules(null, mine)
    await w.sync.syncWith(BOX)
    expect(w.link.calls.filter((m) => m.startsWith('rules.') || m.startsWith('defaults.'))).toEqual([])
    expect(w.box.getOrchestrationRules(null)).toBeNull()
    expect(w.sync.syncRecords()).toEqual([expect.objectContaining({ kind: 'rules', state: 'off' })])
    await expect(w.sync.forward('rules.set', null, DEFAULT_RULES)).rejects.toThrow(followRefusal('shared', 'off'))
    expect(w.link.calls).not.toContain('rules.set')
  })

  it("follow: takes the box's, never seeds it, keeps its own where the box has none, and refuses a write", async () => {
    value = 'follow'
    const mine = withModel(DEFAULT_RULES, 'muse:muse-spark-1.3', { approved: false })
    w.mac.setOrchestrationRules(null, mine)
    await w.sync.syncWith(BOX)
    expect(w.link.calls).not.toContain('rules.set')
    expect(w.box.getOrchestrationRules(null)).toBeNull()
    expect(w.mac.getOrchestrationRules(null)).toEqual(mine)
    expect(JSON.parse(w.macStore.getSetting(`${SEEDED_KEY}${BOX}`) ?? '[]')).not.toContain('global')
    const theirs = withModel(DEFAULT_RULES, 'codex:gpt-6-astra', { approved: true })
    w.box.setOrchestrationRules(null, theirs)
    await w.sync.syncWith(BOX)
    expect(w.mac.getOrchestrationRules(null)).toEqual(theirs)
    await expect(w.sync.forward('defaults.set', null, { provider: 'codex', model: '', reasoning: 'high', permission: 'auto' })).rejects.toThrow(followRefusal('shared', 'follow'))
    expect(w.sync.syncRecords()[0].state).toBe('in-step')
  })

  it('back to edit: the scope it never seeded is seeded then', async () => {
    value = 'follow'
    const mine = withModel(DEFAULT_RULES, 'muse:muse-spark-1.3', { approved: false })
    w.mac.setOrchestrationRules(null, mine)
    await w.sync.syncWith(BOX)
    value = 'edit'
    await w.sync.syncWith(BOX)
    expect(w.box.getOrchestrationRules(null)).toEqual(mine)
  })
})

describe('one copy on the box', () => {
  it('seeds each shared scope from the Mac once, then follows the box', async () => {
    const mine = withModel(DEFAULT_RULES, 'muse:muse-spark-1.3', { approved: false })
    w.mac.setOrchestrationRules(null, mine)
    await w.sync.syncWith(BOX)
    expect(w.box.getOrchestrationRules(null)).toEqual(mine)
    expect(JSON.parse(w.macStore.getSetting(`${SEEDED_KEY}${BOX}`)!)).toEqual(['plans.get', 'review.get', 'hosts.get', 'playbook.get:global', 'reviewRecipes.get', 'global', `playbook.get:${WS_LINK}`, WS_LINK])
    // From then on the box's edit wins.
    const theirs = withModel(mine, 'muse:muse-spark-1.3', { approved: true })
    w.box.setOrchestrationRules(null, theirs)
    await w.sync.syncWith(BOX)
    expect(w.mac.getOrchestrationRules(null)).toEqual(theirs)
  })

  it('starts four reads together and seeds each rule in order after they return', async () => {
    const mine = withModel(DEFAULT_RULES, 'muse:muse-spark-1.3', { approved: false })
    w.mac.setOrchestrationRules(null, mine)
    w.mac.setOrchestrationRules(`w-${MAC}`, mine)
    let release!: () => void
    w.link.hold = { method: 'rules.get', wait: new Promise<void>((resolve) => { release = resolve }) }
    const pulling = w.sync.syncWith(BOX)
    await vi.waitFor(() => expect(w.link.calls).toContain('review.get'))
    expect(w.link.calls).toEqual(['workspace.list', 'catalog.exchange', 'rules.get', 'defaults.get', 'plans.get', 'review.get'])
    expect(w.box.getOrchestrationRules(null)).toBeNull()
    release()
    await pulling
    expect(w.link.calls.slice(6)).toEqual(['rules.set', 'hosts.get', 'playbook.get', 'reviewRecipes.get', 'rules.get', 'rules.set', 'defaults.get', 'playbook.get'])
    expect(JSON.parse(w.macStore.getSetting(`${SEEDED_KEY}${BOX}`)!)).toEqual(['plans.get', 'review.get', 'hosts.get', 'playbook.get:global', 'reviewRecipes.get', 'global', `playbook.get:${WS_LINK}`, WS_LINK])
  })

  it('a rule for a model only the Mac runs is stored on the box and read back here', async () => {
    await w.sync.syncWith(BOX)
    const next = withModel(DEFAULT_RULES, 'muse:muse-wonder-full-1.0', { approved: true, minReasoning: 'low', maxReasoning: 'xhigh' })
    expect(await w.sync.forward('rules.set', null, next)).toBe(true)
    // The box keeps a policy for a model its own catalog has no row for.
    expect(w.box.getOrchestrationRules(null)?.models['muse:muse-wonder-full-1.0']).toEqual({ approved: true, minReasoning: 'low', maxReasoning: 'xhigh' })
    expect(w.mac.getOrchestrationRules(null)).toEqual(w.box.getOrchestrationRules(null))
  })

  it('a workspace override is kept under each host its own workspace id, met by the link id', async () => {
    await w.sync.syncWith(BOX)
    const override = withModel(DEFAULT_RULES, 'codex:gpt-6-astra', { approved: false })
    expect(await w.sync.forward('rules.set', `w-${MAC}`, override)).toBe(true)
    expect(w.box.getOrchestrationRules(`w-${BOX}`)).toEqual(override)
    expect(w.mac.getOrchestrationRules(`w-${MAC}`)).toEqual(override)
    expect(w.box.getOrchestrationRules(`w-${MAC}`)).toBeNull()
  })

  it('a pull read before a forward never writes its older answer over it', async () => {
    const r1 = withModel(DEFAULT_RULES, 'codex:gpt-6-astra', { approved: true })
    w.mac.setOrchestrationRules(null, r1)
    await w.sync.syncWith(BOX)
    let release!: () => void
    w.link.hold = { method: 'rules.get', wait: new Promise<void>((r) => (release = r)) }
    const pull = w.sync.syncWith(BOX)
    // Let the pull reach its rules.get, which reads r1 and waits.
    for (let i = 0; i < 20 && w.link.hold; i++) await new Promise((r) => setTimeout(r, 0))
    expect(w.link.hold).toBeNull()
    const r2 = withModel(r1, 'codex:gpt-6-astra', { approved: false })
    await w.sync.forward('rules.set', null, r2)
    expect(w.mac.getOrchestrationRules(null)).toEqual(r2)
    release()
    await pull
    expect(w.mac.getOrchestrationRules(null)).toEqual(r2)
    expect(w.box.getOrchestrationRules(null)).toEqual(r2)
  })

  it("keeps the round with the box as the rules' sync record", async () => {
    // No record until a round has learned which host is the home.
    expect(w.sync.syncRecords()).toEqual([])
    await w.sync.syncWith(BOX)
    expect(w.sync.syncRecords()).toEqual([expect.objectContaining({ kind: 'rules', host: MAC, state: 'in-step' })])
    expect(JSON.parse(w.macStore.getSetting(RULES_STATUS_KEY)!)[BOX].at).toBeGreaterThan(0)
    w.link.unknown.add('rules.get')
    await w.sync.syncWith(BOX)
    expect(w.sync.syncRecords()[0]).toMatchObject({ state: 'failed', detail: 'unknown method rules.get' })
    w.link.unknown.clear()
    await w.sync.syncWith(BOX)
    expect(w.sync.syncRecords()[0].state).toBe('in-step')
    w.link.connected = false
    expect(w.sync.syncRecords()[0].state).toBe('offline')
  })

  it('a write while the box is out of reach is refused and nothing changes here', async () => {
    const r1 = withModel(DEFAULT_RULES, 'codex:gpt-6-astra', { approved: true })
    w.mac.setOrchestrationRules(null, r1)
    await w.sync.syncWith(BOX)
    w.link.connected = false
    await expect(w.sync.forward('rules.set', null, withModel(r1, 'codex:gpt-6-astra', { approved: false }))).rejects.toThrow(refusal('box'))
    await expect(w.sync.forward('defaults.set', null, { provider: 'codex', model: '', reasoning: 'high', permission: 'auto' })).rejects.toThrow(refusal('box'))
    expect(w.mac.getOrchestrationRules(null)).toEqual(r1)
    expect(w.mac.getThreadDefaults(null)).toBeNull()
  })

  it('says where each scope lives: the box while it answers, offline when not, nothing for a workspace of its own', async () => {
    expect(w.sync.homeFor(null)).toBeNull()
    await w.sync.syncWith(BOX)
    expect(w.sync.homeFor(null)).toEqual({ name: 'box', online: true })
    expect(w.sync.homeFor(`w-${MAC}`)).toEqual({ name: 'box', online: true })
    w.link.connected = false
    expect(w.sync.homeFor(null)).toEqual({ name: 'box', online: false })
    w.sync.close()
    w.dbs.forEach((db) => db.close())
    w = world({ macLinked: false })
    await w.sync.syncWith(BOX)
    expect(w.sync.homeFor(null)).toEqual({ name: 'box', online: true })
    expect(w.sync.homeFor(`w-${MAC}`)).toBeNull()
  })
})

const plans = { ...DEFAULT_PLAN_SETTINGS, autoImplement: false }
const review = { ...DEFAULT_REVIEW_SETTINGS, beforeMerge: true }
// His marks ride the set: a computer's colour and symbol follow the box as the order does.
// A set as a computer reads it: `balance` is always said (on unless he turned it off).
const hosts = { order: ['env_box', 'env_mac'], releaseMac: 'env_mac', marks: { env_mac: { color: 2, symbol: 'ghost' } }, balance: true }
// His kinds of review and one workspace's own table, named by linkId so it is one place on every computer.
const book = withDefault(SEED_BOOK, { scope: 'workspace', linkId: WS_LINK }, 'docs', 'screens')
const bookTheirs = withDefault(book, { scope: 'all' }, 'plan', 'screens')

describe.each([
  {
    kind: 'plans',
    get: 'plans.get',
    set: 'plans.set',
    mine: plans,
    theirs: { ...plans, archiveAfterStart: false },
    read: (r: SessionRegistry) => r.getPlanSettings(null),
    clear: (r: SessionRegistry) => r.setPlanSettings(null, null),
    saveMine: (r: SessionRegistry) => r.setPlanSettings(null, plans),
    saveTheirs: (r: SessionRegistry) => r.setPlanSettings(null, { ...plans, archiveAfterStart: false }),
  },
  {
    kind: 'review',
    get: 'review.get',
    set: 'review.set',
    mine: review,
    theirs: { ...review, maxMinutes: 24 },
    read: (r: SessionRegistry) => r.getReviewSettings(null),
    clear: (r: SessionRegistry) => r.setReviewSettings(null, null),
    saveMine: (r: SessionRegistry) => r.setReviewSettings(null, review),
    saveTheirs: (r: SessionRegistry) => r.setReviewSettings(null, { ...review, maxMinutes: 24 }),
  },
  {
    kind: 'hosts',
    get: 'hosts.get',
    set: 'hosts.set',
    mine: hosts,
    theirs: { ...hosts, releaseMac: null },
    read: (r: SessionRegistry) => r.getHostSettings(),
    clear: (r: SessionRegistry) => r.setHostSettings(null),
    saveMine: (r: SessionRegistry) => r.setHostSettings(hosts),
    saveTheirs: (r: SessionRegistry) => r.setHostSettings({ ...hosts, releaseMac: null }),
  },
  {
    kind: 'recipes',
    get: 'reviewRecipes.get',
    set: 'reviewRecipes.set',
    mine: book,
    theirs: bookTheirs,
    read: (r: SessionRegistry) => r.getReviewBook(),
    clear: (r: SessionRegistry) => r.setReviewBook(null),
    saveMine: (r: SessionRegistry) => r.setReviewBook(book),
    saveTheirs: (r: SessionRegistry) => r.setReviewBook(bookTheirs),
  }
] as const)('global $kind', ({ kind, get, set, mine, theirs, read, clear, saveMine, saveTheirs }) => {
  it("takes the box's set on first sync and follows a later edit and clear", async () => {
    saveMine(w.mac)
    saveTheirs(w.box)
    await w.sync.syncWith(BOX)
    expect(read(w.mac)).toEqual(theirs)
    expect(w.link.calls).not.toContain(set)

    saveMine(w.box)
    await w.sync.syncWith(BOX)
    expect(read(w.mac)).toEqual(mine)
    clear(w.box)
    await w.sync.syncWith(BOX)
    expect(read(w.mac)).toBeNull()
  })

  it('seeds an empty box once, even if rules and defaults synced before the upgrade', async () => {
    w.macStore.setSetting(`${SEEDED_KEY}${BOX}`, JSON.stringify(['global', WS_LINK]))
    saveMine(w.mac)
    await w.sync.syncWith(BOX)
    expect(read(w.box)).toEqual(mine)
    expect(w.link.calls.filter((method) => method === set)).toHaveLength(1)
    clear(w.box)
    await w.sync.syncWith(BOX)
    expect(read(w.mac)).toBeNull()
    expect(w.link.calls.filter((method) => method === set)).toHaveLength(1)
  })

  it('pushes a global change on the same catalog channel as rules and defaults', () => {
    const changes: string[] = []
    const off = w.box.onCatalog((change) => changes.push(change))
    saveMine(w.box)
    saveMine(w.box)
    clear(w.box)
    off()
    expect(changes).toEqual(['workspaces', 'workspaces'])
  })

  it('forwards a write and a clear to the box, and keeps projects out of RulesSync', async () => {
    await w.sync.syncWith(BOX)
    expect(await w.sync.forward(set, 'project', mine)).toBe(false)
    expect(w.sync.homeFor('project', get)).toBeNull()
    expect(await w.sync.forward(set, null, mine)).toBe(true)
    expect(read(w.box)).toEqual(mine)
    expect(read(w.mac)).toEqual(mine)
    expect(await w.sync.forward(set, null, null)).toBe(true)
    expect(read(w.box)).toBeNull()
    expect(read(w.mac)).toBeNull()
  })

  it('names the box and refuses an offline write without changing the local set', async () => {
    expect(w.sync.homeFor(null, get)).toBeNull()
    saveMine(w.box)
    await w.sync.syncWith(BOX)
    expect(w.sync.homeFor(null, get)).toEqual({ name: 'box', online: true })
    w.link.connected = false
    w.link.features = null // The new link has not heard a hello since this host restarted.
    expect(w.sync.homeFor(null, get)).toEqual({ name: 'box', online: false })
    await expect(w.sync.forward(set, null, theirs)).rejects.toThrow(refusal('box', set))
    expect(read(w.mac)).toEqual(mine)
  })

  it('drops an older pull that answers after a forwarded write', async () => {
    saveMine(w.box)
    await w.sync.syncWith(BOX)
    let release!: () => void
    w.link.hold = { method: get, wait: new Promise<void>((r) => (release = r)) }
    const pull = w.sync.syncWith(BOX)
    for (let i = 0; i < 20 && w.link.hold; i++) await new Promise((r) => setTimeout(r, 0))
    expect(w.link.hold).toBeNull()
    await w.sync.forward(set, null, theirs)
    expect(read(w.mac)).toEqual(theirs)
    release()
    await pull
    expect(read(w.mac)).toEqual(theirs)
    expect(read(w.box)).toEqual(theirs)
  })

  it('keeps the local set on an older box, then seeds once its new hello names the feature', async () => {
    w.link.features = HOST_FEATURES.filter((feature) => feature !== `rulesSync.${kind}`)
    saveMine(w.mac)
    await w.sync.syncWith(BOX)
    expect(w.link.calls).not.toContain(get)
    expect(w.sync.homeFor(null, get)).toBeNull()
    w.link.connected = false
    expect(await w.sync.forward(set, null, theirs)).toBe(false)
    saveTheirs(w.mac)
    expect(read(w.mac)).toEqual(theirs)
    expect(read(w.box)).toBeNull()

    w.link.connected = true
    w.link.features = [...HOST_FEATURES]
    await w.sync.syncWith(BOX)
    expect(read(w.box)).toEqual(theirs)
    expect(w.sync.homeFor(null, get)).toEqual({ name: 'box', online: true })
  })

  it.each([get, set])('keeps its own copy if the box refuses %s despite the hello', async (method) => {
    const other = get === 'plans.get' ? 'review.get' : 'plans.get'
    saveMine(w.mac)
    w.link.unknown.add(method)
    await w.sync.syncWith(BOX)
    expect(w.sync.homeFor(null, get)).toBeNull()
    expect(w.sync.homeFor(null, other)).toEqual({ name: 'box', online: true })
    expect(await w.sync.forward(set, null, theirs)).toBe(false)
    expect(read(w.mac)).toEqual(mine)
    expect(read(w.box)).toBeNull()
    w.link.connected = false
    w.link.features = null
    expect(w.sync.homeFor(null, get)).toBeNull()
  })

  it('falls back to a local write if the first forward finds an unsupported setter', async () => {
    await w.sync.syncWith(BOX)
    w.link.unknown.add(set)
    expect(await w.sync.forward(set, null, mine)).toBe(false)
    expect(w.sync.homeFor(null, get)).toBeNull()
    expect(read(w.box)).toBeNull()
  })
})

describe('a PC beside the box', () => {
  const PC = 'env_a_pc' // sorts before env_box
  const pc = (): World => {
    w.sync.close()
    w.dbs.forEach((db) => db.close())
    return world({ me: PC, platform: 'win32', headless: false })
  }

  it('is never the home, though its id sorts first', async () => {
    w = pc()
    await w.sync.syncWith(BOX)
    expect(w.sync.homeOf()).toBe(BOX)
    expect(w.sync.homeFor(null)).toEqual({ name: 'box', online: true })
  })

  it('a fresh PC never writes its defaults over the box’s global rules and defaults; it follows them', async () => {
    w = pc()
    const boxRules = withModel(DEFAULT_RULES, 'codex:gpt-6-astra', { approved: false })
    const boxDefaults = { provider: 'codex', model: '', reasoning: 'high', permission: 'auto' } as const
    w.box.setOrchestrationRules(null, boxRules)
    w.box.setThreadDefaults(null, boxDefaults)
    w.box.setOrchestrationRules(`w-${BOX}`, boxRules)
    // The PC's own global defaults, made before it ever linked: the box's copy still wins.
    w.mac.setThreadDefaults(null, { provider: 'claude', model: '', reasoning: 'low', permission: 'auto' })
    await w.sync.syncWith(BOX)
    expect(w.link.calls).not.toContain('rules.set')
    expect(w.link.calls).not.toContain('defaults.set')
    expect(w.box.getOrchestrationRules(null)).toEqual(boxRules)
    expect(w.box.getThreadDefaults(null)).toEqual(boxDefaults)
    expect(w.mac.getOrchestrationRules(null)).toEqual(boxRules)
    expect(w.mac.getThreadDefaults(null)).toEqual(boxDefaults)
    expect(w.mac.getOrchestrationRules(`w-${PC}`)).toEqual(boxRules)
  })

  it('a box with no copy of its own takes the PC’s; a PC with none sends nothing', async () => {
    w = pc()
    const mine = withModel(DEFAULT_RULES, 'codex:gpt-6-astra', { approved: true })
    w.mac.setOrchestrationRules(null, mine)
    await w.sync.syncWith(BOX)
    expect(w.box.getOrchestrationRules(null)).toEqual(mine)
    expect(w.link.calls.filter((c) => c === 'defaults.set')).toHaveLength(0)
    expect(w.box.getThreadDefaults(null)).toBeNull()
  })
})

describe('the catalogs', () => {
  it('each pull sends this host its catalog and keeps the box its own', async () => {
    await w.sync.syncWith(BOX)
    expect(w.link.sentCatalog).toEqual(MUSE_CATALOG)
    expect(w.peerCatalogs.get(BOX)?.muse?.models).toEqual([])
  })

  it('a box that predates the exchange still syncs the rules, and says so once', async () => {
    w.link.unknown.add('catalog.exchange')
    const mine = withModel(DEFAULT_RULES, 'muse:muse-spark-1.3', { approved: false })
    w.mac.setOrchestrationRules(null, mine)
    await w.sync.syncWith(BOX)
    await w.sync.syncWith(BOX)
    expect(w.box.getOrchestrationRules(null)).toEqual(mine)
    expect(w.peerCatalogs.get(BOX)).toBeNull()
    expect(w.logs.filter((l) => l.includes('no catalog exchange'))).toHaveLength(1)
  })
})

describe('"Balance across my computers" follows the box', () => {
  it('off on the box turns it off on a computer that follows, and on again turns it on again there', async () => {
    const box = host('box-balance', '/tmp/balance-box', false)
    const mac = host('mac-balance', '/tmp/balance-mac', false)
    try {
      // What a follower does with the box's answer to hosts.get: parse it as the `hosts` kind does and write it.
      const follow = (): void => mac.registry.setHostSettings(HostSettingsSchema.nullable().parse(box.registry.getHostSettings()))
      box.registry.setHostSettings({ order: ['env_box', 'env_mac'], releaseMac: null })
      follow()
      expect(balanceOn(mac.registry.getHostSettings())).toBe(true)
      box.registry.setHostSettings({ order: ['env_box', 'env_mac'], releaseMac: null, balance: false })
      follow()
      expect(balanceOn(mac.registry.getHostSettings())).toBe(false)
      // On again: the box's set says so in words, so the follower does not keep its stored "off".
      box.registry.setHostSettings({ order: ['env_box', 'env_mac'], releaseMac: null, balance: true })
      expect(box.registry.getHostSettings()).toMatchObject({ balance: true })
      follow()
      expect(balanceOn(mac.registry.getHostSettings())).toBe(true)
      // An older Docket's set, which says nothing of it, still leaves the follower as it was.
      mac.registry.setHostSettings({ order: ['env_mac'], releaseMac: null, balance: false })
      mac.registry.setHostSettings({ order: ['env_box'], releaseMac: null })
      expect(balanceOn(mac.registry.getHostSettings())).toBe(false)
    } finally {
      box.db.close()
      mac.db.close()
    }
  })
})

describe("his computers' marks in the hosts set", () => {
  it('keeps the stored marks for a set without them, clears them for an empty record, and reads a set of marks alone', () => {
    const { registry, db } = host('m', '/tmp/marks', false)
    try {
      registry.setHostSettings({ order: [], releaseMac: null, marks: { env_mini: { color: 3, symbol: 'cat' } } })
      expect(registry.getHostSettings()).toEqual({ order: [], releaseMac: null, marks: { env_mini: { color: 3, symbol: 'cat' } }, balance: true })
      // "Balance across my computers": on while nothing is stored, kept off once he turns it off, and left as stored
      // by a set that says nothing of it (an older Docket, the order's own editor).
      expect(balanceOn(registry.getHostSettings())).toBe(true)
      registry.setHostSettings({ order: ['env_mini'], releaseMac: null, balance: false })
      expect(registry.getHostSettings()).toMatchObject({ order: ['env_mini'], balance: false })
      registry.setHostSettings({ order: ['env_box', 'env_mini'], releaseMac: null })
      expect(registry.getHostSettings()).toMatchObject({ order: ['env_box', 'env_mini'], balance: false })
      expect(balanceOn(registry.getHostSettings())).toBe(false)
      registry.setHostSettings({ order: ['env_box', 'env_mini'], releaseMac: null, balance: true })
      expect(registry.getHostSettings()?.balance).toBe(true)
      expect(balanceOn(registry.getHostSettings())).toBe(true)
      registry.setHostSettings({ order: [], releaseMac: null, marks: { env_mini: { color: 3, symbol: 'cat' } } })
      // The order's editor, or an older Docket, sends no marks: his marks stay.
      registry.setHostSettings({ order: ['env_box', 'env_mini'], releaseMac: 'env_mini' })
      expect(registry.getHostSettings()?.marks).toEqual({ env_mini: { color: 3, symbol: 'cat' } })
      expect(registry.getHostSettings()?.order).toEqual(['env_box', 'env_mini'])
      registry.setHostSettings({ order: ['env_box', 'env_mini'], releaseMac: 'env_mini', marks: {} })
      expect(registry.getHostSettings()?.marks).toEqual({})
    } finally {
      db.close()
    }
  })
})

describe('his playbook page', () => {
  const page = (text: string) => ({ lines: [{ id: text, text, reach: 'batch' as const, addedAt: 1 }] })

  it('follows the box everywhere and in a linked workspace, met by its link id', async () => {
    w.box.setPlaybook(null, page('UI gets a look first.'))
    w.box.setPlaybook(`w-${BOX}`, page('Run the guards before landing.'))
    await w.sync.syncWith(BOX)
    expect(w.mac.getPlaybook(null)).toEqual(page('UI gets a look first.'))
    expect(w.mac.getPlaybook(`w-${MAC}`)).toEqual(page('Run the guards before landing.'))
    expect(w.sync.homeFor(`w-${MAC}`, 'playbook.get')).toEqual({ name: 'box', online: true })
  })

  it('a write here goes to the box first and comes back; with the box out of reach it is refused and nothing changes', async () => {
    await w.sync.syncWith(BOX)
    expect(await w.sync.forward('playbook.set', `w-${MAC}`, page('Here only.'))).toBe(true)
    expect(w.box.getPlaybook(`w-${BOX}`)).toEqual(page('Here only.'))
    expect(w.mac.getPlaybook(`w-${MAC}`)).toEqual(page('Here only.'))
    w.link.connected = false
    await expect(w.sync.forward('playbook.set', null, page('Never.'))).rejects.toThrow(refusal('box', 'playbook.set'))
    expect(w.mac.getPlaybook(null)).toBeNull()
  })

  it('two computers pressing close together keep both lines: each line is appended where the one copy lives', async () => {
    await w.sync.syncWith(BOX)
    // Another computer's press reached the box; this one has not followed it yet.
    const other = addLine(w.box.getPlaybook(`w-${BOX}`), { text: 'Pressed on the PC.' }, { id: 'pc-1', now: 1 })
    w.box.setPlaybook(`w-${BOX}`, other as never)
    expect(w.mac.getPlaybook(`w-${MAC}`)).toBeNull()
    expect(await w.sync.forwardAddLine(`w-${MAC}`, { text: 'Pressed on the Mac.' })).toBe(true)
    const texts = (page: ReturnType<typeof w.box.getPlaybook>): string[] => (page?.lines ?? []).map((l) => l.text)
    expect(texts(w.box.getPlaybook(`w-${BOX}`))).toEqual(['Pressed on the PC.', 'Pressed on the Mac.'])
    expect(texts(w.mac.getPlaybook(`w-${MAC}`))).toEqual(['Pressed on the PC.', 'Pressed on the Mac.'])
    w.link.connected = false
    await expect(w.sync.forwardAddLine(null, { text: 'Never.' })).rejects.toThrow(refusal('box', 'playbook.set'))
  })

  it('forwards only the decision to the linked page and follows a concurrent edit at home', async () => {
    const workspaceId = `w-${MAC}`
    await w.sync.syncWith(BOX)
    w.box.setPlaybook(`w-${BOX}`, page('Newer at home.'))
    w.link.calls = []
    await w.sync.forwardSuggestion({ id: '1', method: 'playbook.suggestions.accept', params: { workspaceId, id: 'proposal' } })
    expect(w.link.calls).toEqual(['playbook.suggestions.accept', 'playbook.get'])
    expect(w.mac.getPlaybook(workspaceId)?.lines.map((l) => l.text)).toEqual(['Newer at home.', 'Added here.'])
    expect(w.mac.getPlaybook(workspaceId)).toEqual(w.box.getPlaybook(`w-${BOX}`))
  })

  it('keeps solo pages local, honours sync options, fails closed offline and leaves an older box alone', async () => {
    let policy: SyncPolicyValue = 'follow'
    const other = world({ policy: () => policy })
    try {
      const workspaceId = `w-${MAC}`
      const req = { id: '1', method: 'playbook.suggestions.dismiss', params: { workspaceId, id: 'p' } } as const
      await other.sync.syncWith(BOX)
      expect(await other.sync.forwardSuggestion({ ...req, params: { ...req.params, workspaceId:'solo' } })).toBeNull()
      await expect(other.sync.forwardSuggestion(req)).rejects.toThrow(followRefusal('shared', 'follow'))
      policy = 'edit'
      expect(await other.sync.forwardSuggestion(req)).toEqual({ suggestions: [] })
      other.link.connected = false
      await expect(other.sync.forwardSuggestion(req)).rejects.toThrow(/offline/)
      other.link.connected = true
      other.link.features = HOST_FEATURES.filter((f) => f !== 'playbook.suggestions')
      other.link.calls = []
      expect(await other.sync.forwardSuggestion({ id:'2', method:'playbook.suggestions.list', params:{workspaceId} })).toEqual({ suggestions: [] })
      await expect(other.sync.forwardSuggestion(req)).rejects.toThrow(/cannot save/)
      expect(other.link.calls).toEqual([])
    } finally {
      other.sync.close()
      for (const db of other.dbs) db.close()
    }
  })

  it('a box older than the page is never asked for it, and the rest still syncs', async () => {
    w.link.features = HOST_FEATURES.filter((f) => f !== 'rulesSync.playbook')
    w.box.setPlaybook(null, page('UI gets a look first.'))
    await w.sync.syncWith(BOX)
    expect(w.link.calls).not.toContain('playbook.get')
    expect(w.mac.getPlaybook(null)).toBeNull()
    expect(await w.sync.forward('playbook.set', null, page('Mine.'))).toBe(false)
  })

  it('a managed computer\'s purge clears it', async () => {
    w.box.setPlaybook(null, page('UI gets a look first.'))
    await w.sync.syncWith(BOX)
    w.sync.clearHere([null, `w-${MAC}`])
    expect(w.mac.getPlaybook(null)).toBeNull()
  })
})

describe('the jobs of the home', () => {
  it('pairs a stand-in here with its job there by the sector, for the skills alone', async () => {
    const w = world()
    // The rows as workspace.list gives them: a job kept on the box, and this Mac's stand-in of it.
    const job = { id: 'job-box', name: 'Cosmic', path: '/box/Work/Cosmic', git: false, createdAt: 1, kind: 'work', sector: 'cosmic' }
    const standIn = { ...job, id: 'job-mac', path: '/mac/Work/cosmic-x1', home: BOX }
    const [theirs, mine] = [w.box.listWorkspaces.bind(w.box), w.mac.listWorkspaces.bind(w.mac)]
    vi.spyOn(w.box, 'listWorkspaces').mockImplementation(() => [...theirs(), job] as never)
    vi.spyOn(w.mac, 'listWorkspaces').mockImplementation(() => [...mine(), standIn] as never)
    expect(w.sync.homeJob(standIn as never)).toBeNull()
    await w.sync.syncWith(BOX)
    expect(w.sync.homeJob(standIn as never)).toEqual({ id: 'job-box', sector: 'cosmic', path: '/box/Work/Cosmic' })
    expect(w.sync.jobScopes(BOX)).toEqual([{ key: 'job:cosmic', local: 'job-mac', peer: 'job-box' }])
    expect(w.sync.sharedScopes(BOX).some((s) => s.local === 'job-mac')).toBe(false)
    expect(w.sync.homeJob({ ...standIn, sector: 'life' } as never)).toBeNull()
  })
})
