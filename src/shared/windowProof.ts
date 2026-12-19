/**
 * The window's word on its own computer's socket (src/main/windowSecret.ts mints it, src/main/server/needClear.ts
 * reads it). The local socket takes any process on the machine, a thread's shell among them, so the port alone
 * says nothing of who pressed. The main process makes a secret at each boot and gives it to its own windows over
 * the preload's IPC (`window-secret`, bootChannels.ts), where no child process can read; the window says it once
 * on every socket it opens to that server, after the hello and before any request:
 *
 *   `#window <secret>`
 *
 * A host that does not know the frame drops it as it drops any `#` word it cannot read. A socket that never says it
 * is held as a key that reads and operates would be (src/main/server/localCaller.ts): every press of his, an answer,
 * a send, a grant, a link, a setting, asks for the mark.
 *
 * An isolated copy has a second word, for the scripts that prove it (src/main/ownerKey.ts, scripts/lib/ownerKey.ts):
 *
 *   `#owner <key>`
 *
 * The key is the one its launcher named in `TEMP_CODE_OWNER_KEY`, and a host on his own data takes none.
 */
const WORD = '#window '

export const windowText = (secret: string): string => WORD + secret

/** The secret a `#window` frame carries, or null for any other message. */
export const readWindow = (message: string): string | null => (message.startsWith(WORD) ? message.slice(WORD.length) : null)

const OWNER = '#owner '

export const ownerText = (key: string): string => OWNER + key

/** The key an `#owner` frame carries, or null for any other message. */
export const readOwner = (message: string): string | null => (message.startsWith(OWNER) ? message.slice(OWNER.length) : null)
