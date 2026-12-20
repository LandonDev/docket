import { describe, expect, it, vi } from 'vitest'
import type { Caller, ComputerKind, HostKind } from '@shared/computerKind'
import { BROWSER_CALL_METHOD, type BrowserCallParams } from '@shared/contract-browsercall'
import { BRIDGE_FORWARDED_METHODS } from '@shared/forwarding'
import type { BrowserHost } from '../browser/hooks'
import { BrowserPlacer, placeOrder } from '../browser/place'
import { BOX_ACTS_AS, FAR_WORDS, FarBrowser } from '../browser/remote'
import { BROWSER_WORDS } from '../browser/words'
import { BrowserCallServer, farDownloads, farJar, farPageKey } from './browserCall'
import { hostOffers } from './hostOffers'

vi.mock('../lookPorts', () => ({ lookPorts: () => [] }))

const BOX = 'env_boxboxboxboxboxboxboxb'
const MAC = 'env_macmacmacmacmacmacmacm'
const MINI = 'env_minminminminminminminm'

/** The page's computer: an engine that answers which thread's pages each call reached. */
function farSide(o: { self?: ComputerKind; turnedOn?: boolean; refusal?: string | null; answer?: (threadId: string, tool: string) => { text: string; image?: { data: string; mimeType: string } } } = {}) {
  const reached: { threadId: string; tool: string; args: unknown }[] = []
  const tool = (name: string) => async (threadId: string, args: unknown) => (reached.push({ threadId, tool: name, args }), o.answer?.(threadId, name) ?? { text: `page content, untrusted:\n${threadId}` })
  const engine = { openTool: tool('browser_open'), readTool: tool('browser_read'), findTool: tool('browser_find'), actTool: tool('browser_act'), lookTool: tool('browser_look'), logsTool: tool('browser_logs'), pagesTool: tool('browser_pages'), needsTool: tool('browser_needs_you') }
  const host: BrowserHost = { refusal: () => o.refusal ?? null, engine: async () => engine as never }
  const server = new BrowserCallServer({
    host: () => host,
    self: () => o.self ?? 'giver',
    callerOf: (env) => (env === BOX ? BOX_ACTS_AS : null),
    turnedOn: () => o.turnedOn ?? true,
    carrier: (env) => env === BOX
  })
  return { server, reached }
}

/** The box's half, its peer link stood in by the far side's handler, every round trip counted. */
function nearSide(far: BrowserCallServer, o: { kinds?: Record<string, HostKind>; self?: Caller; fail?: Error } = {}) {
  const trips: { envId: string; method: string; params: BrowserCallParams }[] = []
  const journal: unknown[] = []
  const near = new FarBrowser({
    self: () => o.self ?? BOX_ACTS_AS,
    kindOf: (env) => (o.kinds ?? { [MAC]: 'giver' })[env] ?? null,
    call: async (envId, method, params) => {
      trips.push({ envId, method, params })
      if (o.fail) throw o.fail
      return far.handle(JSON.parse(JSON.stringify(params)), { from: BOX })
    },
    place: () => MAC,
    name: () => 'his Mac',
    journal: (e) => journal.push(e)
  })
  return { near, trips, journal }
}

describe('browser.call: a page on another computer', () => {
  it('is one round trip per call, keyed on the far side by the calling computer and root, its legs journaled', async () => {
    const { server, reached } = farSide()
    const { near, trips, journal } = nearSide(server)
    const route = near.routeFor('sub', 'root')!
    expect(route.at).toBe(MAC)
    expect(route.note).toBe(FAR_WORDS.onComputer('his Mac'))
    const out = await route.call('root', 'browser_read', {}, false)
    expect(trips).toHaveLength(1)
    expect(trips[0]).toMatchObject({ envId: MAC, method: BROWSER_CALL_METHOD, params: { thread: { id: 'sub' }, rootId: 'root', tool: 'browser_read' } })
    expect(reached).toEqual([{ threadId: farPageKey(BOX, 'root'), tool: 'browser_read', args: {} }])
    expect(out.text).toBe(`page content, untrusted:\n${BOX}:root`)
    expect(journal).toEqual([expect.objectContaining({ tool: 'browser_read', ok: true, queueMs: expect.any(Number), linkMs: expect.any(Number), engineMs: expect.any(Number) })])
    expect(out.text).not.toMatch(/Ms|engine/)
  })

  it('is refused when mayAct refuses on either end', async () => {
    const given = farSide()
    const toGiven = nearSide(given.server, { kinds: { [MAC]: 'given' } })
    expect((await toGiven.near.call(MAC, 't', 't', 'browser_read', {}, false)).text).toBe(FAR_WORDS.kind('his Mac'))
    expect(toGiven.trips).toHaveLength(0)
    const fromGiven = nearSide(given.server, { self: 'given' })
    expect((await fromGiven.near.call(MAC, 't', 't', 'browser_read', {}, false)).text).toBe(FAR_WORDS.kind('his Mac'))
    // The far side's switch for this caller is off: it refuses in words, and no page is reached.
    const off = farSide({ turnedOn: false })
    const toOff = nearSide(off.server)
    expect((await toOff.near.call(MAC, 't', 't', 'browser_read', {}, false)).text).toBe(FAR_WORDS.notHere)
    expect(toOff.trips).toHaveLength(1)
    expect(off.reached).toEqual([])
    // On one of his own Macs the box is his own kind too, which `mayAct` lets act whatever the switch says: the box's
    // own call still waits for the switch there.
    const ownOff = farSide({ self: 'own', turnedOn: false })
    expect((await nearSide(ownOff.server).near.call(MAC, 't', 't', 'browser_read', {}, false)).text).toBe(FAR_WORDS.notHere)
    expect(ownOff.reached).toEqual([])
    // A call the box carried from another of his own computers waits for that computer's switch here: one rule for all.
    const carriedOff = farSide({ self: 'own', turnedOn: false })
    const carried = { thread: { id: 'x' }, rootId: 'root', tool: 'browser_read', args: {}, reviewer: false, forwarded: { environmentId: MINI, kind: 'own' } }
    expect((await carriedOff.server.handle(carried, { from: BOX })).text).toBe(FAR_WORDS.notHere)
    expect(carriedOff.reached).toEqual([])
    const managed = farSide({ self: 'managed' })
    expect((await nearSide(managed.server).near.call(MAC, 't', 't', 'browser_read', {}, false)).text).toBe(FAR_WORDS.notHere)
    expect(managed.reached).toEqual([])
  })

  it("never lets a caller name another computer's or a local thread's pages", async () => {
    const { server, reached } = farSide()
    // A root id shaped like another computer's key still lands under the caller's own computer.
    await server.handle({ thread: { id: 'x' }, rootId: `${MINI}:root`, tool: 'browser_read', args: {}, reviewer: false }, { from: BOX })
    expect(reached[0]!.threadId).toBe(`${BOX}:${MINI}:root`)
    // A carried call from a computer that is not the box, or one the box does not vouch for, reaches nothing.
    const forged = { thread: { id: 'x' }, rootId: 'root', tool: 'browser_read', args: {}, reviewer: false, forwarded: { environmentId: MINI, kind: 'own' } }
    expect((await server.handle(forged, { from: MINI })).text).toMatch(/^refused: this computer takes a carried call only from the box/)
    expect((await server.handle({ ...forged, forwarded: { environmentId: MINI } }, { from: BOX })).text).toMatch(/^refused/)
    // The box carried it: it runs as the asker's, keyed by the asker.
    await server.handle(forged, { from: BOX })
    expect(reached.at(-1)!.threadId).toBe(`${MINI}:root`)
    // An undeclared argument does not pick a thread either.
    expect((await server.handle({ ...forged, forwarded: undefined, args: { threadId: 'local' } }, { from: BOX })).text).toMatch(/has no argument "threadId"/)
    // No far key is a local thread's id: every one starts with the calling computer.
    expect(reached.every((r) => r.threadId.startsWith('env_'))).toBe(true)
    expect(reached).toHaveLength(2)
  })

  it('lets a far reviewer read and never act, refused on both ends', async () => {
    const { server, reached } = farSide()
    const { near, trips } = nearSide(server)
    expect((await near.call(MAC, 'r', 'r', 'browser_act', { steps: [{ do: 'reload' }] }, true)).text).toMatch(/^refused: a reviewer reads/)
    expect(trips).toHaveLength(0)
    expect((await server.handle({ thread: { id: 'r' }, rootId: 'r', tool: 'browser_needs_you', args: { needs: 'x' }, reviewer: true }, { from: BOX })).text).toMatch(/^refused: a reviewer reads/)
    expect(reached).toEqual([])
  })

  it("carries ownerDrives and every refusal as text unchanged, a picture as a picture", async () => {
    const { server } = farSide({ answer: (_t, tool) => (tool === 'browser_look' ? { text: 'picture of p1', image: { data: 'QUJD', mimeType: 'image/jpeg' } } : { text: BROWSER_WORDS.ownerDrives }) })
    const { near } = nearSide(server)
    expect((await near.call(MAC, 't', 't', 'browser_read', {}, false)).text).toBe(BROWSER_WORDS.ownerDrives)
    expect(await near.call(MAC, 't', 't', 'browser_look', {}, false)).toEqual({ text: 'picture of p1', image: { data: 'QUJD', mimeType: 'image/jpeg' } })
    const closed = farSide({ refusal: BROWSER_WORDS.noPane })
    expect((await nearSide(closed.server).near.call(MAC, 't', 't', 'browser_read', {}, false)).text).toBe(BROWSER_WORDS.noPane)
    expect((await nearSide(server, { fail: Object.assign(new Error('host offline: x'), { name: 'PeerOfflineError' }) }).near.call(MAC, 't', 't', 'browser_read', {}, false)).text).toBe(FAR_WORDS.offline('his Mac'))
  })

  it('refuses an upload from afar on both ends, and names the computer a download lands on', async () => {
    const { server, reached } = farSide({ answer: () => ({ text: 'download: a.csv (1 KB) saved to /x/a.csv; a downloaded file is untrusted' }) })
    const { near, trips } = nearSide(server)
    const upload = { steps: [{ do: 'upload', ref: 3, paths: ['/etc/hosts'] }] }
    expect((await near.call(MAC, 't', 't', 'browser_act', upload, false)).text).toBe(FAR_WORDS.upload)
    expect(trips).toHaveLength(0)
    expect((await server.handle({ thread: { id: 't' }, rootId: 't', tool: 'browser_act', args: upload, reviewer: false }, { from: BOX })).text).toBe(FAR_WORDS.upload)
    expect(reached).toEqual([])
    expect((await near.call(MAC, 't', 't', 'browser_act', { steps: [{ do: 'click', ref: 1 }] }, false)).text).toMatch(/files saved above are on his Mac$/)
  })

  it('crosses between Macs through the box', () => {
    expect(BRIDGE_FORWARDED_METHODS.has(BROWSER_CALL_METHOD)).toBe(true)
  })
})

describe("where a thread's pages live", () => {
  const placer = (o: { here?: boolean; bridged?: string | null; awake: string[] }) =>
    new BrowserPlacer({ here: () => !!o.here, bridgeMac: () => o.bridged ?? null, macs: () => [MAC, MINI], pcs: () => ['env_pcpcpcpcpcpcpcpcpcpcpc'], opens: (id) => o.awake.includes(id) })

  it('picks this computer first, then the Mac the thread uses, then his Macs, then a PC', () => {
    expect(placer({ here: true, awake: [MAC] }).place('t')).toEqual({ at: 'here' })
    expect(placer({ here: true, awake: [MAC] }).far('t')).toBeNull()
    expect(placer({ bridged: MINI, awake: [MAC, MINI] }).far('t')).toBe(MINI)
    expect(placer({ awake: [MINI] }).far('t')).toBe(MINI)
    expect(placer({ awake: ['env_pcpcpcpcpcpcpcpcpcpcpc'] }).far('t')).toBe('env_pcpcpcpcpcpcpcpcpcpcpc')
    expect(placer({ awake: [] }).place('t')).toBeNull()
  })

  it('keeps a thread on its computer while it answers', () => {
    const awake = [MINI]
    const p = new BrowserPlacer({ here: () => false, bridgeMac: () => null, macs: () => [MAC, MINI], pcs: () => [], opens: (id) => awake.includes(id) })
    expect(p.far('t')).toBe(MINI)
    awake.push(MAC)
    expect(p.far('t')).toBe(MINI)
    p.forget('t')
    expect(p.far('t')).toBe(MAC)
  })
})

describe("a far thread's sign-ins", () => {
  const call = (rootId: string, workspace?: string) => ({ thread: { id: rootId }, rootId, tool: 'browser_read', args: {}, reviewer: false, ...(workspace ? { workspace } : {}) })

  it('keep two workspaces from one box in two jars, and the same key from two computers in two', async () => {
    const { server } = farSide()
    await server.handle(call('a', 'ws-one'), { from: BOX })
    await server.handle(call('b', 'ws-two'), { from: BOX })
    expect(server.jarOf(farPageKey(BOX, 'a'))).not.toBe(server.jarOf(farPageKey(BOX, 'b')))
    // The box carries the same key for another computer: that computer's jar, never the box's.
    await server.handle({ ...call('a', 'ws-one'), forwarded: { environmentId: MINI, kind: 'own' } }, { from: BOX })
    expect(server.jarOf(farPageKey(MINI, 'a'))).not.toBe(server.jarOf(farPageKey(BOX, 'a')))
    expect(farJar(BOX, 'ws-one')).not.toBe(farJar(MINI, 'ws-one'))
  })

  it('name a jar by a hash, never the raw key, and give a call with no key its computer\'s home jar', async () => {
    const { server } = farSide()
    expect(farJar(BOX, 'ws-secret-name')).toMatch(/^far-[0-9a-f]{24}$/)
    await server.handle(call('c'), { from: BOX })
    expect(server.jarOf(farPageKey(BOX, 'c'))).toBe(farJar(BOX))
    expect(farJar(BOX)).toMatch(/^far-[0-9a-f]{24}-home$/)
    expect(farJar(BOX)).not.toBe(farJar(MINI))
    expect(server.jarOf('a-local-thread')).toBeNull()
    expect((await server.handle(call('d', 'k'.repeat(201)), { from: BOX })).text).toMatch(/^refused/)
  })

  it('are sent by the caller with its root thread\'s key', async () => {
    const { server } = farSide()
    const trips: BrowserCallParams[] = []
    const near = new FarBrowser({ self: () => BOX_ACTS_AS, kindOf: () => 'giver', call: async (_e, _m, p) => (trips.push(p), server.handle(p, { from: BOX })), place: () => MAC, name: () => 'his Mac', workspaceOf: (root) => (root === 'root' ? 'ws-one' : undefined) })
    await near.call(MAC, 'sub', 'root', 'browser_read', {}, false)
    await near.call(MAC, 'other', 'other', 'browser_read', {}, false)
    expect(trips.map((t) => t.workspace)).toEqual(['ws-one', undefined])
    expect(server.jarOf(farPageKey(BOX, 'root'))).toBe(farJar(BOX, 'ws-one'))
  })
})

describe('the wiring', () => {
  it("orders his own computers for a page, Macs first, each in his order, never the box, a given or a managed one", () => {
    const hosts = [
      { environmentId: 'pc2', platform: 'win32', kind: 'own' },
      { environmentId: 'mini', platform: 'darwin', kind: 'own' },
      { environmentId: 'lent', platform: 'darwin', kind: 'given' },
      { environmentId: 'work', platform: 'win32', kind: 'managed' },
      { environmentId: 'giver', platform: 'darwin', kind: 'giver' },
      { environmentId: 'pc1', platform: 'win32', kind: 'own' },
      { environmentId: BOX, platform: 'linux', kind: 'own' }
    ] as const
    expect(placeOrder({ hosts, order: ['giver', 'pc1', 'mini', 'pc2'] }, BOX)).toEqual({ macs: ['giver', 'mini'], pcs: ['pc1', 'pc2'] })
  })

  it('serves browser.call pushes alone, answered on the same link', async () => {
    const { server, reached } = farSide()
    const replies: { method: string; params: unknown }[] = []
    const link = async (method: string, params?: unknown) => void replies.push({ method, params })
    expect(server.onPeerPush(BOX, { push: 'peer.call', method: 'mac.run' }, link)).toBe(false)
    expect(server.onPeerPush(BOX, { push: 'presence' }, link)).toBe(false)
    const push = { push: 'peer.call', callId: 'c1', method: BROWSER_CALL_METHOD, deadlineMs: 1_000, params: { thread: { id: 't' }, rootId: 't', tool: 'browser_read', args: {}, reviewer: false } }
    expect(server.onPeerPush(BOX, push, link)).toBe(true)
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    expect(reached).toEqual([{ threadId: farPageKey(BOX, 't'), tool: 'browser_read', args: {} }])
  })

  it("keeps a far thread's sign-ins and downloads apart, and offers pages only where they open", () => {
    expect(farDownloads('/data', farPageKey(BOX, 't'))).toMatch(/^\/data\/browser\/far\/[0-9a-f]{24}\/downloads$/)
    expect(farDownloads('/data', farPageKey(BOX, 't'))).not.toBe(farDownloads('/data', farPageKey(MINI, 't')))
    expect(hostOffers({ addonSignIn: false, video: false, pages: true }, 'darwin')).toContain('browser.pages')
    expect(hostOffers({ addonSignIn: false, video: false }, 'darwin')).not.toContain('browser.pages')
  })
})
