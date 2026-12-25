import { z } from 'zod'
import { FileAskSchema, ServerActorSchema, SERVERS_METHODS, ServerWaitSchema, type ServersMethod } from '../contract-servers'
import { MirrorRowsSchema } from './service'

/**
 * Between two computers that run Docket (docs/agents/servers.md "Home, and servers another computer reaches"). Home
 * asks the computer a server is reached from by `servers.far`, a `peer.call` on the link that computer opened; the
 * computer answers it, and says what moved there by `peer.servers` on the same link, so neither end polls.
 */

/** Where the computer asked is to dial home with a stream, on the stream sockets' own path: one use, 30 seconds. */
export const UpStreamSchema = z.object({ stream: z.string().min(8).max(64), ticket: z.string().min(1).max(200) })
export type UpStream = z.infer<typeof UpStreamSchema>

/** The server tools a thread is listed: all where a server lets agents in, `first` where the list is empty and one may be added, else none. */
export const ServerOfferSchema = z.enum(['none', 'first', 'all'])
export type ServerOffer = z.infer<typeof ServerOfferSchema>

const envId = z.string().min(1).max(200)
export const FarArgsSchema = z.discriminatedUnion('op', [
  /** → ServersState of that computer's own service, which now holds `rows` and says each change by `peer.servers` until the link ends */
  z.object({ op: z.literal('rows'), rows: MirrorRowsSchema }),
  /** → ServersState: the same with no change, after a missed push */
  z.object({ op: z.literal('state') }),
  /** → ServiceAnswer: one call, judged again there. `by` is home's word on who asked, as a relayed press is the box's. `up` goes with one whose answer is a stream; `near`: the window that asked runs on that computer, and is given the stream there */
  z.object({ op: z.literal('call'), call: z.object({ method: z.enum(SERVERS_METHODS as [ServersMethod, ...ServersMethod[]]), params: z.unknown(), by: ServerActorSchema }), up: UpStreamSchema.optional(), near: z.boolean().optional() }),
  /** → null: these streams, given `near`, are let go where nobody took them yet: the window that asked is gone */
  z.object({ op: z.literal('drop'), streams: z.array(z.string().min(1).max(64)).max(200) }),
  /** → null: a copy between a server and a file of that computer. It dials home (`up`) and pipes the file there. `by` is who began the copy */
  z.object({ op: z.literal('file'), ask: FileAskSchema, by: ServerActorSchema, up: UpStreamSchema }),
  /** → null: one connection of a web app its service reaches. It dials home (`up`) with it */
  z.object({ op: z.literal('web'), webId: z.string().min(1).max(200), up: UpStreamSchema }),
  /** → null: every act of that computer's own threads that waits for him, whole, and what its threads are listed (`offers`) */
  z.object({ op: z.literal('asks'), offers: ServerOfferSchema.optional(), asks: z.array(z.object({ wait: ServerWaitSchema, line: z.string().max(300) })).max(1000) }),
  /** → null: how such an act ended, one line for the thread */
  z.object({ op: z.literal('tell'), sessionId: envId, line: z.string().max(1000) }),
  /** → ImportList: that computer's own ssh config, on his press at home */
  z.object({ op: z.literal('sshConfig'), by: ServerActorSchema }),
  /** → FarKeys: keys its ssh config names, copied into its own service. No byte of one comes home */
  z.object({ op: z.literal('sshKeys'), files: z.array(z.string().min(1).max(4096)).min(1).max(500), by: ServerActorSchema })
])
export type FarArgs = z.infer<typeof FarArgsSchema>
/** Each file, and the key of the service it is now; else why not. */
export type FarKeys = { file: string; keyId: string | null; words: string | null }[]
/** `servers.far`'s params: the asking host and what it asks. */
export const FarParamsSchema = z.object({ from: envId, args: FarArgsSchema })
export type FarParams = z.infer<typeof FarParamsSchema>

/** How long home waits for an answer: a command answers at once and its output is asked for, so only a file or a transfer's start takes long. */
export const FAR_CALL_MS = 60_000
export const FAR_ROWS_MS = 30_000

/**
 * A thread as home's rows name it: its own id for one of home's, `<computer>:<id>` for one that runs on another
 * computer. Home writes the computer from the link the call came on, so no computer names another's thread.
 */
export const farThread = (env: string, sessionId: string): string => `${env}:${sessionId}`
export function threadPlace(sessionId: string): { env: string | null; id: string } {
  const at = sessionId.indexOf(':')
  return at < 0 ? { env: null, id: sessionId } : { env: sessionId.slice(0, at), id: sessionId.slice(at + 1) }
}
