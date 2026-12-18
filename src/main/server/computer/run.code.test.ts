import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CODE_LINES } from '@shared/computer/codeCard'
import { CODE_FIELD_POLL } from './codeAsk'
import { historyRoot } from './history'
import { computerHarness, type ComputerHarness } from './runHarness'

/**
 * A one-time code on a card, on the fake service (shared/computer/codeCard.ts): the card names the app, the site and
 * the field with the window's picture, his code goes into the field, and it is in no answer, record or picture.
 */

const harnesses: ComputerHarness[] = []
const make = (opts: Parameters<typeof computerHarness>[0] = {}): ComputerHarness => {
  const h = computerHarness(opts)
  harnesses.push(h)
  return h
}
beforeEach(() => {
  CODE_FIELD_POLL.ms = 20
})
afterEach(async () => {
  CODE_FIELD_POLL.ms = 3_000
  for (const h of harnesses.splice(0)) await h.close()
})
const until = async (pred: () => boolean, label: string): Promise<void> => {
  const end = Date.now() + 5_000
  while (!pred()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}
const acts = (h: ComputerHarness) => h.requests().filter((r) => r.method === 'action.run' || r.method === 'action.batch')
/** What the journal wrote of call `n`: its records and its kept read text. */
const journal = (h: ComputerHarness, n: number): string => {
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
  walk(historyRoot(h.dataDir))
  return out.join('\n')
}
// "probe" stands in the fake's closing read ("Hello from the probe"), as a code stands in the field it went into
const CODE = 'probe'
const ASK = { app: 'TextEdit', action: 'type', element: 3, code: true }

describe('a code card', () => {
  it("asks him with the app, the site, the field and the window's picture, then types his code and says it nowhere", async () => {
    const h = make({ history: true })
    h.set('t1', { permission: 'safe' })
    await h.run('computer_observe', { app: 'TextEdit' })
    const out = h.run('computer_act', ASK)
    await until(() => h.codeCards.length === 1, 'the code card')
    const card = h.codeCards[0]!
    expect(card).toMatchObject({ threadId: 't1', input: { app: 'TextEdit', site: 'Untitled', field: 'text area' } })
    expect(existsSync(card.input.picture!.path)).toBe(true)
    // his entry is the card's whole answer: no Allow card beside it, in safe mode too
    expect(h.cards).toHaveLength(0)
    expect(h.sessions.rows().find((r) => r.threadId === 't1')?.asking).toEqual({ line: 'Enter the code for Untitled' })
    card.give(CODE)
    const o = await out
    expect(o.isError).toBe(false)
    const run = acts(h).at(-1)!
    // the service gets the text and none of the thread's marks
    expect(run.params.action).toEqual({ action: 'type', element: 3, text: CODE })
    const said = h.text(o)
    expect(said).toContain('type ‹5 characters› into [3]')
    expect(said).not.toContain(CODE)
    expect(o.shots).toHaveLength(0)
    await until(() => journal(h, 2).includes('"r":"end"'), 'the journal end')
    expect(journal(h, 2)).toContain('"r":"start"')
    expect(journal(h, 2)).not.toContain(CODE)
  })

  it('Deny types nothing and tells the thread to stop there', async () => {
    const h = make()
    await h.run('computer_observe', { app: 'TextEdit' })
    const out = h.run('computer_act', ASK)
    await until(() => h.codeCards.length === 1, 'the code card')
    h.codeCards[0]!.give(null)
    expect(h.text(await out)).toBe(CODE_LINES.declined)
    expect(acts(h)).toHaveLength(0)
  })

  it('lapses when the field goes, and types nothing', async () => {
    const h = make({ env: { FAKE_FIELD_GONE: '1' } })
    await h.run('computer_observe', { app: 'TextEdit' })
    const o = await h.run('computer_act', ASK)
    expect(h.text(o)).toBe(CODE_LINES.lapsed)
    expect(h.codeCards[0]!.signal?.aborted).toBe(true)
    expect(acts(h)).toHaveLength(0)
  })

  it('a password field is his: no card asks for one', async () => {
    const h = make({ env: { FAKE_PASSWORD: '1' } })
    await h.run('computer_observe', { app: 'TextEdit' })
    const o = await h.run('computer_act', ASK)
    expect(h.text(o)).toBe(CODE_LINES.password('[3] password "Password"'))
    expect(h.codeCards).toHaveLength(0)
    expect(acts(h)).toHaveLength(0)
  })

  it('needs the field from a read, and is refused on the bridge', async () => {
    const h = make()
    expect(h.text(await h.run('computer_act', ASK))).toContain('read')
    await h.run('computer_observe', { app: 'TextEdit' })
    const bridged = await h.sessions.run({ threadId: 't1', approve: async () => true }, 'computer_act', ASK)
    expect(h.text(bridged)).toBe(CODE_LINES.bridged)
    expect(h.codeCards).toHaveLength(0)
  })
})

describe('a code the field would not take', () => {
  /** His code from one card, the field refusing focus on the first `n` tries (Safari's AutoFill field, 2026-12-17). */
  const coded = async (refusals: number, element = 3) => {
    const h = make({ history: true, env: { FAKE_FOCUS_REFUSALS: String(refusals) } })
    await h.run('computer_observe', { app: 'TextEdit' })
    const out = h.run('computer_act', { ...ASK, element })
    await until(() => h.codeCards.length === 1, 'the code card')
    h.codeCards[0]!.give(CODE)
    return { h, o: await out }
  }

  it('is typed once more from the call, with no second card, when the read still calls the field focused', async () => {
    const { h, o } = await coded(1)
    expect(h.text(o)).toContain('type ‹5 characters› into [3]')
    expect(h.text(o)).not.toContain('failed')
    expect(acts(h).map((r) => r.params.action)).toEqual([0, 1].map(() => ({ action: 'type', element: 3, text: CODE })))
    expect(h.codeCards).toHaveLength(1)
    expect(h.text(o)).not.toContain(CODE)
    await until(() => journal(h, 2).includes('"r":"end"'), 'the journal end')
    expect(journal(h, 2)).not.toContain(CODE)
  })

  it('fails after the one retry, and says the code nowhere', async () => {
    const { h, o } = await coded(2)
    expect(acts(h)).toHaveLength(2)
    expect(h.codeCards).toHaveLength(1)
    expect(h.text(o)).toContain("can't take keyboard focus")
    expect(h.text(o)).not.toContain(CODE)
  })

  it('is not retried when the read calls another element focused', async () => {
    const { h, o } = await coded(1, 29)
    expect(h.text(o)).toContain("can't take keyboard focus")
    expect(acts(h)).toHaveLength(1)
  })
})

describe('a step marked secret', () => {
  it('goes in whole and comes back as its length, in the answer and the journal', async () => {
    const h = make({ history: true })
    await h.run('computer_observe', { app: 'TextEdit' })
    const token = 'dvc_9f8e7d6c5b4a'
    const o = await h.run('computer_act', { app: 'TextEdit', action: 'type', element: 3, text: token, secret: true })
    expect(acts(h).at(-1)!.params.action).toEqual({ action: 'type', element: 3, text: token })
    expect(h.text(o)).not.toContain(token)
    await until(() => journal(h, 2).includes('"r":"end"'), 'the journal end')
    expect(journal(h, 2)).not.toContain(token)
  })
})
