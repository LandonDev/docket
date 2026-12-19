import { randomBytes } from 'node:crypto'
import { originAllowed } from './server/originAllowed'

/**
 * This boot's secret for the app's own windows (src/shared/windowProof.ts). It lives in this process's memory and
 * in a window that asked over IPC, nowhere else: never an environment variable, a file, a log, the launch snapshot
 * or a URL, each of which a thread's child process can read.
 */
export const windowSecret = randomBytes(32).toString('base64url')

type Asker = { sender: { mainFrame: unknown; getType(): string }; senderFrame: { origin?: unknown } | null }

/**
 * The secret for a window's own page; null for a frame inside it, a webview or any other guest, and for a window
 * whose page is not the app's own (the built renderer, or the dev renderer a dev build names): a window sent
 * elsewhere keeps its preload, and must not keep the secret.
 */
export function windowSecretFor(event: Asker, devRenderer?: string): string | null {
  const frame = event.senderFrame
  if (!frame || frame !== event.sender.mainFrame || event.sender.getType() !== 'window') return null
  return typeof frame.origin === 'string' && originAllowed(frame.origin, devRenderer) ? windowSecret : null
}
