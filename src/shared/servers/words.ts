import type { ServerAct } from '../contract-servers'

/**
 * What went wrong, in plain words (docs/agents/servers.md "Errors"). The service and the host throw a `ServersError`;
 * on the JSON socket it is one line, `servers/<code>: <words>`, which `serversErrorOf` reads back, so a screen can
 * act on the code and show the words. The words never carry a secret, and a detail from a server is cut short.
 */
export const SERVERS_ERROR_CODES = [
  'not-set-up',
  'service-away',
  'service-old',
  'not-built',
  'bad-request',
  'his-press',
  'agents-off',
  'refused',
  'not-found',
  'unreachable',
  'timed-out',
  'wrong-login',
  'no-login',
  'key-locked',
  'key-elsewhere',
  'host-key-changed',
  'needs-openssh',
  'not-answered',
  'dropped',
  'no-file',
  'no-permission',
  'exists',
  'changed-since',
  'too-large',
  'disk-full',
  'no-sftp',
  'ended',
  'someone-drives',
  'failed'
] as const
export type ServersErrorCode = (typeof SERVERS_ERROR_CODES)[number]
const CODES: ReadonlySet<string> = new Set(SERVERS_ERROR_CODES)

/** What an agent's act does, before the names of the servers it touches: "Run on web-1". The last two name their server in their own words. */
export const ACT_VERB: Record<ServerAct, string> = { look: 'Look at', run: 'Run on', type: 'Type on', read: 'Read from', write: 'Change files on', transfer: 'Copy with', key: 'Install a key on', link: 'Link', web: 'Open a web app on', owner: 'Your decision', secret: 'Type it in Docket' }

/** `on`: the server's name; `what`: the thing asked for; `detail`: the far side's own words. */
export interface ErrorFacts {
  on?: string
  what?: string
  detail?: string
}

/** One line, no control character, at most 200: what a server says is shown, never trusted. */
export const plainDetail = (text: string): string =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .slice(0, 200)
    .replace(/[\s.]+$/, '')
    .trim()

export function serversWords(code: ServersErrorCode, facts: ErrorFacts = {}): string {
  const on = facts.on ?? 'the server'
  const what = facts.what ?? 'it'
  const said = facts.detail ? plainDetail(facts.detail) : ''
  switch (code) {
    case 'not-set-up':
      return 'Servers is not set up on this computer.'
    case 'service-away':
      return 'Servers is not answering. Docket is trying again.'
    case 'service-old':
      return 'Servers is running an older version. Update it to go on; that ends its open sessions.'
    case 'not-built':
      return `Docket cannot do this yet${facts.what ? `: ${facts.what}` : ''}.`
    case 'bad-request':
      return `Docket could not read that request${said ? `: ${said}` : ''}.`
    case 'his-press':
      return `Only the owner can do this${facts.what ? `: ${facts.what}` : ''}.`
    case 'agents-off':
      return `Agents may not use ${on}. The owner sets this in Servers.`
    case 'refused':
      return `The owner refused this on ${on}.`
    case 'not-found':
      return `There is no ${facts.what ?? 'such thing'} here now.`
    case 'unreachable':
      return `Could not reach ${on}${said ? `: ${said}` : ''}.`
    case 'timed-out':
      return `${on === 'the server' ? 'The server' : on} did not answer in time.`
    case 'wrong-login':
      return `${on === 'the server' ? 'The server' : on} did not accept this login.`
    case 'no-login':
      return `There is no key or password for ${on} yet.`
    case 'key-locked':
      return `${facts.what ?? 'The key'} needs its passphrase.`
    case 'key-elsewhere':
      return `${facts.what ?? 'The key'} is kept on another computer. Pick a key kept where ${on} is reached from.`
    case 'host-key-changed':
      return `${on === 'the server' ? 'The server' : on} has a different identity than before. Check why before you accept it.`
    case 'needs-openssh':
      return `${on === 'the server' ? 'The server' : on} needs OpenSSH for this login.`
    case 'not-answered':
      return `${on === 'the server' ? 'The server' : on} needed you to sign in, and got no answer.`
    case 'dropped':
      return `The connection to ${on} dropped.`
    case 'no-file':
      return `${facts.what ?? 'That file'} is not there.`
    case 'no-permission':
      return `This login may not open ${facts.what ?? 'that'} on ${on}.`
    case 'exists':
      return `${facts.what ?? 'Something with that name'} is already there.`
    case 'changed-since':
      return `${facts.what ?? 'The file'} changed on ${on} since it was opened.`
    case 'too-large':
      return `${facts.what ?? 'The file'} is too large to open here. Copy it instead.`
    case 'disk-full':
      return `There is no room left on ${on}.`
    case 'no-sftp':
      return `${on === 'the server' ? 'The server' : on} does not offer file access (SFTP).`
    case 'ended':
      return `This session has ended.`
    case 'someone-drives':
      return `Someone else is typing here. Take over first.`
    case 'failed':
      return said ? `${what === 'it' ? 'That' : what} failed: ${said}.` : `${what === 'it' ? 'That' : what} failed.`
  }
}

export class ServersError extends Error {
  constructor(
    readonly code: ServersErrorCode,
    readonly facts: ErrorFacts = {},
    words = serversWords(code, facts)
  ) {
    super(`servers/${code}: ${words}`)
    this.name = 'ServersError'
  }
  /** The words alone, for a screen or a thread. */
  get words(): string {
    return this.message.slice(`servers/${this.code}: `.length)
  }
}

/** Reads an error's line back; null for one that is not Servers' own. A code a newer build made reads as `failed`. */
export function serversErrorOf(text: string): { code: ServersErrorCode; words: string } | null {
  const m = /^servers\/([a-z-]{1,40}): ([\s\S]*)$/.exec(text)
  if (!m) return null
  return { code: CODES.has(m[1]) ? (m[1] as ServersErrorCode) : 'failed', words: m[2] }
}

/** Any thrown thing as Servers' own error, keeping one that is. */
export function asServersError(err: unknown): ServersError {
  if (err instanceof ServersError) return err
  const text = err instanceof Error ? err.message : String(err)
  const read = serversErrorOf(text)
  return read ? new ServersError(read.code, {}, read.words) : new ServersError('failed', { detail: text })
}

/** What a sign-in wants of him (`ServerLive.asks`), as its card and its notice say it. */
export function signInWords(ask: { kind: 'touch' | 'pin' | 'passphrase' | 'password' | 'code'; what: string }, on: string): string {
  switch (ask.kind) {
    case 'touch':
      return `Touch your security key to sign in to ${on}`
    case 'pin':
      return `PIN of your security key, to sign in to ${on}`
    case 'passphrase':
      return `Passphrase${ask.what ? ` for ${ask.what}` : ''}, to sign in to ${on}`
    case 'password':
      return `Password to sign in to ${on}`
    case 'code':
      return `${on} asks before it lets you in`
  }
}
