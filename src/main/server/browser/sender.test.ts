import { describe, expect, it } from 'vitest'
import { ownPage } from './sender'

describe("who may ask for a page's channels", () => {
  const page = { mainFrame: 'top' }
  const win = { webContents: page }
  const windowOf = (sender: unknown): typeof win | null => (sender === page ? win : null)

  it("a window's own page, from its top frame", () => {
    expect(ownPage({ sender: page, senderFrame: 'top' }, windowOf)).toBe(win)
  })

  it('never a frame inside it', () => {
    expect(ownPage({ sender: page, senderFrame: 'inner' }, windowOf)).toBeNull()
  })

  it("never an agent's page or a guest: a child view's window is found for it, but its own page is another", () => {
    const child = { mainFrame: 'child-top' }
    expect(ownPage({ sender: child, senderFrame: 'child-top' }, () => win)).toBeNull()
    expect(ownPage({ sender: child, senderFrame: 'child-top' }, () => null)).toBeNull()
  })
})
