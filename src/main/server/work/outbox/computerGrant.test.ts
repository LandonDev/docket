import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GrantOffer, OutboxGrant, OutboxItem } from '@shared/contract-work-outbox'
import { configureHeldComputer, type HeldComputer } from '../../computer/run'
import { computerGrantFits, computerMatcherOf, type ComputerActPayload } from './computerGrant'
import { EARN_AT_COMPUTER, earnedOf } from './earned'
import { cast, makeRig, type Rig } from './rig'
import { UPLOAD_RUNS } from './words'

/**
 * A grant on a computer act (docs/agents/work-outbox.md "Offered grants"): the case he met was 21 role-member removals
 * in one Discord server, each a card he pressed. After a few presses of the same Remove in the same window and thread,
 * the hold offers to stop holding it there; never for money, never past the step the host read.
 */

const remove = (over: Partial<ComputerActPayload> = {}): ComputerActPayload => ({
  tool: 'computer_act',
  args: { app: 'Discord', action: 'left_click', element: 2422, confirm: { kind: 'delete', what: 'Remove unimoro from the Club Leadership role' } },
  app: { name: 'Discord', bundleId: 'discord.exe' },
  window: 'Roles | Purdue Esports - Discord',
  why: 'screen',
  label: 'Remove',
  title: 'Remove in Discord, window "Roles | Purdue Esports - Discord" (click button "Remove")',
  read: { step: 0, why: 'control', label: 'Remove', on: 'button "Remove"' },
  picture: null,
  mark: 'm1',
  targets: [{ step: 0, param: 'element', sig: '[["button","Remove"]]', ordinal: 0, count: 1 }],
  via: 'vm',
  thread: 't-work',
  ...over
})

describe('what a computer act earns', () => {
  it('the same control in the same window, app, computer and thread', () => {
    expect(computerMatcherOf(remove())).toEqual({ thread: 't-work', via: 'vm', app: 'discord.exe', window: 'Roles | Purdue Esports - Discord', why: 'screen', label: 'Remove', on: 'button "Remove"' })
    // another member's Remove in the same window is the same act: the element's number and the model's words are not bound
    const other = remove({ args: { app: 'Discord', action: 'left_click', element: 966 } })
    expect(earnedOf('computer.act', other)!.key).toBe(earnedOf('computer.act', remove())!.key)
    for (const changed of [remove({ thread: 't-other' }), remove({ window: 'Integrations | Purdue Esports - Discord' }), remove({ via: undefined }), remove({ read: { step: 0, why: 'control', label: 'Remove', on: 'button "Remove App"' } })])
      expect(earnedOf('computer.act', changed)!.key).not.toBe(earnedOf('computer.act', remove())!.key)
  })

  it("a call held on the model's own flag earns by the flag, for a removal or a post alone", () => {
    const flagged = remove({ tool: 'computer_batch', why: 'flag', label: 'Delete', read: null, args: { app: 'Discord', actions: [{ action: 'left_click', element: 201 }, { action: 'left_click', element: 204 }], confirm: { kind: 'delete', what: 'Remove two from Club Leadership' } } })
    expect(computerMatcherOf(flagged)).toMatchObject({ why: 'flag', label: 'Delete', on: 'flag:delete' })
    for (const kind of ['account', 'install', 'security', 'personal_data', 'upload'])
      expect(computerMatcherOf({ ...flagged, args: { ...flagged.args, confirm: { kind, what: 'x' } } }), kind).toBeNull()
  })

  it('never money: a Pay, a Buy, a Subscribe, or a flag of pay or subscribe', () => {
    for (const label of ['Pay', 'Pay $12.00', 'Buy now', 'Place order', 'Subscribe', 'Check out', 'Donate'])
      expect(computerMatcherOf(remove({ label, read: { step: 0, why: 'control', label, on: `button "${label}"` } })), label).toBeNull()
    for (const kind of ['pay', 'subscribe']) {
      expect(computerMatcherOf(remove({ args: { app: 'Discord', action: 'left_click', element: 1, confirm: { kind, what: 'x' } } })), kind).toBeNull()
      expect(computerMatcherOf(remove({ why: 'flag', read: null, label: 'Pay', args: { app: 'Discord', action: 'left_click', element: 1, confirm: { kind, what: 'x' } } })), kind).toBeNull()
    }
  })

  it("never past the step the host read, never what it read as no grant's, never without the thread or the window", () => {
    const batch = (after: unknown[]) => remove({ tool: 'computer_batch', args: { app: 'Discord', actions: [{ action: 'left_click', element: 2422 }, ...after] } })
    expect(computerMatcherOf(batch([{ action: 'wait', duration: 1 }, { action: 'screenshot' }]))).not.toBeNull()
    expect(computerMatcherOf(batch([{ action: 'left_click', coordinate: [850, 120] }]))).toBeNull()
    expect(computerMatcherOf(batch([{ action: 'key', text: 'Return' }]))).toBeNull()
    expect(computerMatcherOf(remove({ read: { step: 0, why: 'console', label: 'Run', on: 'Return in Terminal', grantable: false } }))).toBeNull()
    expect(computerMatcherOf(remove({ thread: undefined }))).toBeNull()
    expect(computerMatcherOf(remove({ window: null }))).toBeNull()
    expect(computerMatcherOf(remove({ tool: 'computer_apps' }))).toBeNull()
  })

  it('a grant fits exactly the acts that would earn it', () => {
    const m = computerMatcherOf(remove())!
    expect(computerGrantFits(m, remove({ args: { app: 'Discord', action: 'left_click', element: 7 } }))).toBe(true)
    expect(computerGrantFits(m, remove({ window: 'Roles | Another Server - Discord' }))).toBe(false)
    expect(computerGrantFits(m, remove({ label: 'Pay', read: { step: 0, why: 'control', label: 'Pay', on: 'button "Remove"' } }))).toBe(false)
    expect(computerGrantFits({ ...m, extra: 1 } as never, remove())).toBe(false)
  })
})

describe('a computer grant on the hold', () => {
  let rig: Rig
  const settled = () => new Promise((r) => setTimeout(r, 15))
  const offers = async () => (await rig.rpc<{ offers: GrantOffer[] }>('work.outbox.offers', {})).offers
  const runs: unknown[][] = []
  const computer: HeldComputer = { unavailable: () => null, run: async (...a) => (runs.push(a), { steps: ['clicked Remove'], shots: [], body: null, isError: false }) }
  const hold = (over: Partial<ComputerActPayload> = {}) => rig.host.outbox.hold({ kind: 'computer.act', sessionId: 't-work', state: 'live', payload: remove(over) }).row
  const press = async (id: string) => rig.rpc<OutboxItem>('work.outbox.send', { ref: { at: 'host', id } })

  beforeEach(async () => {
    rig = await makeRig()
    cast(rig)
    await settled()
    configureHeldComputer('vm', computer)
  })
  afterEach(async () => {
    runs.length = 0
    configureHeldComputer('vm', null)
    await rig.close()
  })

  it(`is offered after ${EARN_AT_COMPUTER} presses of the same Remove; taken, the next Remove there goes by it and one elsewhere still waits`, async () => {
    for (let i = 1; i < EARN_AT_COMPUTER; i++) {
      expect((await press(hold().id)).state).toBe('sent')
      expect(await offers(), `after ${i}`).toEqual([])
    }
    // one that went out of date between them (a restart) is no decision of his: the run goes on past it
    const lost = hold()
    rig.host.store.stale(lost.id, 'The app restarted')
    const last = await press(hold().id)
    const [offer] = await offers()
    expect(offer).toMatchObject({ kind: 'computer.act', label: 'Remove in Discord, window "Roles | Purdue Esports - Discord", in this thread', from: last.ref, count: EARN_AT_COMPUTER })
    const grant = await rig.rpc<OutboxGrant>('work.outbox.takeOffer', { id: offer!.id })
    expect(grant.matcher).toMatchObject({ thread: 't-work', window: 'Roles | Purdue Esports - Discord', on: 'button "Remove"' })
    const before = runs.length
    const next = hold({ args: { app: 'Discord', action: 'left_click', element: 3001 } })
    expect(next.decidedBy).toBe(`grant:${grant.id}`)
    await until(() => rig.host.store.get(next.id)?.state === 'sent')
    expect(runs.length - before).toBe(1)
    // another window, another thread, or a step past the one read still waits for his press
    expect(hold({ window: 'Integrations | Purdue Esports - Discord' }).state).toBe('live')
    expect(hold({ thread: 't-other' }).state).toBe('live')
    expect(hold({ tool: 'computer_batch', args: { app: 'Discord', actions: [{ action: 'left_click', element: 9 }, { action: 'key', text: 'Return' }] } }).state).toBe('live')
  })

  it('a Pay pressed every time earns nothing', async () => {
    const pay = { label: 'Pay', read: { step: 0, why: 'control', label: 'Pay', on: 'button "Pay"' } }
    for (let i = 0; i < EARN_AT_COMPUTER * 2; i++) await press(hold(pay).id)
    expect(await offers()).toEqual([])
  })

  it('one he must press each time (`pressOnly`) never counts toward a run', async () => {
    for (let i = 0; i < EARN_AT_COMPUTER; i++) {
      const row = hold()
      rig.host.store.markPressOnly(row.id)
      await press(row.id)
    }
    expect(await offers()).toEqual([])
  })
})

async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5))
  expect(ok()).toBe(true)
}

describe('uploads that waited when an upload came to need no press', () => {
  it('are put away at the start, never run, each told to its thread once; a send that carries a file still waits', async () => {
    let rig = await makeRig()
    cast(rig)
    const hold = (n: number, payload: ComputerActPayload) =>
      rig.host.store.insert({ workspaceId: 'ws-purdue', sessionId: 't-work', sector: 'purdue', kind: 'computer.act', origin: 'computer', why: 'flag', state: 'live', summary: `${payload.label} ${n}`, verb: payload.label, payload, runKey: `r${n}` } as never)
    const flagged = remove({ why: 'flag', read: null, label: 'Upload', via: undefined, args: { app: 'Google Chrome', action: 'left_click_drag', confirm: { kind: 'upload', what: 'Three maps to the Files page' } } })
    hold(1, flagged)
    hold(2, remove({ via: 'page', label: 'Upload', read: { step: 0, why: 'control', label: 'Upload', on: '"cv.txt" to button "Choose file"', grantable: false } }))
    hold(3, remove({ why: 'screen', label: 'Send', args: flagged.args }))
    const ran: string[] = []
    const { dir } = rig
    await rig.close({ keep: true })
    configureHeldComputer('host', { unavailable: () => null, run: async (_t, tool) => (ran.push(tool), { steps: [], shots: [], body: 'ok', isError: false }) })
    try {
      for (const told of [2, 0]) {
        rig = await makeRig({ reuse: { dir } })
        cast(rig)
        expect((await rig.waiting()).map((i) => i.verb)).toEqual(['Send'])
        expect(rig.whispers.map((w) => [w.sessionId, /was not carried out: an upload no longer waits/.test(w.text)])).toEqual(Array.from({ length: told }, () => ['t-work', true]))
        await rig.close({ keep: true })
      }
      rig = await makeRig({ reuse: { dir } })
      expect(rig.host.store.byNumber(1)).toMatchObject({ state: 'stale', error: UPLOAD_RUNS, dismissedBy: 'host' })
      expect(ran).toEqual([])
    } finally {
      configureHeldComputer('host', null)
      await rig.close()
    }
  })
})
