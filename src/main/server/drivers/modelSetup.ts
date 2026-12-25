import { vi } from 'vitest'

/**
 * No test asks a real model. A registry titles a thread after its first turn by starting Claude Code for one answer
 * (drivers/title.ts), so a test that faked only `../drivers` spent the plan of whoever ran it. Loaded by both projects
 * (vitest.config.ts): the one-shot calls answer null, their usual failure, and the caller keeps its fallback. A test
 * file's own mock of the module wins; `vi.unmock('./title')` brings the real one back (title.test.ts).
 */
vi.mock('./title', async (original) => ({
  ...(await original<typeof import('./title')>()),
  generateText: async () => null,
  generateTitle: async () => null
}))
