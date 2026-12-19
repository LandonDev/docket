import { describe, expect, it, vi } from 'vitest'
import { IndexBook } from '../../work/browser/box/ax'
import { agentPressRefusal } from '../ownKeys'
import { runStep, type ActPage } from './act'

/** A page whose link records what it is sent and answers nothing of note. */
function page(more: Partial<ActPage> = {}): { p: ActPage; sent: string[] } {
  const sent: string[] = []
  const link = { send: vi.fn(async (method: string) => (sent.push(method), {})), on: () => () => {}, onClose: () => {} }
  return { p: { link: link as never, sid: '', oopifs: new Map(), book: new IndexBook(), page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} }, ...more }, sent }
}

describe("an agent's press", () => {
  it('is sent as the key it names', async () => {
    const { p, sent } = page({ pressRefusal: (combo) => agentPressRefusal(combo, 'darwin') })
    expect(await runStep(p, { do: 'press', key: 'Return' })).toBe('press Return')
    expect(sent).toEqual(['Input.dispatchKeyEvent', 'Input.dispatchKeyEvent'])
  })

  it("is refused with words, and nothing is sent to the page, when the combo is one of his own keys", async () => {
    for (const key of ['super+w', 'super+1', 'super+shift+k', 'ctrl+Tab', 'super+v']) {
      const { p, sent } = page({ pressRefusal: (combo) => agentPressRefusal(combo, 'darwin') })
      await expect(runStep(p, { do: 'press', key }), key).rejects.toThrow(/his own keys/)
      expect(sent, key).toEqual([])
    }
  })
})
