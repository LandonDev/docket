/**
 * The window's word on its own computer's socket (src/main/windowSecret.ts mints it, src/main/server/needClear.ts
 * reads it). The local socket takes any process on the machine, a thread's shell among them, so the port alone
 * says nothing of who pressed. The main process makes a secret at each boot and gives it to its own windows over
 * the preload's IPC (`window-secret`, bootChannels.ts), where no child process can read; the window says it once
 * on every socket it opens to that server, after the hello and before any request:
 *
 *   `#window <secret>`
 *
 * A host that does not know the frame drops it as it drops any `#` word it cannot read, and a window that never
 * says it works as before: only `session.clearNeed` asks for the mark.
 */
const WORD = '#window '

export const windowText = (secret: string): string => WORD + secret

/** The secret a `#window` frame carries, or null for any other message. */
export const readWindow = (message: string): string | null => (message.startsWith(WORD) ? message.slice(WORD.length) : null)
