import { describe, expect, it } from 'vitest'
import type { StoredProfile } from 'aliax-core/vault'
import { openLetter, type Letter } from '@shared/devices/envelope'
import { generateDeviceKeys } from '@shared/devices/keys'
import { GiverDevices, boxHolds, givenBlob, grantsFor, type ManifestSource } from './giverDevices'

const staticClaude = JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: 'fake-static', expiresAt: 9e12 } }), tokenKind: 'static' })
const refreshingClaude = JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: 'fake', refreshToken: 'fake-r', expiresAt: 9e12 } }) })

function source(rows: Partial<Record<string, Array<StoredProfile & { blob?: string }>>>): ManifestSource {
  return {
    profiles: (s) => (rows[s] ?? []) as StoredProfile[],
    readSecret: (s, n) => (rows[s] ?? []).find((p) => p.name === n)?.blob ?? null
  }
}

const vaultRows = source({
  'claude-code': [
    { name: 'one', accountId: 'u1', createdAt: 1, static: true, blob: staticClaude },
    { name: 'mine', accountId: 'u2', createdAt: 1, blob: refreshingClaude },
    { name: 'odd', accountId: 'u3', createdAt: 1, static: true, blob: refreshingClaude }
  ],
  codex: [
    { name: 'cx', accountId: 'c1', createdAt: 1, owner: 'env_box', blob: '{}' },
    { name: 'cx-mac', accountId: 'c2', createdAt: 1, blob: '{}' }
  ],
  meta: [{ name: 'key', accountId: '1607', createdAt: 1, blob: '{"key":"fake"}' }],
  cursor: [{ name: 'cur', accountId: 'x', createdAt: 1, static: true, blob: '{}' }]
})

describe('grantsFor', () => {
  it('gives static grants with their secret and box-owned Codex as an admission; withholds what this Mac refreshes', () => {
    const g = grantsFor(vaultRows, 'env_box')
    expect(g.accounts.map((a) => [a.service, a.account, a.kind, a.owner ?? null, !!a.secret])).toEqual([
      ['claude-code', 'u1', 'static', null, true],
      ['codex', 'c1', 'access', 'env_box', false],
      ['meta', '1607', 'static', null, true]
    ])
    expect(g.withheld).toEqual([
      { service: 'claude-code', account: 'u2' },
      { service: 'claude-code', account: 'u3' },
      { service: 'codex', account: 'c2' }
    ])
    expect(Object.keys(g.meta)).toEqual(['claude-code:u1', 'codex:c1', 'meta:1607'])
  })
})

describe('his pick of accounts per computer', () => {
  it('grantsFor gives only the picked accounts; what this Mac refreshes is still withheld, picked or not', () => {
    const g = grantsFor(vaultRows, 'env_box', ['claude-code:u1', 'claude-code:u2', 'meta:1607'])
    expect(g.accounts.map((a) => `${a.service}:${a.account}`)).toEqual(['claude-code:u1', 'meta:1607'])
    expect(Object.keys(g.meta)).toEqual(['claude-code:u1', 'meta:1607'])
    expect(g.withheld).toEqual([{ service: 'claude-code', account: 'u2' }])
    expect(grantsFor(vaultRows, 'env_box', null).accounts).toHaveLength(3)
  })

  it('a dropped account leaves at the next letter, which goes at once; null gives every one again', async () => {
    const r = rig()
    await r.devices.manifest('env_pc')
    expect(await r.devices.setPicked('env_pc', ['codex:c1'])).toBe(true)
    const dropped = r.open(r.posted[1], 1)
    expect(dropped.ok && dropped.body.accounts.map((a) => a.account)).toEqual(['c1'])
    expect(r.devices.rows([]).find((c) => c.envId === 'env_pc')?.picked).toEqual(['codex:c1'])
    expect(await r.devices.setPicked('env_pc', null)).toBe(true)
    const all = r.open(r.posted[2], 2)
    expect(all.ok && all.body.accounts.map((a) => a.account)).toEqual(['u1', 'c1', '1607'])
    expect(r.devices.rows([]).find((c) => c.envId === 'env_pc')?.picked).toBeUndefined()
  })

  it('an offered sign-in he added to all computers joins each pick, and a computer with no pick has it already', async () => {
    const r = rig()
    expect(await r.devices.setPicked('env_pc', ['codex:c1'])).toBe(true)
    r.devices.pickEverywhere('claude-code', 'u1')
    await new Promise((done) => setTimeout(done, 0))
    expect(r.devices.rows([]).find((c) => c.envId === 'env_pc')?.picked).toEqual(['codex:c1', 'claude-code:u1'])
    const sent = r.open(r.posted.at(-1)!, r.posted.length - 1)
    expect(sent.ok && sent.body.accounts.map((a) => a.account)).toEqual(['u1', 'c1'])
    // Again changes nothing.
    const letters = r.posted.length
    r.devices.pickEverywhere('claude-code', 'u1')
    expect(r.posted.length).toBe(letters)
  })

  it('an empty pick still sends the letter that takes every account off: a withdrawal is never held back', async () => {
    const r = rig()
    expect(await r.devices.setPicked('env_pc', [])).toBe(true)
    const none = r.open(r.posted[0], 0)
    expect(none.ok && none.body.accounts).toEqual([])
    expect(none.ok && none.header.kind).toBe('manifest')
  })

  it('a managed computer takes no pick: it holds none of his accounts (G2a)', async () => {
    const r = rig()
    await r.devices.setKind('env_pc', 'managed', { by: 'Purdue', sector: 'purdue' })
    const posted = r.posted.length
    expect(await r.devices.setPicked('env_pc', ['codex:c1'])).toBe(false)
    expect(r.posted).toHaveLength(posted)
  })

  it('a stopped computer keeps the pick but gets no manifest until Start', async () => {
    const r = rig()
    await r.devices.stop('env_pc')
    expect(await r.devices.setPicked('env_pc', ['meta:1607'])).toBe(true)
    expect(r.posted.map((l) => l.header.kind)).toEqual(['stop'])
    await r.devices.start('env_pc')
    const started = r.open(r.posted[1], 1)
    expect(started.ok && started.body.accounts.map((a) => a.account)).toEqual(['1607'])
  })
})

describe('a given static blob', () => {
  it("carries the Claude token and whose it is, never the owner's desktop session cookies (F05)", () => {
    const withSession = JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: 'fake-static', expiresAt: 9e12 } }), oauthAccount: { accountUuid: 'u1' }, appSession: [{ name: 'sessionKey', value: 'fake-cookie' }], tokenKind: 'static', extra: 'x' })
    const rows = source({ 'claude-code': [{ name: 'one', accountId: 'u1', createdAt: 1, static: true, blob: withSession }] })
    const [given] = grantsFor(rows, 'env_box').accounts
    expect(given.secret).not.toContain('fake-cookie')
    expect(JSON.parse(given.secret!)).toEqual({ keychain: JSON.parse(withSession).keychain, oauthAccount: { accountUuid: 'u1' }, tokenKind: 'static' })
    expect(givenBlob('meta', '{"key":"fake"}')).toBe('{"key":"fake"}')
  })
})

describe('boxHolds', () => {
  it('lists the static grants and the ones the box refreshes, from the rows alone', () => {
    let reads = 0
    const rows = { profiles: vaultRows.profiles, readSecret: () => (reads++, null) }
    expect(boxHolds(rows, 'env_box')).toEqual([
      { service: 'claude-code', account: 'u1' },
      { service: 'claude-code', account: 'u3' },
      { service: 'codex', account: 'c1' },
      { service: 'meta', account: '1607' }
    ])
    expect(reads).toBe(0)
  })
})

function rig(opts: { failPosts?: { n: number }; bindings?: () => unknown[]; settings?: Record<string, string> } = {}) {
  const settings = new Map<string, string>(Object.entries(opts.settings ?? {}))
  const giver = generateDeviceKeys()
  const pc = generateDeviceKeys()
  const posted: Letter[] = []
  const calls: string[] = []
  let removals = 0
  let kindAnswer: string | null = null
  const box = {
    envId: 'env_box',
    request: async <T,>(method: string, params?: unknown): Promise<T> => {
      calls.push(method)
      if (method === 'devices.post' && opts.failPosts && opts.failPosts.n > 0) {
        opts.failPosts.n--
        throw new Error('the box link dropped')
      }
      if (method === 'devices.list') return { bindings: opts.bindings?.() ?? [] } as T
      if (method === 'devices.post') posted.push((params as { letter: Letter }).letter)
      if (method === 'devices.remove') return { removalId: `rm${++removals}`, wrote: ['skill deploy-notes'] } as T
      if (method === 'devices.kind') {
        const p = params as { kind: 'given' | 'own' | 'managed'; by?: string; sector?: string }
        return { binding: { computerKind: kindAnswer ?? p.kind, managed: p.kind === 'managed' ? { by: p.by, sector: p.sector } : null } } as T
      }
      return { ok: true } as T
    }
  }
  const devices = new GiverDevices({
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) },
    keys: () => giver,
    source: vaultRows,
    box: () => box,
    now: () => 1_000,
    log: () => {}
  })
  devices.add({ envId: 'env_pc', name: 'Purdue laptop', identity: { signPublic: pc.signPublic, sealPublic: pc.sealPublic }, generation: 1, accounts: true })
  const open = (letter: Letter, lastSeq: number) =>
    openLetter(letter, { envId: 'env_pc', sealPublic: pc.sealPublic, sealPrivate: pc.sealPrivate, generation: 1, giver: giver.signPublic, lastSeq })
  return { devices, posted, calls, open, giver, boxAnswersKind: (k: string | null) => void (kindAnswer = k) }
}

describe('GiverDevices', () => {
  it('sends activate then a manifest the computer opens, its seq one more each time, the lease 30 days', async () => {
    const r = rig()
    await r.devices.activate('env_pc', { box: { envId: 'env_box', origin: 'https://box' } })
    await r.devices.manifest('env_pc')
    expect(r.posted.map((l) => [l.header.kind, l.header.seq])).toEqual([['activate', 1], ['manifest', 2]])
    const opened = r.open(r.posted[1], 1)
    expect(opened.ok).toBe(true)
    if (!opened.ok) return
    expect(opened.header.leaseUntil).toBe(1_000 + 30 * 86_400_000)
    expect(opened.body.accounts.map((a) => a.account)).toEqual(['u1', 'c1', '1607'])
    // a replay of the older one is refused by the computer
    expect(r.open(r.posted[1], 2)).toEqual({ ok: false, reason: 'stale-seq' })
  })

  it('Stop sends a stop letter and no manifest goes while stopped; Start sends a fresh one', async () => {
    const r = rig()
    await r.devices.stop('env_pc')
    await r.devices.manifestAll()
    expect(r.posted.map((l) => l.header.kind)).toEqual(['stop'])
    await r.devices.start('env_pc')
    expect(r.posted.map((l) => l.header.kind)).toEqual(['stop', 'manifest'])
  })

  it('Remove asks the box first, then posts the remove letter naming the removal, and revokes LifeOS', async () => {
    const r = rig()
    const revoked: string[] = []
    r.devices.add({ envId: 'env_pc', name: 'Purdue laptop', identity: { signPublic: 's', sealPublic: r.posted[0]?.header.toKey ?? generateDeviceKeys().sealPublic }, generation: 1, accounts: true, enrollments: ['enr1'] })
    const id = await r.devices.remove('env_pc', async (e) => void revoked.push(e))
    expect(id).toBe('rm1')
    expect(r.calls).toEqual(['devices.remove', 'devices.post'])
    expect(r.posted[0].header.kind).toBe('remove')
    expect(revoked).toEqual(['enr1'])
    expect(r.devices.list()[0]).toMatchObject({ state: 'removing', removalId: 'rm1' })
    // What the box named it as having written stays on its row while it leaves (D1b).
    expect(r.devices.rows([])[0]).toMatchObject({ waitingForContact: true, wrote: ['skill deploy-notes'] })
    await r.devices.manifest('env_pc')
    expect(r.posted).toHaveLength(1)
  })

  it("a LifeOS revoke that fails stays owed past the box's retire and goes at the next Work sign-in", async () => {
    const r = rig()
    r.devices.add({ envId: 'env_pc', name: 'Purdue laptop', identity: r.devices.list()[0].identity, generation: 1, accounts: true, enrollments: ['enr1'] })
    await r.devices.remove('env_pc', async () => {
      throw new Error('forbidden')
    })
    expect(r.devices.owedRevokes()).toEqual([{ enrollment: 'enr1', name: 'Purdue laptop' }])
    // The box retires it (its receipt): the row goes, the owed revoke does not.
    r.devices.rows([{ envId: 'env_pc', state: 'retired' } as never])
    expect(r.devices.list()).toEqual([])
    const revoked: string[] = []
    expect(await r.devices.revokeOwed(async (e) => void revoked.push(e))).toBe(1)
    expect(revoked).toEqual(['enr1'])
    expect(r.devices.owedRevokes()).toEqual([])
  })

  it('a stop or remove letter whose post failed goes again when the box link comes back, and on Retry', async () => {
    const failPosts = { n: 1 }
    const r = rig({ failPosts })
    expect(await r.devices.stop('env_pc')).toBe(false)
    expect(r.posted).toEqual([])
    await r.devices.manifestAll()
    expect(r.posted.map((l) => [l.header.kind, l.header.seq])).toEqual([['stop', 1]])
    expect(r.devices.list()[0].unsent).toBeUndefined()
    failPosts.n = 1
    await r.devices.remove('env_pc')
    expect(r.posted).toHaveLength(1)
    await r.devices.retry('env_pc')
    expect(r.posted.map((l) => [l.header.kind, l.header.seq])).toEqual([['stop', 1], ['remove', 2]])
    expect(r.devices.list()[0].unsent).toBeUndefined()
  })

  it("the first manifest goes once the box says the activate letter was acked, though the ack's push was lost", async () => {
    let binding: unknown = { envId: 'env_pc', kind: 'activate', seq: 1, ack: null }
    const r = rig({ bindings: () => [binding] })
    r.devices.firstManifestAfterAck('env_pc')
    await r.devices.activate('env_pc', { box: { envId: 'env_box', origin: 'https://box' } })
    await r.devices.manifestAll()
    expect(r.posted.map((l) => l.header.kind)).toEqual(['activate'])
    binding = { envId: 'env_pc', kind: 'activate', seq: 1, ack: { seq: 1 } }
    await r.devices.retry('env_pc')
    expect(r.posted.map((l) => l.header.kind)).toEqual(['activate', 'manifest'])
    expect(r.devices.list()[0].awaitingActivate).toBe(false)
  })

  it('an activate letter whose post failed goes again, sealed as it was', async () => {
    const r = rig({ failPosts: { n: 1 } })
    r.devices.firstManifestAfterAck('env_pc')
    expect(await r.devices.activate('env_pc', { box: { envId: 'env_box', origin: 'https://box' } })).toBe(false)
    await r.devices.retry('env_pc')
    expect(r.posted.map((l) => [l.header.kind, l.header.seq])).toEqual([['activate', 1]])
  })

  it("the kind is the box's binding's; the giver sets it through devices.kind and keeps the answer", async () => {
    let bindings: unknown[] = []
    const r = rig({ bindings: () => bindings })
    expect(r.devices.rows([])[0]).toMatchObject({ kind: 'given', managed: null })
    expect(await r.devices.setKind('env_pc', 'managed', { by: 'Purdue', sector: 'purdue' })).toBe(true)
    expect(r.calls).toContain('devices.kind')
    // A box one release behind says no kind: this Mac's last answer stands.
    expect(r.devices.rows([{ envId: 'env_pc', state: 'active' } as never])[0]).toMatchObject({ kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } })
    bindings = [{ envId: 'env_pc', state: 'active', computerKind: 'given', managed: null }]
    expect(r.devices.rows(bindings as never)[0]).toMatchObject({ kind: 'given', managed: null })
    await expect(r.devices.setKind('env_pc', 'managed')).rejects.toThrow(/names who administers/)
    expect(await r.devices.setKind('env_nope', 'given')).toBe(false)
  })

  it('keeps a sync record a computer: a failed post, a letter not sent, Stop, and the seq on its row (L1a)', async () => {
    const failPosts = { n: 1 }
    const r = rig({ failPosts })
    await r.devices.manifest('env_pc')
    expect(r.devices.syncRecords()).toEqual([expect.objectContaining({ kind: 'accounts', host: 'env_pc', state: 'failed' })])
    await r.devices.manifest('env_pc')
    expect(r.devices.syncRecords()[0].state).toBe('in-step')
    expect(r.devices.rows([{ envId: 'env_pc', state: 'active', ack: { seq: 1 } } as never])[0]).toMatchObject({ seq: 2, ackSeq: 1 })
    failPosts.n = 1
    await r.devices.stop('env_pc')
    expect(r.devices.syncRecords()[0].state).toBe('off')
  })

  it('a computer marked managed is sent at once a manifest with no account, and every manifest after is empty', async () => {
    const r = rig()
    await r.devices.activate('env_pc', { box: { envId: 'env_box', origin: 'https://box' } })
    await r.devices.manifest('env_pc')
    await r.devices.setKind('env_pc', 'managed', { by: 'Purdue', sector: 'purdue' })
    await r.devices.manifest('env_pc')
    expect(r.posted.map((l) => l.header.kind)).toEqual(['activate', 'manifest', 'manifest', 'manifest'])
    for (const [i, letter] of r.posted.slice(2).entries()) {
      const opened = r.open(letter, 2 + i)
      expect(opened.ok && opened.body.accounts).toEqual([])
    }
  })

  it("hears the box mark a computer managed (its device-kind push) and sends it an empty manifest; the same word again sends nothing", async () => {
    const r = rig()
    await r.devices.activate('env_pc', { box: { envId: 'env_box', origin: 'https://box' } })
    await r.devices.manifest('env_pc')
    expect(await r.devices.heardKind('env_pc', 'managed', { by: 'Purdue', sector: 'purdue' })).toBe(true)
    const last = r.posted.at(-1)!
    expect(last.header.kind).toBe('manifest')
    expect(last.header.grants).toEqual([])
    expect(await r.devices.heardKind('env_pc', 'managed', { by: 'Purdue', sector: 'purdue' })).toBe(false)
    expect(await r.devices.heardKind('env_nope', 'managed', { by: 'Purdue', sector: 'purdue' })).toBe(false)
    // given again: the accounts go back
    expect(await r.devices.heardKind('env_pc', 'given', null)).toBe(true)
    expect(r.posted.at(-1)!.header.grants.length).toBeGreaterThan(0)
  })

  it('a giver away when the box marked a computer managed learns it at its next catch-up, and that manifest is empty', async () => {
    const managed = { envId: 'env_pc', state: 'active', computerKind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } }
    const r = rig({ bindings: () => [managed] })
    await r.devices.activate('env_pc', { box: { envId: 'env_box', origin: 'https://box' } })
    await r.devices.manifestAll()
    expect(r.posted.at(-1)!.header.kind).toBe('manifest')
    expect(r.posted.at(-1)!.header.grants).toEqual([])
    expect(r.devices.list()[0]).toMatchObject({ kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } })
  })

  it("a computer the box retired is handed on to leave this host's workspaces", () => {
    const settings = new Map<string, string>()
    const gone: string[] = []
    const devices = new GiverDevices({ store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) }, keys: () => generateDeviceKeys(), source: vaultRows, box: () => null, forgotten: (e) => void gone.push(e), log: () => {} })
    devices.add({ envId: 'env_pc', name: 'PC', identity: { signPublic: 's', sealPublic: 'p' }, generation: 1, accounts: true })
    devices.rows([{ envId: 'env_pc', state: 'retired' } as never])
    expect(gone).toEqual(['env_pc'])
  })

  it("Remove owes the LifeOS revokes before it asks the box, so a lost reply keeps them (F06)", async () => {
    const r = rig({ failPosts: { n: 0 } })
    r.devices.add({ envId: 'env_pc', name: 'PC', identity: r.devices.list()[0].identity, generation: 1, accounts: true, enrollments: ['enr9'] })
    const lost = r.devices as unknown as { deps: { box: () => unknown } }
    const box = lost.deps.box
    lost.deps.box = () => ({ envId: 'env_box', request: async () => Promise.reject(new Error('the reply was lost')) })
    await expect(r.devices.remove('env_pc')).rejects.toThrow(/lost/)
    lost.deps.box = box
    expect(r.devices.owedRevokes()).toEqual([{ enrollment: 'enr9', name: 'PC' }])
  })

  it('Stop with no box link records the sealed letter with the state, and it goes when the link comes back (F09)', async () => {
    const r = rig()
    const d = r.devices as unknown as { deps: { box: () => unknown } }
    const box = d.deps.box
    d.deps.box = () => null
    expect(await r.devices.stop('env_pc')).toBe(false)
    expect(r.devices.list()[0]).toMatchObject({ state: 'stopped', seq: 1 })
    expect(r.devices.list()[0].unsent?.header).toMatchObject({ kind: 'stop', seq: 1 })
    d.deps.box = box
    await r.devices.manifestAll()
    expect(r.posted.map((l) => [l.header.kind, l.header.seq])).toEqual([['stop', 1]])
    expect(r.devices.list()[0].unsent).toBeUndefined()
  })

  it('a computer set up without accounts gets an empty manifest', async () => {
    const r = rig()
    r.devices.add({ envId: 'env_pc', name: 'PC', identity: r.devices.list()[0].identity, generation: 1, accounts: false })
    await r.devices.manifest('env_pc')
    const opened = r.open(r.posted[0], 0)
    expect(opened.ok && opened.body.accounts).toEqual([])
  })
})

describe('one of his own computers', () => {
  it('each manifest says the kind; an own one carries the Mac-bridge choices this Mac made for the box', async () => {
    const r = rig({ settings: { 'macBridge.policy.env_box': 'full', 'macBridge.maxThreads.env_box': '3', 'macBridge.shared.env_box': '["/Users/landon/x"]' } })
    await r.devices.manifest('env_pc')
    const first = r.open(r.posted[0], 0)
    expect(first.ok && first.body.extra).toMatchObject({ kind: 'given' })
    expect(first.ok && first.body.extra?.bridge).toBeUndefined()
    expect(first.ok && first.body.extra?.offerTo).toBeUndefined()
    expect(await r.devices.setKind('env_pc', 'own')).toBe(true)
    expect(r.calls).toContain('devices.kind')
    // setKind tells the computer at once.
    const told = r.open(r.posted[1], 1)
    expect(told.ok && told.body.extra).toMatchObject({ kind: 'own', bridge: { 'macBridge.policy.': 'full', 'macBridge.maxThreads.': '3' } })
    // The key a sign-in made there is sealed to when it is offered here (D4): this Mac's own seal key, signed in the manifest.
    expect(told.ok && told.body.extra?.offerTo).toBe(r.giver.sealPublic)
    // Shared folders are the giver's paths: never sent.
    expect(told.ok && JSON.stringify(told.body.extra)).not.toContain('/Users/landon')
  })

  it('a managed one is told who administers it, for its Ready for work', async () => {
    const r = rig()
    expect(await r.devices.setKind('env_pc', 'managed', { by: 'Purdue', sector: 'purdue' })).toBe(true)
    const told = r.open(r.posted[0], 0)
    expect(told.ok && told.body.extra).toMatchObject({ kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } })
    expect(told.ok && told.body.extra?.bridge).toBeUndefined()
  })

  it('keeps the kind he pressed, and refuses a box that answers another', async () => {
    const r = rig()
    r.boxAnswersKind('given')
    await expect(r.devices.setKind('env_pc', 'own')).rejects.toThrow(/answered given/)
    expect(r.devices.list().find((c) => c.envId === 'env_pc')?.kind).toBeUndefined()
    r.boxAnswersKind(null)
    await r.devices.setKind('env_pc', 'own')
    expect(r.devices.list().find((c) => c.envId === 'env_pc')?.kind).toBe('own')
  })

  it("the giver's fence: closed by default, opened by his press, closed again when it is no longer own", async () => {
    const r = rig()
    expect(r.devices.setOpen('env_pc', true)).toBe(false)
    expect(r.devices.opened('env_pc')).toBe(false)
    await r.devices.setKind('env_pc', 'own')
    expect(r.devices.opened('env_pc')).toBe(false)
    expect(r.devices.setOpen('env_pc', true)).toBe(true)
    expect(r.devices.opened('env_pc')).toBe(true)
    expect(r.devices.rows([]).find((c) => c.envId === 'env_pc')).toMatchObject({ kind: 'own', open: true })
    await r.devices.setKind('env_pc', 'given')
    expect(r.devices.opened('env_pc')).toBe(false)
    expect(r.devices.rows([]).find((c) => c.envId === 'env_pc')?.open).toBeUndefined()
  })

  it("lets an own computer watch this Mac only by his press: off by default, closed again when it is no longer own", async () => {
    const r = rig()
    expect(r.devices.setWatch('env_pc', true)).toBe(false)
    expect(r.devices.watchOpen('env_pc')).toBe(false)
    await r.devices.setKind('env_pc', 'own')
    expect(r.devices.watchOpen('env_pc')).toBe(false)
    expect(r.devices.setWatch('env_pc', true)).toBe(true)
    expect(r.devices.watchOpen('env_pc')).toBe(true)
    // the fence and the watch are two presses
    expect(r.devices.opened('env_pc')).toBe(false)
    expect(r.devices.rows([]).find((c) => c.envId === 'env_pc')).toMatchObject({ kind: 'own', watch: true })
    await r.devices.setKind('env_pc', 'given')
    expect(r.devices.watchOpen('env_pc')).toBe(false)
    expect(r.devices.rows([]).find((c) => c.envId === 'env_pc')?.watch).toBeUndefined()
    // back to own: off until he presses again
    await r.devices.setKind('env_pc', 'own')
    expect(r.devices.watchOpen('env_pc')).toBe(false)
  })

  it('closes the watch when the box says the computer is no longer own', async () => {
    const r = rig()
    await r.devices.setKind('env_pc', 'own')
    r.devices.setWatch('env_pc', true)
    await r.devices.heardKind('env_pc', 'given', null)
    await r.devices.heardKind('env_pc', 'own', null)
    expect(r.devices.watchOpen('env_pc')).toBe(false)
  })
})
