import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServerFrame } from '@shared/contract'
import type { MacBridgePush, MacBridgeRequest } from '@shared/contract-macbridge'
import { COMPUTER_SWITCH_PREFIX, MAC_COMPUTER_CODE_OFFER, MAC_COMPUTER_HOLD_OFFER, MAC_COMPUTER_OFFER } from '@shared/contract-maccomputer'
import { MAC_BRIDGE_OFFER } from '@shared/contract-macbridge'
import { CODE_LINES } from '@shared/computer/codeCard'
import type { SessionMeta } from '@shared/events'
import { ComputerBridge } from '../computer/bridge'
import { CODE_FIELD_POLL } from '../computer/codeAsk'
import { historyRoot } from '../computer/history'
import { PendingCalls } from '../computer/pending'
import { renderText, type ComputerToolOutcome } from '../computer/result'
import { computerHarness, type ComputerHarness } from '../computer/runHarness'
import { MacPause } from '../macPause'
import { MacBridge, POLICY_PREFIX, handleMacBridge } from './macBridge'
import { PeerCalls, handlePeerRequest } from './peerCalls'

/**
 * A box thread's one-time code on the Mac's card, the whole way (shared/computer/codeCard.ts, macComputer.ts askCode):
 * the box's bridge, the peer frames both ways, the Mac's bridge and its computer host on the fake service. He types
 * the code on the Mac and the Mac types it; it never crosses to the box. "probe" stands in for the code because the
 * fake's closing read prints it ("Hello from the probe"), as a code shows in the field it went into: every record
 * after the card is grepped for it.
 */

const BOX = 'env_box'
const MAC = 'env_mac'
const CODE = 'probe'
const ASK = { app: 'TextEdit', action: 'type', element: 3, code: true }
const ALL_OFFERS = [MAC_BRIDGE_OFFER, MAC_COMPUTER_OFFER, MAC_COMPUTER_HOLD_OFFER, MAC_COMPUTER_CODE_OFFER]

const harnesses: ComputerHarness[] = []
const closers: (() => void)[] = []
beforeEach(() => {
  CODE_FIELD_POLL.ms = 20
})
afterEach(async () => {
  CODE_FIELD_POLL.ms = 3_000
  for (const close of closers.splice(0)) close()
  for (const h of harnesses.splice(0)) await h.close()
})

const until = async (pred: () => boolean, label: string): Promise<void> => {
  const end = Date.now() + 8_000
  while (!pred()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** The box and the Mac joined as on the wire: every peer frame each way is kept, as JSON. */
function joined(opts: { env?: Record<string, string>; offers?: string[]; away?: boolean } = {}) {
  const macLog: string[] = []
  const mac = computerHarness({ history: true, log: (l) => void macLog.push(l), ...(opts.env ? { env: opts.env } : {}) })
  harnesses.push(mac)
  const settings = new Map<string, string>([
    [`${POLICY_PREFIX}${BOX}`, 'read'],
    [`${COMPUTER_SWITCH_PREFIX}${BOX}`, 'on']
  ])
  const macPushes: MacBridgePush[] = []
  const state = { away: opts.away ?? false }
  const mb = new MacBridge({
    environmentId: MAC,
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
    managedRoots: () => [],
    environments: () => [{ id: BOX, name: 'box' }],
    link: () => null,
    home: tmpdir(),
    log: (l) => void macLog.push(l),
    load: { sample: () => ({ load: 0, cores: 8 }), intervalMs: 0 },
    away: () => state.away,
    computerHost: () => ({ sessions: mac.sessions }),
    computerUnavailable: () => null
  })
  mb.subscribe((p) => void macPushes.push(p))

  const metas = new Map<string, SessionMeta>([['t1', { id: 't1', parentId: null, title: 'Sign in', status: 'running', permission: 'safe', archived: false } as SessionMeta]])
  const calls = new PeerCalls(BOX, () => {})
  const frames: string[] = []
  const peer = (req: Parameters<typeof handlePeerRequest>[2]): void => {
    frames.push(JSON.stringify(req))
    void handlePeerRequest(calls, socket, req)
  }
  const serve = async (f: Extract<MacBridgePush, { push: 'peer.call' }>): Promise<void> => {
    // a call's progress frames count from 0 (peerCalls.ts)
    let seq = 0
    try {
      const result = await mb.handle(f.method as never, f.params, {
        from: BOX,
        deadlineAt: Date.now() + f.deadlineMs,
        callId: f.callId,
        progress: (chunk) => peer({ method: 'peer.progress', params: { callId: f.callId, seq: seq++, chunk } } as never)
      })
      peer({ method: 'peer.reply', params: { callId: f.callId, ok: true, result } } as never)
    } catch (err) {
      peer({ method: 'peer.reply', params: { callId: f.callId, ok: false, error: err instanceof Error ? err.message : String(err) } } as never)
    }
  }
  const socket = {
    connection: 1,
    keyId: 'k',
    remote: true,
    send: (frame: ServerFrame) => {
      frames.push(JSON.stringify(frame))
      if ('push' in frame && frame.push === 'peer.call') void serve(frame as Extract<MacBridgePush, { push: 'peer.call' }>)
    }
  }
  void handlePeerRequest(calls, socket, { method: 'peer.register', params: { from: MAC, offers: opts.offers ?? ALL_OFFERS } } as never)

  const boxLog: string[] = []
  const boxRows: string[] = []
  const landingRoot = join(mac.landingRoot, 'box')
  const bridge = new ComputerBridge({
    calls,
    macPeerOf: (id) => (metas.has(id) ? MAC : null),
    pause: new MacPause({ sessions: { get: (id) => metas.get(id) ?? null }, calls, log: (l) => void boxLog.push(l) }),
    sessions: { get: (id) => metas.get(id) ?? null, list: () => [...metas.values()] },
    store: { getSetting: () => null, setSetting: () => undefined },
    landing: (s) => join(landingRoot, s.id),
    macName: () => 'Studio',
    resources: { recordComputer: () => undefined, computerEnded: () => undefined },
    held: (id, line) => void boxLog.push(`held ${id} ${line}`),
    log: (l) => void boxLog.push(l),
    span: (l) => void boxLog.push(l)
  })
  bridge.onRows((rows) => void boxRows.push(JSON.stringify(rows)))
  const pending = new PendingCalls({ timings: { answerMs: 150, waitMs: 5_000, unreadMs: 60_000 } })
  // the rows moved: a held call looks at its hold again (index.ts wires the same)
  bridge.onRows(() => pending.poke())
  closers.push(() => {
    pending.closeAll()
    bridge.close()
    mb.close?.()
  })
  /** A box call as a Codex thread makes it: through the held-call store, so a card answers with an id in time. */
  const start = (tool: string, args: Record<string, unknown>): Promise<ComputerToolOutcome> =>
    pending.start(
      { threadId: 't1', what: null, holdWords: () => bridge.holdWords('t1'), run: ({ signal, reader }) => bridge.run({ threadId: 't1', signal, reader }, tool, args) },
      new AbortController().signal
    )
  const result = (id: string): Promise<ComputerToolOutcome> => pending.result('t1', id, false, new AbortController().signal)
  const codeCards = (): MacBridgeRequest[] => mb.pending().filter((r) => r.code)
  const give = (id: string, code: string): unknown => {
    const res = handleMacBridge({ id: 'r1', method: 'macBridge.code', params: { id, code } } as never, mb)
    return res.handled ? res.result : null
  }
  const acts = () => mac.requests().filter((r) => r.method === 'action.run' || r.method === 'action.batch')
  /** What the Mac's journal wrote of call `n` of the box thread's session: its records and its kept read text. */
  const journal = (n: number): string => {
    const out: string[] = []
    const walk = (dir: string): void => {
      if (!existsSync(dir)) return
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name === 'log.jsonl') out.push(...readFileSync(path, 'utf8').split('\n').filter((l) => l.includes(`"n":${n},`)))
        else if (name.startsWith(`${n}.`) && !/\.(jpg|png)$/.test(name)) out.push(readFileSync(path, 'utf8'))
      }
    }
    walk(historyRoot(mac.dataDir))
    return out.join('\n')
  }
  /** Every record kept from here on, to be grepped. */
  const mark = () => {
    const at = { frames: frames.length, macPushes: macPushes.length, macLog: macLog.length, boxLog: boxLog.length, boxRows: boxRows.length }
    return (): Record<string, string> => ({
      frames: frames.slice(at.frames).join('\n'),
      macPushes: JSON.stringify(macPushes.slice(at.macPushes)),
      macLog: macLog.slice(at.macLog).join('\n'),
      boxLog: boxLog.slice(at.boxLog).join('\n'),
      boxRows: boxRows.slice(at.boxRows).join('\n')
    })
  }
  /** The pictures landed under the box thread. */
  const boxPictures = (): number => {
    const dir = join(landingRoot, 't1')
    return existsSync(dir) ? readdirSync(dir).filter((f) => /\.(jpg|png)$/.test(f)).length : 0
  }
  return { mac, mb, bridge, state, frames, start, result, codeCards, give, acts, journal, mark, boxPictures }
}

const heldId = (o: ComputerToolOutcome): string => {
  const id = /computer_result with id "([^"]+)"/.exec(renderText(o))?.[1]
  if (!id) throw new Error(`not a held answer: ${renderText(o)}`)
  return id
}

describe("a box thread's code card on the Mac", () => {
  it('asks him on the Mac, holds the call in time, types his code there, and the code reaches the box in nothing', async () => {
    const j = joined()
    expect(renderText(await j.start('computer_observe', { app: 'TextEdit' }))).toContain('TextEdit')
    const kept = j.mark()
    const picturesBefore = j.boxPictures()
    const first = await j.start('computer_act', ASK)
    // the card holds the call: a Codex or Muse thread gets an id at once, not a tool call that never answers
    const id = heldId(first)
    await until(() => j.codeCards().length === 1, 'the code card')
    const card = j.codeCards()[0]!
    expect(card).toMatchObject({ kind: 'computer', sessionId: 't1', hostName: 'box', code: { app: 'TextEdit', site: 'Untitled', field: 'text area' } })
    expect(existsSync(card.code!.picture!.path)).toBe(true)
    // the box's row says a card waits on the Mac
    await until(() => j.bridge.rows().find((r) => r.threadId === 't1')?.asking !== undefined, "the box's row")
    // Allow is no answer: only his code is
    expect(() => j.mb.decide(card.id, true)).toThrow('this card takes the code itself')
    expect(j.give(card.id, CODE)).toEqual({ taken: true })
    const out = await j.result(id)
    expect(out.isError).toBe(false)
    // the Mac's service typed it, into the field the card named
    expect(j.acts().at(-1)!.params.action).toEqual({ action: 'type', element: 3, text: CODE })
    const said = renderText(out)
    expect(said).toContain('type ‹5 characters› into [3]')
    expect(said).not.toContain(CODE)
    expect(out.shots).toHaveLength(0)
    // nothing of the call landed on the box: no picture of the field
    expect(j.boxPictures()).toBe(picturesBefore)
    await until(() => j.journal(2).includes('"r":"end"'), "the Mac's journal end")
    const records: Record<string, string> = { ...kept(), journal: j.journal(2) }
    expect(records.frames).toContain('mac.computer')
    expect(records.journal).toContain('"r":"start"')
    for (const [where, text] of Object.entries(records)) expect(text.includes(CODE), `${where} holds the code`).toBe(false)
    expect(j.codeCards()).toHaveLength(0)
  })

  it('Away and Full access never answer it; the flip to Away leaves it waiting', async () => {
    const j = joined({ away: true })
    await j.start('computer_observe', { app: 'TextEdit' })
    const id = heldId(await j.start('computer_act', ASK))
    await until(() => j.codeCards().length === 1, 'the code card')
    j.mb.awayChanged(['code', 'work'])
    await new Promise((r) => setTimeout(r, 100))
    expect(j.codeCards()).toHaveLength(1)
    expect(j.acts()).toHaveLength(0)
    j.mb.decide(j.codeCards()[0]!.id, false)
    expect(renderText(await j.result(id))).toBe(CODE_LINES.declined)
  })

  it('Deny types nothing and the thread hears to stop there', async () => {
    const j = joined()
    await j.start('computer_observe', { app: 'TextEdit' })
    const id = heldId(await j.start('computer_act', ASK))
    await until(() => j.codeCards().length === 1, 'the code card')
    j.mb.decide(j.codeCards()[0]!.id, false)
    expect(renderText(await j.result(id))).toBe(CODE_LINES.declined)
    expect(j.acts()).toHaveLength(0)
  })

  it('lapses when the field goes: the card leaves the Mac and the thread hears it plainly', async () => {
    const j = joined({ env: { FAKE_FIELD_GONE: '1' } })
    await j.start('computer_observe', { app: 'TextEdit' })
    const first = await j.start('computer_act', ASK)
    const said = renderText(first).startsWith('Held') ? renderText(await j.result(heldId(first))) : renderText(first)
    expect(said).toBe(CODE_LINES.lapsed)
    expect(j.codeCards()).toHaveLength(0)
    expect(j.acts()).toHaveLength(0)
  })

  it('a password field stays his: no card on the Mac', async () => {
    const j = joined({ env: { FAKE_PASSWORD: '1' } })
    await j.start('computer_observe', { app: 'TextEdit' })
    expect(renderText(await j.start('computer_act', ASK))).toBe(CODE_LINES.password('[3] password "Password"'))
    expect(j.codeCards()).toHaveLength(0)
    expect(j.acts()).toHaveLength(0)
  })

  it('a Mac that does not offer the card is sent no call, and the thread hears to ask him in words', async () => {
    const j = joined({ offers: [MAC_BRIDGE_OFFER, MAC_COMPUTER_OFFER, MAC_COMPUTER_HOLD_OFFER] })
    await j.start('computer_observe', { app: 'TextEdit' })
    const sent = j.frames.length
    expect(renderText(await j.start('computer_act', ASK))).toBe(CODE_LINES.bridged)
    expect(j.frames.slice(sent).some((f) => f.includes('mac.computer'))).toBe(false)
  })

  it('a code for a card no longer waiting is not taken', async () => {
    const j = joined()
    expect(j.give('mb_gone', CODE)).toEqual({ taken: false })
  })
})
