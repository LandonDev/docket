import { afterEach, expect, it, vi } from 'vitest'
import { asOwner, OWNER_KEY_ENV, ownerEnv, ownerFrame, ownerKey } from './ownerKey'

afterEach(() => vi.unstubAllEnvs())

it("keeps one key per run, the shell's when it named one, and hands it to a launch", () => {
  vi.stubEnv(OWNER_KEY_ENV, '')
  const made = ownerKey()
  expect(made).toMatch(/^[0-9a-f]{48}$/)
  expect(ownerKey()).toBe(made)
  expect(ownerEnv()).toEqual({ [OWNER_KEY_ENV]: made })
  vi.stubEnv(OWNER_KEY_ENV, 'named-by-the-shell-0123')
  expect(ownerFrame()).toBe('#owner named-by-the-shell-0123')
})

it('says the key first: at once on an open socket, else at its open, on either kind of socket', () => {
  vi.stubEnv(OWNER_KEY_ENV, 'k'.repeat(20))
  const open = { readyState: 1, sent: [] as string[], send(d: string) { this.sent.push(d) } }
  asOwner(open)
  expect(open.sent).toEqual([`#owner ${'k'.repeat(20)}`])
  const listeners: (() => void)[] = []
  const global = { readyState: 0, sent: [] as string[], send(d: string) { this.sent.push(d) }, addEventListener: (_: 'open', l: () => void) => listeners.push(l) }
  asOwner(global)
  expect(global.sent).toEqual([])
  listeners.forEach((l) => l())
  expect(global.sent).toEqual([`#owner ${'k'.repeat(20)}`])
})
