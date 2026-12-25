import { z } from 'zod'
import type { MethodCapability } from './capabilities'
import { request, type CapsOf, type MethodsOf } from './work/wire'
import { STREAM_KINDS } from './servers/wire'

/**
 * Servers (docs/agents/servers.md): his external machines, reached by SSH and SFTP. Not "Computers", which run Docket.
 *
 * `servers.*` is what a window, the phone and the thread tools ask of the host they are connected to. The host keeps
 * nothing of it: the Servers service (src/main/servers/), a process of its own, holds the connections, the keys and
 * every row below, and takes the same methods over a private protocol (servers/service.ts). `SERVERS_ANSWERS` says
 * what each method answers. No answer carries a private key or a password (contract-servers.test.ts).
 */

const id = z.string().min(1).max(64)
/** A computer that runs Docket, by its environment id. */
const env = z.string().min(1).max(200)
const at = z.number().int().nonnegative()
const count = z.number().int().nonnegative()
const line = z.string().max(500)
/**
 * A path on a server. No param here is named `path` or `cwd`: remote/fence.ts reads those as paths of this computer.
 * A leading `~/` is the login's home; the service resolves it.
 */
export const ServerPathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => !p.includes('\0'), 'a path holds no NUL')
const cells = z.object({ cols: z.number().int().min(2).max(1000), rows: z.number().int().min(1).max(500) })

// ── who ──────────────────────────────────────────────────────────────────

/** Who asked, as the host says it to the service: his press, a thread by its id, or the service itself. */
export const ServerActorSchema = z.discriminatedUnion('who', [
  /** `via`: how the press was proved (hisPress.ts): `window`, `key:<id>`, `operator`; null for a call that needs no proof */
  z.object({ who: z.literal('owner'), via: z.string().max(200).nullable() }),
  /** `jobs`: the jobs whose things the thread has now, by workspace id, as its computer says; a server kept to some jobs is judged by it */
  z.object({ who: z.literal('agent'), sessionId: z.string().min(1).max(200), jobs: z.array(z.string().max(200)).max(50).optional() }),
  z.object({ who: z.literal('service') })
])
export type ServerActor = z.infer<typeof ServerActorSchema>

/** What agents may do on a server: nothing, each act on his press, or any act. */
export const SERVER_ACCESS = ['off', 'ask', 'free'] as const
export const ServerAccessSchema = z.enum(SERVER_ACCESS)
export type ServerAccess = z.infer<typeof ServerAccessSchema>

// ── the rows ─────────────────────────────────────────────────────────────

const name = z.string().trim().min(1).max(80)
/** An address: a name, an IPv4 or an IPv6, with no space, no `@` and no leading dash (it is an argument to OpenSSH in the fallback). */
export const ServerHostSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^[A-Za-z0-9_:[\]][A-Za-z0-9._:%[\]-]*$/, 'a name or an IP address')
export const ServerUserSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\s@:/\\'"`$-][^\s@:/\\'"`$]*$/, 'a login name')
const port = z.number().int().min(1).max(65535)

/** The jobs whose threads may see a server, by workspace id; null is every thread (on a server: as its group has it). */
const jobs = z.array(z.string().min(1).max(200)).min(1).max(200).nullable()

export const ServerGroupSchema = z.object({ id, name, access: ServerAccessSchema.nullable(), jobs: jobs.optional(), position: count })
export type ServerGroup = z.infer<typeof ServerGroupSchema>

/** How Docket signs in: a key by id, a password the service keeps, or the system's OpenSSH (hardware keys, certificates). */
export const ServerAuthSchema = z.discriminatedUnion('by', [
  z.object({ by: z.literal('key'), keyId: id }),
  z.object({ by: z.literal('password') }),
  /** `configHost`: the `Host` of the computer's own ssh config it uses; OpenSSH reads the keys, the service holds none */
  z.object({ by: z.literal('openssh'), configHost: ServerHostSchema.nullable() })
])
export type ServerAuth = z.infer<typeof ServerAuthSchema>

export const ServerFactsSchema = z.object({ os: line.nullable(), tar: z.boolean(), tmux: z.boolean(), readAt: at })
export type ServerFacts = z.infer<typeof ServerFactsSchema>

export const ServerSchema = z.object({
  id,
  name,
  host: ServerHostSchema,
  port,
  user: ServerUserSchema,
  auth: ServerAuthSchema,
  /** a password is kept in the service; what it is never leaves it */
  hasPassword: z.boolean(),
  groupId: id.nullable(),
  /** null: its group's, else Ask */
  access: ServerAccessSchema.nullable(),
  jobs: jobs.optional(),
  /** the computer whose service holds the connection; null is home (the box, or this computer with no box) */
  reachFrom: env.nullable(),
  /** reached through another server (OpenSSH's ProxyJump) */
  via: id.nullable(),
  /** where a terminal and a command start; null is the login's home */
  startIn: ServerPathSchema.nullable(),
  /** read at a test or a connection; null before one */
  facts: ServerFactsSchema.nullable(),
  position: count,
  createdBy: ServerActorSchema,
  createdAt: at,
  updatedAt: at
})
export type Server = z.infer<typeof ServerSchema>

/** The connection itself, one a server, apart from its row since it moves often. */
export const SERVER_LINK_STATES = ['idle', 'connecting', 'ready', 'failed'] as const
export const ServerErrorCodeSchema = z.string().max(40)
/** What a sign-in wants of him, where he sits: a touch of a security key, or something he types. */
export const SIGN_IN_ASKS = ['touch', 'pin', 'passphrase', 'password', 'code'] as const
export const SignInAskSchema = z.object({
  id,
  kind: z.enum(SIGN_IN_ASKS),
  /** the key's name, or the server's own question; empty where there is none. A server's words are shown, never trusted */
  what: z.string().max(200),
  /** when it gives up */
  until: at
})
export type SignInAsk = z.infer<typeof SignInAskSchema>
export const ServerLiveSchema = z.object({
  serverId: id,
  state: z.enum(SERVER_LINK_STATES),
  /** servers/words.ts `ServersErrorCode`, and its words */
  error: z.object({ code: ServerErrorCodeSchema, words: line }).nullable(),
  /** the round trip of its last keepalive */
  latencyMs: count.nullable(),
  since: at,
  /** a sign-in waits for him (`servers.signIn.answer`): its first, or while `ready` one more for a lent key */
  asks: SignInAskSchema.optional()
})
export type ServerLive = z.infer<typeof ServerLiveSchema>

export const SERVER_KEY_KINDS = ['ed25519', 'rsa', 'ecdsa'] as const
export const ServerKeySchema = z.object({
  id,
  name,
  kind: z.enum(SERVER_KEY_KINDS),
  /** `SHA256:…`, as ssh-keygen -l prints it */
  fingerprint: z.string().max(100),
  /** the one line that goes in authorized_keys: public by nature */
  publicKey: z.string().max(20_000),
  /** the computer whose service made and holds it; null is home. A key never moves: a server reached from elsewhere needs one there */
  heldAt: env.nullable(),
  from: z.enum(['made', 'imported']),
  /** it was imported with a passphrase the service does not keep: it opens only after he types it, until the service ends */
  locked: z.boolean(),
  /** where Docket installed it, so Replace and Remove know every place */
  installs: z.array(z.object({ serverId: id, user: ServerUserSchema, at })).max(2000),
  createdBy: ServerActorSchema,
  createdAt: at,
  lastUsedAt: at.nullable()
})
export type ServerKey = z.infer<typeof ServerKeySchema>

const offeredHostKey = z.object({ type: z.string().max(60), fingerprint: z.string().max(100), at })
export const ServerHostKeySchema = z.object({
  serverId: id,
  /** taken at the first connection, or by his press */
  trusted: offeredHostKey.extend({ by: z.enum(['first', 'owner']) }),
  /** another one the server offered since: nothing connects until he accepts it */
  changed: offeredHostKey.nullable()
})
export type ServerHostKey = z.infer<typeof ServerHostKeySchema>

/** What `ssh <alias>` says on the first server of a link. */
export const PairAliasSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'small letters, digits and dashes')
/** One line of a shell. A backslash at its end would open the quotes it stands in on the server's list of keys. */
export const PairCommandSchema = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  // eslint-disable-next-line no-control-regex
  .regex(/^[^\u0000-\u001f\u007f]*[^\\\u0000-\u001f\u007f]$/, 'one line, with no backslash at its end')
/** Servers one session may sign in to with a lent key. */
export const LEND_MOST = 20
const lend = z.array(id).min(1).max(LEND_MOST)

/**
 * A lasting link: the first server signs in to the second with a key made there for this alone, whose public half stands
 * on the second. Both go with the link. A key lent for one session leaves no row here: `ServerTerminal.lends`.
 */
export const ServerPairSchema = z.object({
  id,
  fromId: id,
  toId: id,
  alias: PairAliasSchema,
  /** where the first finds the second, which may be another address than Docket's own way there */
  host: ServerHostSchema,
  port,
  /** the one address the second takes the key from; null is any */
  onlyFrom: z.string().max(100).nullable(),
  /** the one command it runs, whatever is asked; null is any */
  command: z.string().max(2000).nullable(),
  /** null until its key is made */
  fingerprint: z.string().max(100).nullable(),
  /** `failed`: it was not made whole, or it no longer works; `error` says which */
  state: z.enum(['making', 'ready', 'failed']),
  error: line.nullable(),
  /** when it last signed in, in a test of Docket's own */
  checkedAt: at.nullable(),
  createdBy: ServerActorSchema,
  createdAt: at
})
export type ServerPair = z.infer<typeof ServerPairSchema>

/** Who types into a terminal now. Everyone else watches; his Take over moves it (`servers.terminal.drive`). */
export const TerminalDriverSchema = z.discriminatedUnion('who', [z.object({ who: z.literal('owner'), stream: id }), z.object({ who: z.literal('agent'), sessionId: z.string().min(1).max(200) })])
export type TerminalDriver = z.infer<typeof TerminalDriverSchema>

export const ServerTerminalSchema = z.object({
  id,
  serverId: id,
  title: z.string().max(200),
  /** the thread it was opened in; null for one of the Servers page */
  sessionId: z.string().min(1).max(200).nullable(),
  ...cells.shape,
  driver: TerminalDriverSchema.nullable(),
  /** sockets watching it now */
  viewers: count,
  state: z.enum(['open', 'ended']),
  ended: z.object({ code: z.number().int().nullable(), signal: z.string().max(20).nullable(), why: line.nullable(), at }).nullable(),
  /** it runs inside tmux on the server, so it outlives the service too */
  tmux: z.boolean(),
  /** where its shell stands, as the shell itself told its terminal; absent or null where it tells nothing */
  folder: ServerPathSchema.nullable().optional(),
  /** the servers it may sign in to with a key lent for as long as it is open */
  lends: z.array(id).max(LEND_MOST).optional(),
  openedBy: ServerActorSchema,
  openedAt: at
})
export type ServerTerminal = z.infer<typeof ServerTerminalSchema>

/** One command, with no terminal. Its output is asked for by offset (`servers.run.output`). */
export const ServerRunSchema = z.object({
  id,
  serverId: id,
  command: z.string().max(100_000),
  /** where it started; null is the server's `startIn` */
  folder: ServerPathSchema.nullable(),
  sessionId: z.string().min(1).max(200).nullable(),
  /** the servers it may sign in to with a key lent while it runs */
  lends: z.array(id).max(LEND_MOST).optional(),
  /** `waiting` with no `waitId`: for its turn in its set, not for him */
  state: z.enum(['waiting', 'running', 'done', 'failed', 'refused', 'stopped']),
  /** the ask it waits on (`ServerWait`) */
  waitId: id.nullable(),
  exit: z.number().int().nullable(),
  signal: z.string().max(20).nullable(),
  error: line.nullable(),
  /** bytes of output so far; past RUN_KEEP_BYTES the start is dropped */
  bytes: count,
  /** the commands it was started with, one on each of several servers (`servers.run.each`) */
  set: id.optional(),
  /** its thread is woken when it ends: with a `set`, when the last of them does */
  tell: z.boolean().optional(),
  by: ServerActorSchema,
  startedAt: at,
  endedAt: at.nullable()
})
export type ServerRun = z.infer<typeof ServerRunSchema>

/**
 * What an agent's act does on a server, as access judges it (servers/rules.ts). Two always wait for him, whatever the
 * access: `owner`, one of his own acts that a thread asks for (`SERVERS_ASKED`), and `secret`, a password or a
 * passphrase only he types: `servers.secret.set` answers that one, and an allow with nothing typed does not.
 */
export const SERVER_ACTS = ['look', 'run', 'type', 'read', 'write', 'transfer', 'key', 'link', 'web', 'owner', 'secret'] as const
export const ServerActSchema = z.enum(SERVER_ACTS)
export type ServerAct = z.infer<typeof ServerActSchema>

/** An agent's act on a server set to Ask, waiting for his press. Kept by the service, so a Docket restart loses none. */
export const ServerWaitSchema = z.object({
  id,
  act: ServerActSchema,
  /** every server it touches; none for a key that is on no server */
  serverIds: z.array(id).max(100),
  /** what would run, whole and exact: the command, the typed text, the paths, a file's new words */
  exactly: z.string().max(100_000),
  sessionId: z.string().min(1).max(200),
  /** with `secret`: what he types it for, as `servers.secret.set` takes it */
  of: z.object({ at: z.enum(['server', 'key']), id }).optional(),
  askedAt: at
})
export type ServerWait = z.infer<typeof ServerWaitSchema>

/**
 * His Allow for this thread: its acts on this server run without a wait while the server is on Ask. It goes when he
 * ends it, when access is set there again, and when the server is removed or pointed elsewhere.
 */
export const ServerPassSchema = z.object({ id, sessionId: z.string().min(1).max(200), serverId: id, at })
export type ServerPass = z.infer<typeof ServerPassSchema>

export const ServerFileSchema = z.object({
  name: z.string().min(1).max(1024),
  kind: z.enum(['file', 'folder', 'link', 'other']),
  /** a link's own kind is `link`; this is what it leads to, null when broken */
  leadsTo: z.enum(['file', 'folder', 'other']).nullable(),
  /** where a link points, as it is written there */
  target: z.string().max(4096).nullable().optional(),
  size: count,
  modifiedAt: at,
  /** the permission bits: 0o755 */
  mode: count,
  owner: z.string().max(100).nullable(),
  group: z.string().max(100).nullable()
})
export type ServerFile = z.infer<typeof ServerFileSchema>

/** An end of a transfer: a path on a server, or on a computer that runs Docket, which that computer's fence judges first. */
export const TransferPlaceSchema = z.discriminatedUnion('at', [
  z.object({ at: z.literal('server'), serverId: id, file: ServerPathSchema }),
  z.object({ at: z.literal('computer'), env, file: ServerPathSchema })
])
export type TransferPlace = z.infer<typeof TransferPlaceSchema>

export const TRANSFER_CLASHES = ['ask', 'replace', 'skip', 'both'] as const
export const ServerTransferSchema = z.object({
  id,
  from: z.array(TransferPlaceSchema).min(1).max(1000),
  /** the folder it goes into */
  to: TransferPlaceSchema,
  /** `direct`: the two servers speak to each other; `through`: streamed through the service; null while it finds out */
  route: z.enum(['direct', 'through']).nullable(),
  /** between two servers, why the bytes go through the service */
  routeWhy: line.nullable().optional(),
  /** `tar`: one stream for a folder; `files`: SFTP, one by one */
  shape: z.enum(['tar', 'files']).nullable(),
  state: z.enum(['waiting', 'queued', 'running', 'paused', 'clash', 'done', 'failed', 'stopped']),
  waitId: id.nullable(),
  clash: z.enum(TRANSFER_CLASHES),
  /** the names already there, while `state` is `clash` */
  clashes: z.array(z.string().max(1024)).max(100),
  bytes: count,
  totalBytes: count.nullable(),
  files: count,
  totalFiles: count.nullable(),
  /** the file on its way */
  now: z.string().max(4096).nullable(),
  bytesPerSecond: count.nullable(),
  /** why it failed; while it runs, what it waits for (a line that dropped, a Docket that is away); on a copy that is done, what was left out */
  error: line.nullable(),
  /** its thread is woken when it ends or stops at a name that is taken */
  tell: z.boolean().optional(),
  by: ServerActorSchema,
  startedAt: at,
  endedAt: at.nullable()
})
export type ServerTransfer = z.infer<typeof ServerTransferSchema>

/** Where an open web app answers: a computer that listens for it on its own 127.0.0.1, at `port`; null while it does not, with why. */
export const WebSeatSchema = z.object({ env, port: port.nullable(), error: line.nullable() })
export type WebSeat = z.infer<typeof WebSeatSchema>
/**
 * A web app, or any other port, on a server or on a machine that server reaches. While it is `open`, each computer in
 * `on` listens on its own loopback and every connection goes through the server's one SSH connection (servers/web.ts).
 */
export const ServerWebSchema = z.object({
  id,
  serverId: id,
  /** as the server reaches it: 127.0.0.1 unless named */
  host: ServerHostSchema,
  port,
  name: name.nullable(),
  /** stays in his list while it is closed; one a thread opened goes when it closes */
  kept: z.boolean(),
  /** what answered when it was opened; null for a port that is no web page, a database say */
  scheme: z.enum(['http', 'https']).nullable(),
  open: z.boolean(),
  /** the computers that listen for it */
  on: z.array(env).max(20),
  /** added by home's host, the service knows nothing of it: where each of `on` listens */
  at: z.array(WebSeatSchema).max(20),
  /** why its last connection was not made, while it is open */
  error: line.nullable(),
  sessionId: z.string().min(1).max(200).nullable(),
  openedBy: ServerActorSchema,
  openedAt: at
})
export type ServerWeb = z.infer<typeof ServerWebSchema>

/** A port that listens on a server. `name`: the program, or what the port is known for; null when neither is known. */
export const ServerPortSchema = z.object({
  port,
  /** how the server itself reaches it: 127.0.0.1, or the one address it listens on */
  host: ServerHostSchema,
  name: z.string().max(80).nullable(),
  /** a database or another program that shows no page */
  page: z.boolean()
})
export type ServerPort = z.infer<typeof ServerPortSchema>
/** Ports one reading answers. */
export const SERVERS_PORTS_MAX = 200

/** One line of the record: who did what where. Never a secret, a file's words or a command's output. */
export const ServerRecordSchema = z.object({
  seq: count,
  at,
  by: ServerActorSchema,
  /** the method, or the service's own word (`connect`, `host-key-changed`) */
  act: z.string().max(60),
  serverId: id.nullable(),
  /** the command, the path, the key's name */
  what: z.string().max(2000),
  outcome: z.enum(['ok', 'failed', 'refused', 'asked', 'allowed']),
  /** why a command failed: its exit code, or the error */
  why: z.string().max(500).optional()
})
export type ServerRecord = z.infer<typeof ServerRecordSchema>

/**
 * The service as this host finds it:
 *   absent    not set up here: nothing is kept, and every call but `servers.state` is refused in these words (`why`)
 *   starting  being started, or its first hello is out
 *   ready     answering
 *   away      it was there and does not answer; the host asks again
 *   old       it runs, and speaks a protocol this Docket cannot
 */
export const SERVICE_STATES = ['absent', 'starting', 'ready', 'away', 'old'] as const
export const ServersServiceStateSchema = z.object({
  state: z.enum(SERVICE_STATES),
  why: line.nullable(),
  /** the build it runs, and whether this Docket carries a newer one: it is replaced only when nothing is open, or on his press */
  build: z.string().max(100).nullable(),
  updateWaits: z.boolean(),
  startedAt: at.nullable()
})
export type ServersServiceState = z.infer<typeof ServersServiceStateSchema>

/** Everything a window draws, in one answer; each push then replaces the lists it names. */
export const ServersStateSchema = z.object({
  /** up by one at each change; a push whose `rev` is not the next one means a missed push: ask again */
  rev: count,
  service: ServersServiceStateSchema,
  groups: z.array(ServerGroupSchema),
  servers: z.array(ServerSchema),
  live: z.array(ServerLiveSchema),
  keys: z.array(ServerKeySchema),
  hostKeys: z.array(ServerHostKeySchema),
  pairs: z.array(ServerPairSchema),
  terminals: z.array(ServerTerminalSchema),
  /** the newest RUNS_KEPT */
  runs: z.array(ServerRunSchema),
  waits: z.array(ServerWaitSchema),
  passes: z.array(ServerPassSchema),
  /** live ones, and the ended ones he has not cleared */
  transfers: z.array(ServerTransferSchema),
  web: z.array(ServerWebSchema)
})
export type ServersState = z.infer<typeof ServersStateSchema>
export const emptyServersState = (service: ServersServiceState): ServersState => ({
  rev: 0,
  service,
  groups: [],
  servers: [],
  live: [],
  keys: [],
  hostKeys: [],
  pairs: [],
  terminals: [],
  runs: [],
  waits: [],
  passes: [],
  transfers: [],
  web: []
})

/** To sockets that asked `servers.state {watch: true}`: the lists that changed, whole. */
export type ServersPush = { push: 'servers'; rev: number; change: Partial<Omit<ServersState, 'rev'>> }

// ── limits ───────────────────────────────────────────────────────────────

/** Lines a terminal keeps above its screen, in the service. */
export const TERMINAL_SCROLLBACK = 5_000
/** Output a command keeps; the start goes first. */
export const RUN_KEEP_BYTES = 4 * 1024 * 1024
export const RUNS_KEPT = 200
/** One answer of `servers.run.output`, and one piece of a file, in bytes before base64. */
export const SERVERS_PIECE_BYTES = 1024 * 1024
/** A file the window opens to edit; larger ones are transferred. */
export const SERVERS_EDIT_MAX_BYTES = 8 * 1024 * 1024
/** Entries one listing answers; past it `more` is true. */
export const SERVERS_LIST_MAX = 10_000
/** Servers one command goes to at once, and how many of them it runs on together unless told. */
export const SERVERS_EACH_MAX = 100
export const SERVERS_AT_ONCE = 5
/** Names one search answers. */
export const SERVERS_FIND_MAX = 1000

// ── the methods ──────────────────────────────────────────────────────────

/** What he or an agent may say of a server. A new one with no `access` starts on Ask. */
const ServerPatchSchema = z.object({
  name: name.optional(),
  host: ServerHostSchema.optional(),
  port: port.optional(),
  user: ServerUserSchema.optional(),
  auth: ServerAuthSchema.optional(),
  groupId: id.nullable().optional(),
  reachFrom: env.nullable().optional(),
  via: id.nullable().optional(),
  startIn: ServerPathSchema.nullable().optional(),
  position: count.optional()
})
export type ServerPatch = z.infer<typeof ServerPatchSchema>

/** What a computer's Docket is asked of one of its files, for a copy (servers/service.ts `ServicePush`). */
export const FileAskSchema = z.object({
  file: z.string().max(4096), write: z.boolean(), offset: z.number().int().nonnegative(), env: z.string().max(200).optional(), replace: z.boolean().optional(),
  part: z.string().regex(/^[\w-]{1,40}$/).optional(), what: z.enum(['look', 'list', 'tar', 'drop']).optional(), hash: z.boolean().optional(), only: z.boolean().optional()
})

/** A user or a group of a server, by name or number, as `chown` takes it: no option, no colon. */
export const ServerOwnerSchema = z.string().regex(/^[A-Za-z0-9_.][A-Za-z0-9_.@\\-]{0,99}\$?$/, 'a user or a group')
const piece = z.string().max(Math.ceil((SERVERS_PIECE_BYTES * 4) / 3) + 4)
const sessionId = z.string().min(1).max(200)

export const ServersRequestSchemas = [
  /** → ServersState. `watch`: this socket then hears `servers` pushes until it closes. Answers with the service absent too. */
  request('servers.state', z.object({ watch: z.boolean().optional() })),
  /** → ServersServiceState: starts it where the app may (a Mac or a PC), or replaces it with this Docket's build, which ends what is open. His press */
  request('servers.service.restart', z.object({})),

  // servers and groups
  /** → Server: a new one with no `id` (needs `host` and `user`), else the patch. A change of where it points drops its password, host key and any Run freely (rules.ts) */
  request('servers.save', z.object({ id: id.optional(), patch: ServerPatchSchema })),
  /** → null: its terminals, saved password, host key and pairs go with it. His press */
  request('servers.remove', z.object({ id })),
  /** → ServerGroup */
  request('servers.group.save', z.object({ id: id.optional(), name: name.optional(), position: count.optional() })),
  /** → null: its servers stay, in no group, on the access they had. His press */
  request('servers.group.remove', z.object({ id })),
  /** → ServerTest: connects, reads the facts, hangs up nothing */
  request('servers.test', z.object({ id })),
  /** → null: ends the connection and all it carries */
  request('servers.disconnect', z.object({ id })),
  /** → null. null follows the group (a server) or is Ask (a group). Raising it is his press; lowering it anyone's */
  request('servers.access.set', z.object({ of: z.discriminatedUnion('at', [z.object({ at: z.literal('server'), id }), z.object({ at: z.literal('group'), id })]), access: ServerAccessSchema.nullable() })),
  /** → null: which jobs' threads may see a server or a group's; null is every one (a server: as its group). His press */
  request('servers.jobs.set', z.object({ of: z.discriminatedUnion('at', [z.object({ at: z.literal('server'), id }), z.object({ at: z.literal('group'), id })]), jobs })),
  /** → ServerHostKey: `fingerprint` is the one he saw, so another change in between is refused. His press */
  request('servers.hostKey.accept', z.object({ serverId: id, fingerprint: z.string().min(1).max(100), /** of a server that has shown none yet: the key his own known hosts name, kept before the first sign-in */ type: z.string().min(1).max(60).optional() })),
  /** → null: what a sign-in asked him for (`ServerLive.asks`); null is no. His press */
  request('servers.signIn.answer', z.object({ serverId: id, ask: id, secret: z.string().max(1000).nullable() })),
  /**
   * → null: a password he typed for a server, or the passphrase of a key. `keep: false`: used for the next sign-in and
   * dropped. null clears it. His press. Nothing logs, records or answers these params (`SERVERS_SECRET_METHODS`).
   */
  request('servers.secret.set', z.object({ of: z.discriminatedUnion('at', [z.object({ at: z.literal('server'), id }), z.object({ at: z.literal('key'), id })]), secret: z.string().max(4096).nullable(), keep: z.boolean() })),
  /** → null: a thread asks him to type one, as an ask of its own (`secret`). It answers once it is there */
  request('servers.secret.ask', z.object({ of: z.discriminatedUnion('at', [z.object({ at: z.literal('server'), id }), z.object({ at: z.literal('key'), id })]) })),

  // keys
  /** → ServerKey: made in the service at `heldAt` */
  request('servers.keys.make', z.object({ name, kind: z.enum(['ed25519', 'rsa']).optional(), heldAt: env.nullable().optional() })),
  /** → ServerKey: the text of a private key file. His press */
  request('servers.keys.import', z.object({ name, privateKey: z.string().min(1).max(50_000), passphrase: z.string().max(4096).optional(), heldAt: env.nullable().optional() })),
  /** → ServerKey */
  request('servers.keys.rename', z.object({ id, name })),
  /** → ServerKey: adds its public line to the login's authorized_keys, over the way the server is signed in to now, then signs in with it */
  request('servers.keys.install', z.object({ id, serverId: id, use: z.boolean().optional() })),
  /** → KeyReplaceAnswer: a new key, installed and proved everywhere the old one was, before the old one is taken off; one that fails keeps the old. `with`: a key there is already, so the ones that failed can be tried again with the same new key */
  request('servers.keys.replace', z.object({ id, with: id.optional() })),
  /** → ServerKey: its line is taken off this one server. Refused while the server signs in no other way */
  request('servers.keys.uninstall', z.object({ id, serverId: id })),
  /** → null: gone from the service, and from each server it can still take it off. His press */
  request('servers.keys.remove', z.object({ id })),

  // one server to another
  /** → ServerPair, once it signs in. `host`, `port`: where the first finds the second, if not where Docket does. `onlyFrom`: the second takes the key from the first's own address alone */
  request('servers.pairs.add', z.object({ fromId: id, toId: id, alias: PairAliasSchema.optional(), host: ServerHostSchema.optional(), port: port.optional(), onlyFrom: z.boolean().optional(), command: PairCommandSchema.optional() })),
  /** → ServerPair: signs in over it, with what the first knows of the second brought up to date */
  request('servers.pairs.test', z.object({ id })),
  /** → null: its key is taken off both ends. An end that cannot be reached keeps the link, `failed`; with `anyway` it goes, and that end is cleaned when it is next reached */
  request('servers.pairs.remove', z.object({ id, anyway: z.boolean().optional() })),

  // terminals
  /** → ServerTerminal, with its first size; attach to see it. `folder`: it starts there, not in the server's `startIn`; a Windows server starts in the login's home. `lend`: the servers it may sign in to from there, with a key that never leaves the service */
  request('servers.terminal.open', z.object({ serverId: id, sessionId: sessionId.optional(), ...cells.shape, title: z.string().trim().min(1).max(200).optional(), tmux: z.boolean().optional(), folder: ServerPathSchema.optional(), lend: lend.optional() })),
  /** → StreamOpenAnswer: `drive` asks for the keyboard too, given when nobody holds it. `near`: the computer the window runs on, whose own server's stream it then gets straight, if the asked host knows the window's key as that computer's */
  request('servers.terminal.attach', z.object({ terminalId: id, drive: z.boolean().optional(), near: env.optional() })),
  /** → ServerTerminal: Take over (`take: true`, from anyone, the caller's own stream) or Hand back */
  request('servers.terminal.drive', z.object({ terminalId: id, stream: id, take: z.boolean() })),
  /** → ServerTerminal */
  request('servers.terminal.rename', z.object({ terminalId: id, title: z.string().trim().min(1).max(200) })),
  /** → TerminalText: the screen as words, from the service's own copy; `lines` above it too */
  request('servers.terminal.text', z.object({ terminalId: id, lines: z.number().int().min(0).max(TERMINAL_SCROLLBACK).optional() })),
  /** → null: text typed with no stream (a thread's, a phone's quick key), refused while someone else drives */
  request('servers.terminal.type', z.object({ terminalId: id, text: z.string().min(1).max(100_000) })),
  /** → null */
  request('servers.terminal.close', z.object({ terminalId: id })),

  // commands
  /** → ServerRun, at once: running, or waiting on his press */
  request('servers.run', z.object({ serverId: id, command: z.string().min(1).max(100_000), folder: ServerPathSchema.optional(), sessionId: sessionId.optional(), timeoutMs: z.number().int().min(1000).max(86_400_000).optional(), lend: lend.optional() })),
  /** → RunsStarted: one command on several servers, `atOnce` of them at a time, each with a row of its own. One ask for all of them */
  request(
    'servers.run.each',
    z.object({ serverIds: z.array(id).min(1).max(SERVERS_EACH_MAX), command: z.string().min(1).max(100_000), folder: ServerPathSchema.optional(), timeoutMs: z.number().int().min(1000).max(86_400_000).optional(), atOnce: z.number().int().min(1).max(SERVERS_EACH_MAX).optional() })
  ),
  /**
   * → RunOutput: from `after`; `waitMs` holds the answer until there is more or it ended. `only`: one of its two outputs,
   * on the same count of bytes. `tell`: a thread that stops waiting is woken when it ends, if it has not
   */
  request('servers.run.output', z.object({ runId: id, after: count.optional(), waitMs: z.number().int().min(0).max(30_000).optional(), only: z.enum(['out', 'err']).optional(), tell: z.boolean().optional() })),
  /** → ServerRun */
  request('servers.run.stop', z.object({ runId: id })),
  /** → null: his answer to an agent's act that waits. `thread`: with an allow, a pass for that thread on every server it touches. His press; Away answers none */
  request('servers.waits.decide', z.object({ waitId: id, allow: z.boolean(), thread: z.boolean().optional() })),
  /** → null: a pass ends, and that thread waits there again */
  request('servers.pass.end', z.object({ id })),

  // files
  /** → FileList, the folder's real path with it */
  request(
    'servers.files.list',
    /** `pages`: answers with the first rows as soon as they are here, and a `next` to ask for the rest with; rows come in the server's own order */
    z.object({ serverId: id, folder: ServerPathSchema, pages: z.boolean().optional(), next: id.optional() })
  ),
  /** → FileStat: one entry, a link as itself */
  request('servers.files.stat', z.object({ serverId: id, file: ServerPathSchema })),
  /** → FileFound: names under a folder that hold these letters, in any case; links are not followed */
  request('servers.files.find', z.object({ serverId: id, folder: ServerPathSchema, name: z.string().trim().min(1).max(200), limit: z.number().int().min(1).max(SERVERS_FIND_MAX).optional() })),
  /** → FileSpace: of the disk the folder is on */
  request('servers.files.space', z.object({ serverId: id, folder: ServerPathSchema })),
  /** → FilePiece: of one version of the whole file. With no `offset` it is opened to edit, and one past SERVERS_EDIT_MAX_BYTES is refused `too-large`. `now`: those bytes as they are this moment, of a log that grows: the rest is not read, and pieces need not be of one version */
  request('servers.files.read', z.object({ serverId: id, file: ServerPathSchema, offset: count.optional(), length: z.number().int().min(1).max(SERVERS_PIECE_BYTES).optional(), now: z.boolean().optional() })),
  /** → FileWritten: the whole file, written beside it and renamed into place. `base` is the version read; null for a new file; another version there is refused */
  request('servers.files.write', z.object({ serverId: id, file: ServerPathSchema, data: z.string().max(Math.ceil((SERVERS_EDIT_MAX_BYTES * 4) / 3) + 4), base: z.string().max(100).nullable() })),
  /** → null */
  request(
    'servers.files.change',
    z.object({
      serverId: id,
      change: z.discriminatedUnion('op', [
        z.object({ op: z.literal('folder'), at: ServerPathSchema }),
        z.object({ op: z.literal('move'), from: ServerPathSchema, to: ServerPathSchema }),
        /** a folder with all in it: `all` says he was told */
        z.object({ op: z.literal('delete'), at: z.array(ServerPathSchema).min(1).max(1000), all: z.boolean() }),
        /** `all`: the files in it too, and its folders with the right to enter wherever there is one to read */
        z.object({ op: z.literal('mode'), at: ServerPathSchema, mode: z.number().int().min(0).max(0o7777), all: z.boolean() }),
        /** by name, or by number */
        z.object({ op: z.literal('owner'), at: ServerPathSchema, owner: ServerOwnerSchema.optional(), group: ServerOwnerSchema.optional(), all: z.boolean() }),
        /** a link at `at` that points to `to`, kept as it is written: a relative one is read from the link's own folder */
        z.object({ op: z.literal('link'), at: ServerPathSchema, to: ServerPathSchema })
      ])
    })
  ),
  /** → ServerTransfer: copies files and folders into a folder. Both ends on one server: that server copies */
  request('servers.transfers.start', z.object({ from: z.array(TransferPlaceSchema).min(1).max(1000), to: TransferPlaceSchema, clash: z.enum(TRANSFER_CLASHES).optional(), sessionId: sessionId.optional() })),
  /** → ServerTransfer, or null once cleared; `answer` settles a `clash`; `tell`: a thread that stops waiting is woken when it ends */
  request('servers.transfers.act', z.object({ id, act: z.enum(['pause', 'resume', 'stop', 'clear', 'answer', 'tell']), clash: z.enum(['replace', 'skip', 'both']).optional() })),

  // web apps, import, the record
  /** → ServerWeb, open on the computer `on` (home when absent). One already in the list for that port is opened again */
  request('servers.web.open', z.object({ serverId: id, port, host: ServerHostSchema.optional(), name: name.optional(), on: env.optional(), sessionId: sessionId.optional() })),
  /** → ServerWeb: names it, and keeps one a thread opened */
  request('servers.web.save', z.object({ id, name })),
  /** → null: nobody listens for it any more, and its connections end */
  request('servers.web.close', z.object({ id })),
  /** → null: the same, and it leaves the list */
  request('servers.web.remove', z.object({ id })),
  /** → ServerPorts: what listens there now, read when asked */
  request('servers.web.ports', z.object({ serverId: id })),
  /** → ImportList: the `Host` rows of a computer's own ssh config, read there; no key's bytes. His press */
  request('servers.import.read', z.object({ env: env.nullable() })),
  /** → ImportTaken: the rows he picked, and the ones they are reached through; one that is here already is left as it is. `withKeys` copies the key files they name into the service of that computer; else they stay where they are, and its OpenSSH signs in with them. His press */
  request('servers.import.take', z.object({ env: env.nullable(), hosts: z.array(ServerHostSchema).min(1).max(500), withKeys: z.boolean() })),
  /** → RecordPage, newest first. `env`: the record of the computer a server is reached from, each service keeping its own; `find`: words in what was done */
  request('servers.record', z.object({ serverId: id.optional(), sessionId: sessionId.optional(), find: z.string().trim().min(1).max(200).optional(), env: env.nullable().optional(), before: count.optional(), limit: z.number().int().min(1).max(500).optional() })),

  // the bridge of a harness with no in-process tools (scripts/app-mcp-bridge.mjs); its calls carry the thread's `appToken`
  /** → { tools }: what this thread is listed */
  request('app.serverTools', z.object({ sessionId: z.string() })),
  /** → { text, isError? } */
  request('app.server', z.object({ sessionId: z.string(), tool: z.string().max(40), args: z.record(z.string(), z.unknown()) })),

  // another computer's Docket, on the link it registered (servers/peer.ts)
  request(
    'peer.servers',
    z.discriminatedUnion('op', [
      /** → null: a push of the service there, for the lists home joins */
      z.object({ op: z.literal('said'), push: z.unknown() }),
      /** → { up }: a copy of the service there needs a file of home's, or of another computer: it dials home, and has the file on that stream */
      z.object({ op: z.literal('file'), ask: FileAskSchema }),
      /** → ServiceAnswer: a thread of that computer asks home, as that thread. No press travels this way */
      z.object({ op: z.literal('call'), method: z.string().max(60), params: z.unknown(), sessionId: z.string().min(1).max(100), jobs: z.array(z.string().max(200)).max(50).optional() })
    ])
  )
] as const

export type ServersMethod = Extract<MethodsOf<typeof ServersRequestSchemas>, `servers.${string}`>
export type ServersRequest = Extract<z.infer<(typeof ServersRequestSchemas)[number]>, { method: ServersMethod }>
export type ServersParams<M extends ServersMethod> = Extract<ServersRequest, { method: M }>['params']
export const SERVERS_METHODS = ServersRequestSchemas.map((s) => s.shape.method.value).filter((m): m is ServersMethod => m.startsWith('servers.'))

/**
 * What a key needs. A bare socket of this computer (any thread's shell) holds read and operate (localCaller.ts), so
 * every method needs `approve`, the state too, since it holds the commands that ran: a shell cannot go round the tools. His own presses ask `hisPress` on top (`SERVERS_HIS_PRESS`).
 */
export const SERVERS_CAPS = {
  'servers.state': 'approve',
  'servers.service.restart': 'approve',
  'servers.save': 'approve',
  'servers.remove': 'approve',
  'servers.group.save': 'approve',
  'servers.group.remove': 'approve',
  'servers.test': 'approve',
  'servers.disconnect': 'approve',
  'servers.access.set': 'approve',
  'servers.jobs.set': 'approve',
  'servers.hostKey.accept': 'approve',
  'servers.signIn.answer': 'approve',
  'servers.secret.set': 'approve',
  'servers.secret.ask': 'approve',
  'servers.keys.make': 'approve',
  'servers.keys.import': 'approve',
  'servers.keys.rename': 'approve',
  'servers.keys.install': 'approve',
  'servers.keys.replace': 'approve',
  'servers.keys.uninstall': 'approve',
  'servers.keys.remove': 'approve',
  'servers.pairs.add': 'approve',
  'servers.pairs.test': 'approve',
  'servers.pairs.remove': 'approve',
  'servers.terminal.open': 'approve',
  'servers.terminal.attach': 'approve',
  'servers.terminal.drive': 'approve',
  'servers.terminal.rename': 'approve',
  'servers.terminal.text': 'approve',
  'servers.terminal.type': 'approve',
  'servers.terminal.close': 'approve',
  'servers.run': 'approve',
  'servers.run.each': 'approve',
  'servers.run.output': 'approve',
  'servers.run.stop': 'approve',
  'servers.waits.decide': 'approve',
  'servers.pass.end': 'approve',
  'servers.files.list': 'approve',
  'servers.files.stat': 'approve',
  'servers.files.find': 'approve',
  'servers.files.space': 'approve',
  'servers.files.read': 'approve',
  'servers.files.write': 'approve',
  'servers.files.change': 'approve',
  'servers.transfers.start': 'approve',
  'servers.transfers.act': 'approve',
  'servers.web.open': 'approve',
  'servers.web.save': 'approve',
  'servers.web.close': 'approve',
  'servers.web.remove': 'approve',
  'servers.web.ports': 'approve',
  'servers.import.read': 'approve',
  'servers.import.take': 'approve',
  'servers.record': 'approve',
  'app.serverTools': 'local',
  'app.server': 'local',
  // his own computers' links alone: a given one's key holds no admin (ownCaps.ts names it for the `own` ones)
  'peer.servers': 'admin'
} satisfies CapsOf<typeof ServersRequestSchemas> as Record<MethodsOf<typeof ServersRequestSchemas>, MethodCapability>

/** His own press alone (hisPress.ts), whatever the caller holds; no thread's tool calls one. `servers.access.set` joins them when it raises (rules.ts `raises`). */
export const SERVERS_HIS_PRESS: ReadonlySet<ServersMethod> = new Set([
  'servers.service.restart',
  'servers.remove',
  'servers.group.remove',
  'servers.jobs.set',
  'servers.hostKey.accept',
  'servers.signIn.answer',
  'servers.secret.set',
  'servers.keys.import',
  'servers.keys.remove',
  'servers.waits.decide',
  'servers.pass.end',
  'servers.web.save',
  'servers.import.read',
  'servers.import.take'
] satisfies ServersMethod[])

/** His own acts a thread may ask him for: each waits as an `owner` act, whatever the server's access, and runs on his allow. */
export const SERVERS_ASKED: ReadonlySet<ServersMethod> = new Set(['servers.remove', 'servers.group.remove', 'servers.hostKey.accept', 'servers.keys.remove', 'servers.access.set'] satisfies ServersMethod[])

/** Their params hold a password or a private key: no log line, record, error or held copy of a request keeps them. */
export const SERVERS_SECRET_METHODS: ReadonlySet<ServersMethod> = new Set(['servers.secret.set', 'servers.signIn.answer', 'servers.keys.import'] satisfies ServersMethod[])

/**
 * Never carried to another host by the phone's relay (contract-relay.ts): home is the box, which the phone reaches
 * itself, and home asks the computer a server is reached from (`SERVERS_FAR`).
 */
export const SERVERS_NOT_CARRIED = SERVERS_METHODS

/** Home → the computer a server is reached from, inside `peer.call`: one service call, judged at home, run there. */
export const SERVERS_FAR = 'servers.far'

// ── the answers ──────────────────────────────────────────────────────────

export const ServerTestSchema = z.object({
  ok: z.boolean(),
  error: z.object({ code: ServerErrorCodeSchema, words: line }).nullable(),
  latencyMs: count.nullable(),
  hostKey: ServerHostKeySchema.nullable(),
  facts: ServerFactsSchema.nullable()
})
export type ServerTest = z.infer<typeof ServerTestSchema>

/** `path` and `ticket` open the stream's own socket: `<origin><SERVER_STREAM_PATH><stream>?ticket=…` on the host that answered. */
export const StreamOpenAnswerSchema = z.object({
  stream: id,
  kind: z.enum(STREAM_KINDS),
  /** STREAM_TICKET_MS, single use */
  ticket: z.string().max(200),
  /** whether it holds the keyboard */
  drive: z.boolean(),
  /** the computer whose Docket serves the stream, for a window on that computer; null is the host that answered */
  on: env.nullable(),
  /** the same stream on that computer's own socket, for the window there that asked by `near`; `ticket` is empty then */
  near: z.object({ stream: id, ticket: z.string().max(200) }).optional()
})
export type StreamOpenAnswer = z.infer<typeof StreamOpenAnswerSchema>
export const TerminalTextSchema = z.object({ text: z.string(), ...cells.shape, cursor: z.object({ x: count, y: count }), seq: count, driver: TerminalDriverSchema.nullable() })
export type TerminalText = z.infer<typeof TerminalTextSchema>
/** `next` is where the next ask starts; `dropped` bytes before `after` are gone. */
export const RunOutputSchema = z.object({ text: z.string(), next: count, dropped: count, run: ServerRunSchema })
export type RunOutput = z.infer<typeof RunOutputSchema>
export const RunsStartedSchema = z.object({ set: id, runs: z.array(ServerRunSchema).max(SERVERS_EACH_MAX) })
export type RunsStarted = z.infer<typeof RunsStartedSchema>
/** `next`: there is more, or may be: ask again with it. It lasts a minute after it was last asked. */
export const FileListSchema = z.object({ folder: ServerPathSchema, files: z.array(ServerFileSchema).max(SERVERS_LIST_MAX), more: z.boolean(), next: id.nullable().optional() })
export type FileList = z.infer<typeof FileListSchema>
/** `file`: its whole path, every link in the folders above it followed. */
export const FileStatSchema = z.object({ file: ServerPathSchema, entry: ServerFileSchema })
export type FileStat = z.infer<typeof FileStatSchema>
/** `more`: there were others, or the search took too long to end. */
export const FileFoundSchema = z.object({ folder: ServerPathSchema, files: z.array(ServerFileSchema.extend({ file: ServerPathSchema })).max(SERVERS_FIND_MAX), more: z.boolean() })
export type FileFound = z.infer<typeof FileFoundSchema>
/** What this login may still fill, and the disk's whole size; null where the server does not say. */
export const FileSpaceSchema = z.object({ freeBytes: count.nullable(), totalBytes: count.nullable() })
export type FileSpace = z.infer<typeof FileSpaceSchema>
export const FilePieceSchema = z.object({ data: piece, offset: count, size: count, modifiedAt: at, version: z.string().max(100) })
export type FilePiece = z.infer<typeof FilePieceSchema>
export const FileWrittenSchema = z.object({ size: count, version: z.string().max(100) })
export type FileWritten = z.infer<typeof FileWrittenSchema>
export const KeyReplaceAnswerSchema = z.object({ key: ServerKeySchema, places: z.array(z.object({ serverId: id, ok: z.boolean(), error: line.nullable() })) })
export type KeyReplaceAnswer = z.infer<typeof KeyReplaceAnswerSchema>
export const ImportListSchema = z.object({
  hosts: z.array(z.object({ configHost: ServerHostSchema, host: ServerHostSchema, port, user: ServerUserSchema.nullable(), via: ServerHostSchema.nullable(), keyFiles: z.array(z.string().max(4096)).max(20), needsOpenssh: z.boolean(), have: id.nullable(), /** what his known hosts hold for it, the best kind first */ known: z.array(z.object({ type: z.string().max(60), fingerprint: z.string().max(100) })).max(10).optional() })).max(500),
  /** the servers there sign in as him, so his keys and his config work from where they are; else only a copied key does */
  own: z.boolean().optional(),
  /** lines of the config that will not be done, and why; `hosts` are the ones they stand for */
  lines: z.array(z.object({ file: z.string().max(4096), line: count, text: z.string().max(300), why: z.string().max(200), hosts: z.array(ServerHostSchema).max(500) })).max(500).optional()
})
export type ImportList = z.infer<typeof ImportListSchema>
export const ServerPortsSchema = z.object({ ports: z.array(ServerPortSchema).max(SERVERS_PORTS_MAX) })
export type ServerPorts = z.infer<typeof ServerPortsSchema>
/** `left`: what a picked one still needs, in words. */
export const ImportTakenSchema = z.object({ servers: z.array(ServerSchema), left: z.array(z.object({ configHost: ServerHostSchema, words: line })).max(500).optional() })
export type ImportTaken = z.infer<typeof ImportTakenSchema>
export const RecordPageSchema = z.object({ rows: z.array(ServerRecordSchema), more: z.boolean() })
export type RecordPage = z.infer<typeof RecordPageSchema>

const nothing = z.null()
export const SERVERS_ANSWERS = {
  'servers.state': ServersStateSchema,
  'servers.service.restart': ServersServiceStateSchema,
  'servers.save': ServerSchema,
  'servers.remove': nothing,
  'servers.group.save': ServerGroupSchema,
  'servers.group.remove': nothing,
  'servers.test': ServerTestSchema,
  'servers.disconnect': nothing,
  'servers.access.set': nothing,
  'servers.jobs.set': nothing,
  'servers.hostKey.accept': ServerHostKeySchema,
  'servers.signIn.answer': nothing,
  'servers.secret.set': nothing,
  'servers.secret.ask': nothing,
  'servers.keys.make': ServerKeySchema,
  'servers.keys.import': ServerKeySchema,
  'servers.keys.rename': ServerKeySchema,
  'servers.keys.install': ServerKeySchema,
  'servers.keys.replace': KeyReplaceAnswerSchema,
  'servers.keys.uninstall': ServerKeySchema,
  'servers.keys.remove': nothing,
  'servers.pairs.add': ServerPairSchema,
  'servers.pairs.test': ServerPairSchema,
  'servers.pairs.remove': nothing,
  'servers.terminal.open': ServerTerminalSchema,
  'servers.terminal.attach': StreamOpenAnswerSchema,
  'servers.terminal.drive': ServerTerminalSchema,
  'servers.terminal.rename': ServerTerminalSchema,
  'servers.terminal.text': TerminalTextSchema,
  'servers.terminal.type': nothing,
  'servers.terminal.close': nothing,
  'servers.run': ServerRunSchema,
  'servers.run.each': RunsStartedSchema,
  'servers.run.output': RunOutputSchema,
  'servers.run.stop': ServerRunSchema,
  'servers.waits.decide': nothing,
  'servers.pass.end': nothing,
  'servers.files.list': FileListSchema,
  'servers.files.stat': FileStatSchema,
  'servers.files.find': FileFoundSchema,
  'servers.files.space': FileSpaceSchema,
  'servers.files.read': FilePieceSchema,
  'servers.files.write': FileWrittenSchema,
  'servers.files.change': nothing,
  'servers.transfers.start': ServerTransferSchema,
  'servers.transfers.act': ServerTransferSchema.nullable(),
  'servers.web.open': ServerWebSchema,
  'servers.web.save': ServerWebSchema,
  'servers.web.close': nothing,
  'servers.web.remove': nothing,
  'servers.web.ports': ServerPortsSchema,
  'servers.import.read': ImportListSchema,
  'servers.import.take': ImportTakenSchema,
  'servers.record': RecordPageSchema
} satisfies Record<ServersMethod, z.ZodType>
export type ServersAnswer<M extends ServersMethod> = z.infer<(typeof SERVERS_ANSWERS)[M]>
