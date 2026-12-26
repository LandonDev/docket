import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServerFrame } from '@shared/contract'
import type { MacBridgePush } from '@shared/contract-macbridge'
import { COMPUTER_SWITCH_PREFIX } from '@shared/contract-maccomputer'
import type { OutboxItem } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import { ComputerBridge } from '../computer/bridge'
import { configureHeldComputer, HELD_UNAVAILABLE } from '../computer/run'
import { ComputerService } from '../computer/service'
import { ComputerSessions } from '../computer/sessions'
import { type BoxChromium, findChromium } from '../browser/box/chromium'
import { BoxComputerService, inProcessSpawn } from '../browser/box/service'
import { serveTestSite, type TestSite } from '../browser/box/testSite'
import { testBrowser } from '../browser/box/testTools'
import { MacPause } from '../macPause'
import { cast, makeRig, type Rig } from '../work/outbox/rig'
import { MacBridge, POLICY_PREFIX } from './macBridge'
import { pressedHere } from './macComputer'
import { handlePeerRequest, PeerCalls } from './peerCalls'

/**
 * A job's thread on one computer working another's screen (docs/agents/computer-use.md "A send prepared on a Mac"):
 * the real Outbox where the thread runs, the real bridge, the real far half, and a real Chromium for the far screen.
 * Its submit waits here; his press runs that one step there, once; a page that moved on is out of date.
 */

const bin = findChromium()
const d = bin && process.platform === 'linux' ? describe : describe.skip
const MAC = 'env_mac'

describe("his press as the far computer's own run reads it", () => {
  const said = { mark: 'm', targets: [], confirm: 'Send', boot: 'b1', windowId: 7 }
  it('goes to the window by its id in the run that read it, and by its title alone once that computer started again', () => {
    expect(pressedHere(said, 'b1')).toEqual({ mark: 'm', targets: [], confirm: 'Send', windowId: 7 })
    expect(pressedHere(said, 'b2')).toEqual({ mark: 'm', targets: [], confirm: 'Send', rebuilt: true })
  })
})

d("a submit on another computer's screen, held where the thread runs", () => {
  let rig: Rig
  let site: TestSite
  let browser: BoxChromium
  let far: ComputerSessions
  let bridge: ComputerBridge
  let pause: MacPause
  let calls: PeerCalls
  let away = false
  const out: Extract<MacBridgePush, { push: 'peer.call' }>[] = []
  const settings = new Map([[`${POLICY_PREFIX}env_box`, 'read'], [`${COMPUTER_SWITCH_PREFIX}env_box`, 'on']])
  let register: (offers: string[]) => void
  const OFFERS = ['mac-bridge', 'computer', 'computer-hold', 'computer-keeps']

  beforeAll(async () => {
    rig = await makeRig()
    cast(rig)
    rig.thread('t-repo', { workspaceId: 'ws-code', linkFrom: { by: 'thread', host: 'env_box', workspaceId: 'ws-purdue', projectSector: 'purdue' } } as Partial<SessionMeta>)
    site = await serveTestSite()
    const made = testBrowser(join(rig.dir, 'far'), bin!)
    browser = made.browser
    const service = new ComputerService({ dataDir: join(rig.dir, 'far', 'computer'), bin: () => 'box-browser', spawn: inProcessSpawn(() => new BoxComputerService({ browser: made.link })) })
    const store = { getSetting: () => null, setSetting: () => {} } as never
    // the far computer has no row of the thread: only the call says it is a job's
    far = new ComputerSessions({ service, registry: { get: () => null, requestApproval: async () => true, awayFor: () => away }, store, dataDir: join(rig.dir, 'far', 'computer'), landing: (id) => join(rig.dir, 'far', 'landing', id.replace(/\W/g, '_')), log: () => {} })
    const mac = new MacBridge({
      environmentId: MAC,
      store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) },
      managedRoots: () => [],
      environments: () => [{ id: 'env_box', name: 'box' }],
      link: () => null,
      home: rig.dir,
      log: () => {},
      load: { sample: () => ({ load: 0, cores: 8 }), intervalMs: 0 },
      away: () => away,
      computerHost: () => ({ sessions: far }),
      computerUnavailable: () => null
    })
    calls = new PeerCalls('env_box', () => {})
    const socket = {
      connection: 1,
      keyId: 'k',
      remote: true,
      send: (frame: ServerFrame) => {
        if (!('push' in frame) || frame.push !== 'peer.call') return
        const push = frame as Extract<MacBridgePush, { push: 'peer.call' }>
        out.push(push)
        void mac.handle(push.method as never, push.params as never, { from: 'env_box', deadlineAt: Date.now() + 120_000, callId: push.callId }).then(
          (result) => handlePeerRequest(calls, socket, { method: 'peer.reply', params: { callId: push.callId, ok: true, result } } as never),
          (err: Error) => handlePeerRequest(calls, socket, { method: 'peer.reply', params: { callId: push.callId, ok: false, error: err.message } } as never)
        )
      }
    }
    register = (offers) => void handlePeerRequest(calls, socket, { method: 'peer.register', params: { from: MAC, offers } } as never)
    pause = new MacPause({ sessions: { get: (id) => rig.sessions.get(id) ?? null }, calls, log: () => {} })
    bridge = new ComputerBridge({
      calls,
      macPeerOf: () => MAC,
      pause,
      sessions: { get: (id) => rig.sessions.get(id) ?? null, list: () => [...rig.sessions.values()] },
      store,
      landing: (s) => join(rig.dir, 'landing', s.id),
      macName: () => 'Studio',
      log: () => {}
    })
    configureHeldComputer('mac', { unavailable: (m) => bridge.heldUnavailable(m), run: (id, tool, args, pressed, m) => bridge.press(id, tool as never, args, pressed, m!) })
  }, 30_000)

  beforeEach(() => {
    away = false
    register(OFFERS)
    site.posts.length = 0
  })

  afterAll(async () => {
    configureHeldComputer('mac', null)
    bridge?.close()
    await browser?.stop()
    await site?.close()
    await rig?.close()
  })

  const run = (tool: string, args: Record<string, unknown>, id = 't-work') => bridge.run({ threadId: id, permission: () => 'auto' }, tool, args)
  const refOf = (text: string, re: RegExp): number => Number(/\[(\d+)\]/.exec(text.split('\n').find((l) => re.test(l)) ?? '')?.[1])
  /** A page just opened there, read until it has drawn the control: its number. */
  const shown = async (window: string, re: RegExp, id = 't-work'): Promise<number> => {
    for (let i = 0; i < 100; i++) {
      const at = refOf((await run('computer_observe', { app: 'Chromium', window }, id)).body ?? '', re)
      if (at) return at
      await new Promise((r) => setTimeout(r, 50))
    }
    throw new Error(`${window} never showed ${re}`)
  }
  /** The form's last screen open there, its submit clicked by the thread. */
  const submit = async (amount: string, id = 't-work') => {
    await run('computer_apps', { launch: 'Chromium', open: [`${site.url}/review?name=Dana&amount=${amount}`] }, id)
    return run('computer_act', { app: 'Chromium', window: 'Review expense', action: 'left_click', element: await shown('Review expense', /button "Submit expense"/, id) }, id)
  }
  const send = (item: OutboxItem) => rig.rpc<OutboxItem>('work.outbox.send', { ref: item.ref })

  it("waits in the Outbox here with the far window's picture, through Away, and goes once on his press", async () => {
    const held = await submit('42')
    expect(held.isError, held.body ?? '').toBe(false)
    expect(held.body).toMatch(/^Held as item \d+: Submit in Chromium.* on Studio/)
    away = rig.away.enabled = true
    const [item] = await rig.waiting()
    expect(item).toMatchObject({ kind: 'computer.act', state: 'live', sessionId: 't-work', sector: 'purdue' })
    const payload = item!.payload as { via: string; mac: { id: string; name: string }; picture: { path?: string } | null }
    expect(payload).toMatchObject({ via: 'mac', mac: { id: MAC, name: 'Studio' } })
    const whole = await rig.rpc<OutboxItem>('work.outbox.get', { ref: item!.ref })
    expect((whole.payload as { picture: { data?: string } }).picture.data).toBeTruthy()
    // no picture of it stays on the far computer
    expect(existsSync(join(rig.dir, 'far', 'landing', `env_box_t_work`, '0001.jpg'))).toBe(false)
    expect(site.posts).toEqual([])
    // a paused thread, or one that moved on, does not stop his press
    pause.onStatus('t-work', 'paused')
    expect(await send(item!)).toMatchObject({ state: 'sent', decidedBy: 'owner' })
    pause.onStatus('t-work', 'running')
    expect(site.posts).toEqual(['/done'])
    expect(await send(item!)).toMatchObject({ state: 'sent' })
    expect(site.posts).toEqual(['/done'])
    rig.away.enabled = false
  }, 60_000)

  it("holds a repo thread of the job the same way, and a form that changed since is refused in words, never pressed", async () => {
    await run('computer_apps', { launch: 'Chromium', open: [`${site.url}/chat`] }, 't-repo')
    const text = (await run('computer_observe', { app: 'Chromium' }, 't-repo')).body!
    const box = refOf(text, /text area "Message"/)
    await run('computer_act', { app: 'Chromium', action: 'set_value', element: box, value: 'Nine works' }, 't-repo')
    expect((await run('computer_act', { app: 'Chromium', action: 'left_click', element: refOf(text, /button "Send"/) }, 't-repo')).body).toMatch(/^Held as item/)
    const item = (await rig.waiting()).find((i) => i.sessionId === 't-repo')!
    // the words change after he was shown them
    await run('computer_act', { app: 'Chromium', action: 'set_value', element: box, value: 'Ten works' }, 't-repo')
    const after = await send(item).catch((e: Error) => e)
    const row = await rig.rpc<OutboxItem>('work.outbox.get', { ref: item.ref })
    expect(row.state, String(after)).toBe('stale')
    expect(row.error).toMatch(/no longer holds what was shown.*Nothing was sent/)
    expect(site.posts).toEqual([])
  }, 60_000)

  it('a question his press opened there that names somebody else waits here as an item of its own, with its own step', async () => {
    await run('computer_apps', { launch: 'Chromium', open: [`${site.url}/people`] })
    expect((await run('computer_act', { app: 'Chromium', window: 'Team', action: 'left_click', element: await shown('Team', /button "Remove"/) })).body).toMatch(/^Held as item/)
    const first = (await rig.waiting()).at(-1)!
    expect(await send(first)).toMatchObject({ state: 'sent' })
    expect(site.posts).toEqual([])
    const next = (await rig.waiting()).at(-1)!
    expect(next.n).toBeGreaterThan(first.n!)
    expect(next.payload).toMatchObject({ via: 'mac', label: 'Remove', title: expect.stringContaining('Remove Sam?'), args: { action: 'left_click' }, picture: { mimeType: expect.any(String) } })
    expect(await send(next)).toMatchObject({ state: 'sent' })
    expect(site.posts).toEqual(['/removed-Sam'])
  }, 60_000)

  it('says so when that computer is not awake, and the same press goes once it is', async () => {
    await submit('9')
    const item = (await rig.waiting()).at(-1)!
    calls.drop(1)
    await send(item).catch(() => undefined)
    expect(await rig.rpc<OutboxItem>('work.outbox.get', { ref: item.ref })).toMatchObject({ state: 'failed', error: 'Studio is not awake and linked now. Press again once it is.' })
    expect(site.posts).toEqual([])
    register(OFFERS)
    expect(await send(item)).toMatchObject({ state: 'sent' })
    expect(site.posts).toEqual(['/done'])
  }, 60_000)

  it('is refused as before where that computer cannot hand a step back, and pay stays denied under Away', async () => {
    register(['mac-bridge', 'computer', 'computer-hold'])
    const old = await submit('1')
    expect(old).toMatchObject({ isError: true, body: HELD_UNAVAILABLE })
    expect((out.at(-1)!.params as { args: { hold?: unknown } }).args.hold).toEqual({ work: true })
    register(OFFERS)
    away = true
    const paid = await run('computer_act', { app: 'Chromium', action: 'left_click', coordinate: [5, 5], confirm: { kind: 'pay', what: 'Pays 12 dollars' } })
    expect(paid.isError).toBe(true)
    expect(paid.body).toMatch(/away/)
    expect(site.posts).toEqual([])
  }, 60_000)
})
