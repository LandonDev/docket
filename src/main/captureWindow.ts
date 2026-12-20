import type { BrowserWindow } from 'electron'

/**
 * Which windows are the small floating ones that wait hidden for a key: Work's
 * quick add (capture.ts) and Capture's marks sheet (aim/panel.ts). The window
 * code must pass both by: the dock click, show-all, the appshot's "is a
 * window open". A file of its own so those modules take nothing else of
 * either.
 */
export const captureWindowRef: { current: BrowserWindow | null } = { current: null }
export const aimWindowRef: { current: BrowserWindow | null } = { current: null }

export const isCaptureWindow = (w: BrowserWindow): boolean => w === captureWindowRef.current || w === aimWindowRef.current
