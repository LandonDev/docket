import { randomBytes } from 'node:crypto'

/**
 * This boot's secret for the app's own windows (src/shared/windowProof.ts). It lives in this process's memory and
 * in a window that asked over IPC, nowhere else: never an environment variable, a file, a log, the launch snapshot
 * or a URL, each of which a thread's child process can read.
 */
export const windowSecret = randomBytes(32).toString('base64url')

type Asker = { sender: { mainFrame: unknown; getType(): string }; senderFrame: unknown }

/** The secret for a window's own page; null for a frame inside it, a webview or any other guest. */
export const windowSecretFor = (event: Asker): string | null =>
  event.senderFrame === event.sender.mainFrame && event.sender.getType() === 'window' ? windowSecret : null
