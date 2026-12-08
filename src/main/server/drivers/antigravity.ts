import type { HarnessDriver } from './types'

/** What a start says until the real driver lands (G4 of the Antigravity batch, docs/agents/antigravity.md). */
export const ANTIGRAVITY_NOT_BUILT = 'Antigravity is not built yet'

/**
 * Antigravity's place in BUILT_IN_DRIVERS: it refuses every start in plain
 * words. The provider shows nowhere until this host offers it
 * (`antigravityOffered`), so only a hand-made session reaches it. The ACP
 * driver over `agy acp` replaces it.
 */
export const antigravityPlaceholderDriver: HarnessDriver = {
  id: 'antigravity',
  start: () => Promise.reject(new Error(ANTIGRAVITY_NOT_BUILT))
}
