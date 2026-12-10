// A new thread's defaults: plain values with no zod, so the window's first paint reads them without the wire shapes
// (defaults.ts re-exports them).
import type { StartOn, ThreadDefaults } from './defaults'

export const DEFAULT_START_ON: StartOn = 'box'

export const DEFAULT_THREAD_DEFAULTS: ThreadDefaults = {
  provider: 'claude',
  model: '',
  reasoning: 'medium',
  permission: 'edits'
}
