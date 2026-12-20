// Appshots' defaults: plain values with no zod, so the window's first paint reads them without the wire shapes
// (appshots.ts re-exports them).
import type { AppshotSettings } from './appshots'

export const DEFAULT_APPSHOT_SETTINGS: AppshotSettings = {
  enabled: true,
  destination: 'automatic',
  sound: true,
  onDouble: 'aim',
  key: null
}
