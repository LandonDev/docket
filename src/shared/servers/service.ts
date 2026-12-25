import { z } from 'zod'
import { FileAskSchema, SERVERS_METHODS, ServerActorSchema, ServerWaitSchema, ServerRunSchema, ServersStateSchema, ServerTransferSchema, type ServerActor, type ServersAnswer, type ServersMethod, type ServersParams, type ServerRun, type ServersPush, type ServersState, type ServerTransfer, type ServerWait } from '../contract-servers'
import { STREAM_KINDS, type StreamFrame, type StreamKind } from './wire'

/**
 * The service's private protocol (docs/agents/servers.md "The private protocol"): Docket's host to the Servers service
 * over a Unix socket or a named pipe. The service outlives a Docket update, so the two may be of different builds and
 * the first frame settles a version both speak.
 *
 * The control connection carries one JSON object a line. The first frame is `hello`; the service takes one control
 * connection at a time and answers any other `service-busy` until that one closes. A stream has a connection of its
 * own: its first line is `{stream, ticket}`, then length-prefixed frames both ways (wire.ts).
 */

/** Raised when a frame's meaning changes. A new method, field or push needs none: name it in SERVICE_FEATURES. */
export const SERVICE_PROTOCOL = 1
/** The oldest this build still speaks. */
export const SERVICE_PROTOCOL_MIN = 1
/** What this build's service does beyond protocol 1; the host reads the service's own list before it asks for one. */
export const SERVICE_FEATURES: readonly string[] = ['each', 'ended', 'asks', 'links']

/** The argument that makes Docket's own program the service (boot.ts), and the two variables that tell it, and the box's unit, where it lives. */
export const SERVICE_FLAG = '--docket-servers'
export const SERVICE_DIR_ENV = 'DOCKET_SERVERS_DIR'
export const SERVICE_SOCKET_ENV = 'DOCKET_SERVERS_SOCKET'
/**
 * How the service ends when Windows' own key was not on the disk yet (keys/secretStore.ts `windowsKeyKept`): Docket
 * starts it again at once, with the variable set, so it never goes round twice.
 */
export const SERVICE_AGAIN_EXIT = 75
export const SERVICE_AGAIN_ENV = 'DOCKET_SERVERS_AGAIN'
/** The service's file as built, under `out/`. */
export const SERVICE_FILE = 'main/serversServiceProcess.js'

/**
 * Which code runs, in the welcome's `features`: `code:` and the first 16 hex digits of the sha256 of the file the
 * service was read from. The host hashes the file it carries, so a release that left the service alone replaces nothing.
 */
export const SERVICE_CODE_FEATURE = 'code:'
export const codeFeature = (sha256: string): string => `${SERVICE_CODE_FEATURE}${sha256.slice(0, 16)}`
export const codeOf = (features: readonly string[]): string | null => features.find((f) => f.startsWith(SERVICE_CODE_FEATURE)) ?? null

export const ServiceHelloSchema = z.object({
  protocol: z.number().int().positive(),
  protocolMin: z.number().int().positive(),
  /** the build that speaks: `1.0.568` */
  build: z.string().max(100),
  /** the host's environment id */
  env: z.string().max(200)
})
export type ServiceHello = z.infer<typeof ServiceHelloSchema>
export const ServiceWelcomeSchema = z.object({
  protocol: z.number().int().positive(),
  protocolMin: z.number().int().positive(),
  build: z.string().max(100),
  features: z.array(z.string().max(60)).max(200),
  startedAt: z.number().int().nonnegative()
})
export type ServiceWelcome = z.infer<typeof ServiceWelcomeSchema>

/** The version two ends speak: the higher both know, or which of them is too old. */
export function agree(mine: { protocol: number; protocolMin: number }, theirs: { protocol: number; protocolMin: number }): { protocol: number } | { tooOld: 'me' | 'them' } {
  const protocol = Math.min(mine.protocol, theirs.protocol)
  if (protocol < mine.protocolMin) return { tooOld: 'them' }
  if (protocol < theirs.protocolMin) return { tooOld: 'me' }
  return { protocol }
}

/** One `servers.*` call for the service: the method and params as the contract has them, and who asks. */
export const ServiceCallSchema = z.object({ method: z.enum(SERVERS_METHODS as [ServersMethod, ...ServersMethod[]]), params: z.unknown(), by: ServerActorSchema })
export interface ServiceCall<M extends ServersMethod = ServersMethod> {
  method: M
  params: ServersParams<M>
  by: ServerActor
}

/** A call's answer: done, or an agent's act that waits for his press. When he decides, a `settled` push follows. */
export type ServiceAnswer<M extends ServersMethod = ServersMethod> = { done: ServersAnswer<M> } | { waits: ServerWait }

/** A stream the host opens for itself: the bytes of a file on this computer, or one connection of a web app. A terminal's comes from `servers.terminal.attach`. */
export const ServiceStreamAskSchema = z.discriminatedUnion('kind', [
  /** the service asks for these by a `file` push: `reads` says which way the bytes go */
  z.object({ kind: z.literal('file'), ask: z.string().min(1).max(64) }),
  z.object({ kind: z.literal('tcp'), webId: z.string().min(1).max(64) })
])
export type ServiceStreamAsk = z.infer<typeof ServiceStreamAskSchema>

/**
 * Home's rows for the servers reached from the computer this service runs on, each server's `access` already resolved
 * against its group (`groupId` null, no groups). They replace what it had, and it changes none of them itself but what
 * is its own: `hasPassword` and `facts`, the host key and the saved password stay with a server that still points where
 * it did, and go with one that points elsewhere (rules.ts `movesServer`), as `servers.save` has it.
 */
export const MirrorRowsSchema = ServersStateSchema.pick({ servers: true, groups: true })
export type MirrorRows = Pick<ServersState, 'servers' | 'groups'>

const frameId = z.number().int().nonnegative()
export const ServiceRequestSchema = z.discriminatedUnion('op', [
  z.object({ id: frameId, op: z.literal('hello'), hello: ServiceHelloSchema }),
  z.object({ id: frameId, op: z.literal('call'), call: ServiceCallSchema }),
  z.object({ id: frameId, op: z.literal('stream'), ask: ServiceStreamAskSchema }),
  /** → null. Only a service that is not home's is sent one */
  z.object({ id: frameId, op: z.literal('mirror'), rows: MirrorRowsSchema }),
  /** → nothing: the caller gave up on `of`; a wait it made stays */
  z.object({ id: frameId, op: z.literal('cancel'), of: frameId }),
  /** → null, then the service ends and exits 0: the host replaces it, or is about to replace the app it runs from. Whoever keeps it starts it again */
  z.object({ id: frameId, op: z.literal('end') }),
  z.object({ id: frameId, op: z.literal('ping') })
])
export type ServiceRequest = z.infer<typeof ServiceRequestSchema>

/** What the service says unasked. */
export type ServicePush =
  | ServersPush
  /** a wait was decided and its act ran, or did not: the host tells the thread in one line */
  | { push: 'settled'; wait: ServerWait; allowed: boolean; error: string | null; result: unknown }
  /** what its thread stopped waiting for is over (`tell`): the commands of one call, or a copy. Kept as `settled` is */
  | { push: 'ended'; sessionId: string; runs: ServerRun[]; transfer: ServerTransfer | null }
  /**
   * The service needs a file of a computer that runs Docket, which it may not open itself: the host judges the path by
   * its fence, opens it as its own user, and pipes it on a `file` stream for `ask`. `write`: the host takes the bytes.
   * `env`: the computer that has the file, absent for the one the service runs on. `replace`: a file already there may
   * be written over; without it the stream ends with `exists`.
   * `part`: written to `partOf(file, part)` beside it, and renamed when the stream ends well; it stays when it does not.
   * `what`, absent for the bytes of one file:
   *   look  no bytes: the stream ends with `found`: what stands there, a link's far end, or with `write` the part a cut
   *         copy left; `hash` adds the file's SHA-256
   *   list  every entry under a folder, or with `write` of the part, a JSON line each (`FarEntry`); `hash` adds SHA-256
   *   tar   a folder as one tar stream. Written into the part, over what is there, and put in place when it ends well:
   *         renamed, or with `replace` joined into the folder that stands there, whose other files stay. `only`: read, the
   *         service first says which entries it wants, NUL between them, and ends with an `end`
   *   drop  removes the part
   */
  | { push: 'file'; ask: string; file: string; write: boolean; offset: number; env?: string; replace?: boolean; part?: string; what?: 'look' | 'list' | 'tar' | 'drop'; hash?: boolean; only?: boolean }
/** One entry under a folder, by its path from there. `size` and `modifiedAt` (ms) are a file's. */
export interface FarEntry {
  path: string
  kind: 'file' | 'folder' | 'link' | 'other'
  size: number
  modifiedAt: number
  mode: number
  target?: string
  hash?: string | null
  /** of one that is not given: why */
  why?: string
}
/**
 * What a copy writes until it is whole: beside the file, on the same disk, hidden, and named for the copy alone, so it
 * stays the same part when the file gets another name.
 */
export const partOf = (file: string, part: string): string => `${file.slice(0, Math.max(file.lastIndexOf('/'), /^[A-Za-z]:|^\\\\/.test(file) ? file.lastIndexOf('\\') : -1) + 1)}.${part}.docket-part`
/** Read loosely: a push this build does not know is skipped. */
export const ServicePushSchema = z.union([
  z.object({ push: z.literal('servers'), rev: z.number().int(), change: ServersStateSchema.omit({ rev: true }).partial() }),
  z.object({ push: z.literal('settled'), wait: ServerWaitSchema, allowed: z.boolean(), error: z.string().nullable(), result: z.unknown() }),
  z.object({ push: z.literal('ended'), sessionId: z.string(), runs: z.array(ServerRunSchema), transfer: ServerTransferSchema.nullable() }),
  FileAskSchema.extend({ push: z.literal('file'), ask: z.string() })
])

export type ServiceReply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string }

/** The first line of a stream's connection. */
export const StreamClaimSchema = z.object({ stream: z.string().min(1).max(64), ticket: z.string().min(1).max(200) })
export const StreamGrantSchema = StreamClaimSchema.extend({ kind: z.enum(STREAM_KINDS) })
export type StreamGrant = z.infer<typeof StreamGrantSchema>

/** One side of a stream, in frames. `send` answers false when the other end is behind: wait for `onDrain`. */
export interface ServerStream {
  readonly kind: StreamKind
  send(frame: StreamFrame): boolean
  onFrame(fn: (frame: StreamFrame) => void): void
  onDrain(fn: () => void): void
  onClose(fn: () => void): void
  close(): void
}

/**
 * The service as its callers see it: the real one (src/main/servers/), the fake one (servers/fake.ts), and the host's
 * client of either (src/main/server/servers/client.ts), so each side is built and tested against the same thing.
 */
export interface ServersService {
  welcome(): ServiceWelcome
  state(): ServersState
  call<M extends ServersMethod>(call: ServiceCall<M>, signal?: AbortSignal): Promise<ServiceAnswer<M>>
  stream(ask: ServiceStreamAsk): Promise<StreamGrant>
  mirror(rows: MirrorRows): void | Promise<void>
  /** Spends the ticket whatever the answer; null for one that is unknown, spent, late or another stream's. */
  join(stream: string, ticket: string): ServerStream | null
  onPush(fn: (push: ServicePush) => void): () => void
  /** Ends everything open and the process with it; the door has answered `end` already */
  end?(): void
}
