import type { DatabaseSync } from 'node:sqlite'
import type { Duplex } from 'node:stream'
import type { ServerActor, ServersAnswer, ServersMethod, ServersParams, ServersState } from '@shared/contract-servers'
import type { ServerStream, ServicePush, ServiceStreamAsk, StreamGrant } from '@shared/servers/service'
import type { StreamKind } from '@shared/servers/wire'
import { ServersError } from '@shared/servers/words'
import { enginePart } from './engine/part'
import { filesPart } from './files/part'
import { keysPart } from './keys/part'
import { opensshPart } from './openssh/part'
import { pairsPart } from './pairs/part'
import { terminalsPart } from './terminals/part'
import { webPart } from './web/part'

/**
 * The Servers service's parts (docs/agents/servers.md "Who owns what"): each method belongs to one part, each part to
 * one folder and one thread, so none of them edits this list. The engine reads a call, judges it (shared/servers/rules.ts
 * `judge`), keeps a wait for one that must, and only then runs the part's handler: a handler never judges.
 *
 * Nothing here imports Electron or Docket's server: the service is a process of its own (parts.test.ts).
 */

/** A call as a handler sees it: parsed, judged, allowed. */
export interface PartCall {
  by: ServerActor
  /** aborts when the caller gave up or the service ends */
  signal: AbortSignal
  /** the ask he allowed, for an act that waited; the engine's own rows go on from it */
  waitId?: string
}
export type PartHandlers = { [M in ServersMethod]?: (params: ServersParams<M>, call: PartCall, svc: ServiceCtx) => ServersAnswer<M> | Promise<ServersAnswer<M>> }

export interface ServicePart {
  id: string
  /** What it answers: a method in here with no handler yet says `not-built`. */
  methods: readonly ServersMethod[]
  handlers: PartHandlers
  /** Makes its tables and starts what it keeps running (transfers left from before a restart). Returns its stop. */
  start?(svc: ServiceCtx): (() => void | Promise<void>) | void
  /** The service's end of a stream the host asks for (a file of its computer, a web app's connection); null when the ask is not this part's. */
  stream?(ask: ServiceStreamAsk, svc: ServiceCtx): ((stream: string) => ServerStream) | null
  /** Before a server goes, or is pointed elsewhere: what this part put on it, or on others for it, is taken back while its connection still stands. Never fails, and ends in its own time */
  leaving?(serverId: string, svc: ServiceCtx): Promise<void>
  /** A way for one server to hand bytes straight to another, for one copy; `why` there is none, and they go through the service. */
  straight?(fromId: string, toId: string, by: ServerActor, svc: ServiceCtx): Promise<StraightWay | { why: string } | null>
  /** After each change of the state, whoever made it: what this part holds open may be shut by it. */
  changed?(svc: ServiceCtx, patch: Partial<Omit<ServersState, 'rev' | 'service'>>): void
}

/** The first server signs in to the second by itself, with a key lent for this alone (pairs), until `done`. */
export interface StraightWay {
  /** what the first one's shell runs to have `command` run on the second, its input and output joined to it */
  ssh(command: string): string
  /** answers for the lent key while the command that uses it runs: `exec({lend})`; false where the way needs none */
  lend: import('ssh2').BaseAgent | false
  done(): void
}

/** What the engine gives the parts. A test makes one of its own over `scripts/lib/testSshd.ts`. */
export interface ServiceCtx {
  now(): number
  /** a new row's id: `terminal_…` */
  id(kind: string): string
  /** the service's own database, in its own folder; a part makes only tables named for it */
  db: DatabaseSync
  /** the service's own folder, 0700 */
  dir: string
  state(): ServersState
  /** replaces the lists named, keeps them where they are kept, and pushes them; the one way the state changes */
  change(patch: Partial<Omit<ServersState, 'rev' | 'service'>>): void
  push(push: Exclude<ServicePush, { push: 'servers' }>): void
  /** a line of the record beyond the one the engine writes for each call */
  note(row: { by: ServerActor; act: string; serverId: string | null; what: string; outcome: 'ok' | 'failed'; why?: string }): void
  secrets: SecretStore
  /** the server's one connection, made when there is none; throws a `ServersError`. It stays the engine's: nobody closes it */
  connect(serverId: string, signal?: AbortSignal): Promise<ServerConnection>
  /** the same, tried again and again with longer waits until the server answers: for what comes back by itself (a shell in tmux, a transfer). Rejects when only he can mend it. The engine always gives it; a test's stand-in may not */
  reconnect?(serverId: string, signal: AbortSignal): Promise<ServerConnection>
  /** a way for the first server to reach the second by itself, from whichever part lends one; null for none */
  straight?(fromId: string, toId: string, by: ServerActor): Promise<StraightWay | { why: string } | null>
  /** a one-use ticket for a stream; `open` runs when its socket joins, and gives back the end this service holds */
  grant(kind: StreamKind, open: (stream: string) => ServerStream): StreamGrant
}

/** Sealed on disk, open only here. `ref` is `server:<id>` for a password, `key:<id>` for a private key, `passphrase:<id>` for one he let it keep. */
export interface SecretStore {
  /** a copy, the caller's to zero */
  get(ref: string): Buffer | null
  /** `keep: false`: held in memory alone, until it is used or the service ends */
  set(ref: string, value: Buffer, keep: boolean): void
  delete(ref: string): void
}

/** What runs over a connection. ssh2's client and, for a server that needs it, the system's OpenSSH both answer it. */
export interface ServerConnection {
  readonly serverId: string
  /** a command, or a shell when `command` is absent; `pty` gives it a terminal of that size */
  exec(o: { /** on the connection for bytes in bulk, so no keystroke waits behind them */ bulk?: boolean; command?: string; pty?: { cols: number; rows: number }; env?: Record<string, string>; signal?: AbortSignal; /** answers for the keys lent to this session. It then has an SSH connection of its own, since a server asks for the agent without saying for which session */ lend?: import('ssh2').BaseAgent | false }): Promise<ServerChannel>
  /** a share of an SFTP session, given back with `done` in a `finally`. `bulk`: on the connection for bytes in bulk; `nth`: one more there, for an upload one session cannot fill the line with */
  sftp(o?: { bulk?: boolean; nth?: number }): Promise<FileSession>
  /** bytes in bulk are about to come: their connection signs in meanwhile, and closes by itself when they do not */
  readyBulk?(): void
  /** a TCP connection made from the server */
  dial(host: string, port: number, signal?: AbortSignal): Promise<Duplex>
  onClose(fn: (why: ServersError | null) => void): () => void
}
export interface FileSession {
  /** ssh2's `SFTPWrapper`, or the fallback's stand-in for the same calls: others use it too, so nobody ends it */
  readonly raw: import('ssh2').SFTPWrapper
  done(): void
}
export interface ServerChannel {
  readonly stdin: NodeJS.WritableStream
  readonly stdout: NodeJS.ReadableStream
  readonly stderr: NodeJS.ReadableStream
  resize(cols: number, rows: number): void
  /** a signal the server may not take: `close` always ends it */
  signal(name: 'INT' | 'TERM' | 'KILL'): void
  readonly ended: Promise<{ code: number | null; signal: string | null }>
  close(): void
}

/** Every part, each once. A new thread's part is already here: it fills its own folder. */
export const PARTS: readonly ServicePart[] = [enginePart, keysPart, terminalsPart, filesPart, pairsPart, webPart, opensshPart]

/** Answered by the host, which alone can start and replace the service, and read this user's own ssh config (src/main/server/servers/). */
export const HOST_METHODS: readonly ServersMethod[] = ['servers.service.restart', 'servers.import.read', 'servers.import.take']

export const partOf = (method: ServersMethod): ServicePart | null => PARTS.find((p) => p.methods.includes(method)) ?? null

/** The method's handler, or one that says it is not built. */
export function handlerFor<M extends ServersMethod>(method: M): NonNullable<PartHandlers[M]> {
  return (
    (partOf(method)?.handlers[method] as PartHandlers[M]) ??
    ((() => {
      throw new ServersError('not-built', { what: method })
    }) as NonNullable<PartHandlers[M]>)
  )
}
