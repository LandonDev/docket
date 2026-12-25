import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, unlinkSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { join } from 'node:path'
import {
  ConvexDocStore,
  convexHttp,
  ConvexVersionStore,
  createCollabServer,
  createCollabVerifier,
  createHistory,
  FileDocStore,
  FileVersionStore,
  type CollabServer,
  type ConvexCall,
  type DocStore,
  type TrustedIssuer
} from 'work-kit/collab-server'
import { WebSocketServer } from 'ws'
import { PrivateBranchStore } from '../history/privateBranches'
import { compactionSchedule } from './compaction'
import { notServedWords } from './config'
import { boundToFile } from '../docs/fileBound'
import { storeBook } from '../docs/storeBook'
import { docStateRev } from './docRevision'
import { INTERNAL_ROUTES, routeFor } from './routes'
import { hostOf as sheetHost } from './routes/internalSheet'
import { onPresence, presentOn, sweepPresence } from './routes/sheetRooms'
import { fileUid } from '../guests/fileIdent'
import { guestFaceIn, guestNameIn, type GuestLinkFacts } from '../guests/wire'
import { guestSocket } from './routes/guestSocket'
import { pruneFaces } from './routes/guests'
import { originAllowed, refuseUpgrade, RouteError, sendJson, sendText, TEST_ORIGINS, type RouteCtx } from './routes/route'
import { hostOf } from './routes/public'
// By its path, as every module this process reaches: the service's bundle and its boundary test follow relative imports.
import { projectionLists } from '../../../../shared/work/guestProjection'
import { guestOf } from '../../../../shared/work/guestAccess'
import type { DocRevision, FileStored, GuestAsk, ServiceConfig, ServiceLink, ServiceOrigins, ServiceProject, SheetCommit, SheetPresent } from './wire'
import { queuedHistory } from '../history/hostQueue'

/**
 * The Work service itself (docs/agents/work-service.md), as its utility
 * process runs it (src/main/workServiceProcess.ts) and as a test runs it in
 * process. Two listeners:
 *  - public, on 127.0.0.1:<port>, the only one the tunnel may reach: the
 *    routes of routes/index.ts and nothing else;
 *  - internal, on a Unix socket (0660), every call carrying the shared
 *    secret: the routes of routes/internal.ts.
 * It never opens the app's database or the vault: main hands it the JWT
 * source, the keys and the link rows over its wire.
 */

/** How long changes of who is on a sheet are gathered before main is told. */
export const PRESENCE_GATHER_MS = 100

export interface ServiceIo {
  /** How long a document waits for more writes before it is stored; a test's waits next to nothing, the app's the kit's second. */
  storeMs?: number
  /** An unfenced LifeOS device JWT for the owner, from main. */
  jwt(): Promise<string>
  log(line: string): void
  docRevision?(notice: DocRevision): void
  /** the service wrote a file it holds (wire.ts `FileStored`) */
  fileStored?(notice: FileStored): void
  /** an op landed on a sheet this service holds */
  sheetCommit?(notice: SheetCommit): void
  /** who is on a sheet changed (wire.ts `SheetPresent`) */
  sheetPresence?(notice: SheetPresent): void
  /** main's answer about a guest link's own item (wire.ts `GuestAsk`); absent where main cannot be asked (a test) */
  guestAsk?(ask: GuestAsk): Promise<unknown>
}

export interface RunningService {
  port: number
  /** this run's start mark (`/w/healthz`) */
  mark: string
  collab: CollabServer
  setLinks(links: ServiceLink[]): void
  setOrigins(origins: ServiceOrigins): void
  /** the minute's compaction tick, run now (a test's) */
  compactTick(): Promise<void>
  setProject(linkId: string, project: ServiceProject | null): void
  setTrusted(trusted: TrustedIssuer[]): void
  setZone(zone: string): void
  stop(): Promise<void>
}

const MAX_BODY = 4 * 1024 * 1024

/** Sockets the public listener holds at once, and from one caller. */
export const MAX_SOCKETS = 512
export const MAX_SOCKETS_PER_CALLER = 48

/** The close a socket hears when the service stops: "service restart", which a page takes for a short wait and never for an end. */
export const CLOSE_RESTARTING = 1012
/** How long a stopping service lets its sockets hear that close before it ends them. */
const CLOSE_GRACE_MS = 250

/** A JWT's `exp` in ms, read without verifying (it is main's, for our own cache only). */
const expOf = (jwt: string): number => {
  try {
    return (JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString()) as { exp?: number }).exp! * 1000
  } catch {
    return 0
  }
}

/** Main's JWT, kept until a minute before it runs out. */
function cachedJwt(io: ServiceIo): () => Promise<string> {
  let held: { jwt: string; until: number } | null = null
  let asking: Promise<string> | null = null
  return async () => {
    if (held && Date.now() < held.until) return held.jwt
    asking ??= io
      .jwt()
      .then((jwt) => {
        held = { jwt, until: expOf(jwt) - 60_000 }
        return jwt
      })
      .finally(() => (asking = null))
    return asking
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new RouteError(413, 'the body is too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** Whether `header` is `Bearer <secret>`, compared in constant time. */
export function bearerMatches(header: string | undefined, secret: string): boolean {
  const want = Buffer.from(`Bearer ${secret}`)
  const got = Buffer.from(header ?? '')
  return secret.length >= 32 && got.length === want.length && timingSafeEqual(got, want)
}

export async function startWorkService(initial: ServiceConfig, io: ServiceIo): Promise<RunningService> {
  let config = initial
  let links = new Map(initial.links.map((l) => [l.linkId, l]))
  let trusted = initial.trusted
  let settled = initial.linksSettled ?? true
  let origins = initial.origins ?? TEST_ORIGINS
  const mark = randomBytes(16).toString('hex')
  const jwt = cachedJwt(io)
  const convex: ConvexCall = convexHttp(config.lifeos.url, jwt)
  const lifeosStore = new ConvexDocStore(convex)
  const files = new FileDocStore()
  // Every store of a .tcdoc is said to main, whoever asked for it: an editor's, an agent's, a compaction's.
  const fileStore: DocStore = {
    kind: files.kind,
    load: (name, file) => files.load(name, file),
    async store(name, state, text, file) {
      await files.store(name, state, text, file)
      if (file) io.fileStored?.({ path: file.path })
    }
  }
  const notServed = config.lifeos.here ? null : notServedWords(config.lifeos.host)

  const projects = new Map<string, ServiceProject>()
  const linkLive = (id: string): boolean => {
    const link = links.get(id)
    return !!link && link.revokedAt === null && Date.now() < link.expiresAt
  }
  /**
   * Whether a token's link still lets it in. A project's link signs a token for each sheet it lists
   * and none for a document (a document is handed as its text, routes/guests.ts): a sheet's token
   * stands only while the projection lists that sheet, so one that left the project is shut at once
   * and opens nothing again, on any route, before the token runs out.
   */
  /**
   * A socket that stands is asked about its link, not its token: the token was read when it came in, and a link
   * that took a new address closes its sockets by name (`setLinks`). So no later push closes it for its token's age.
   */
  const STANDING = Number.POSITIVE_INFINITY
  const claimLive = (claims: { link?: string; doc?: string; sheet?: string; iat?: number; role?: string; principal?: string }): boolean => {
    if (!claims.link) return true
    if (!linkLive(claims.link)) return false
    const link = links.get(claims.link)!
    const guest = (link as { guest?: GuestLinkFacts }).guest
    // A token signed before the link took a new address opens nothing (guests/links.ts rekey).
    const keyed = guest?.keyedAt ?? 0
    if (keyed && (claims.iat ?? 0) < keyed) return false
    // Whose token it is, where the caller holds one: a link with no rule takes its one guest's and no person's; a link
    // that asks who its guest is takes only a person's who stands under it, signed since their last cut.
    if (claims.principal !== undefined && guest) {
      const who = guestOf(claims.principal)
      if (who?.link !== claims.link) return false
      if (guest.gate ? !who.person || !guest.people?.[who.person] || (guest.cuts?.[who.person] ?? 0) > (claims.iat ?? 0) : !!who.person) return false
    }
    // A token says what its holder may do: one signed for a role the link does not have now opens nothing, whenever it was signed.
    if (claims.role !== undefined && claims.role !== link.role) return false
    // A file link opens the file it was made for: another file saved over its path since opens for nobody (fileIdent.ts).
    const file = (link as { guest?: { file?: { path: string; uid: string } } }).guest?.file
    if (file && fileUid(file.path) !== file.uid) return false
    if (!('project' in link.item)) return true
    const shown = projects.get(claims.link)?.projection
    if (!shown) return false
    return !!claims.sheet && projectionLists(shown, 'sheets', claims.sheet)
  }
  // The live documents' stores, each outcome written down: a tab's close is told the document is on disk only when it is.
  const stores = storeBook()
  // A moved or renamed .tcdoc's document, still open at its old name, never makes the old file again, and a store
  // never writes over a change made there: it merges more edits in, else stops until his press (docs/fileBound.ts).
  const boundFiles = boundToFile(fileStore, join(config.dataDir, 'doc-stops'))
  const liveFiles = stores.wrap(boundFiles)
  const liveLifeos = stores.wrap(lifeosStore)
  const verifier = createCollabVerifier(() => trusted)
  const collab = createCollabServer({
    ...(io.storeMs === undefined ? {} : { debounceMs: io.storeMs }),
    // No client is given a document newer than it knows, and a document's schema rises only by this service's hand.
    schemaGate: true,
    // A window that says no schema is from before the gate, and v1.0.362 among those empties a document it opens
    // (work-docs.md "The first copy"): none is let onto any document. Every page this service serves says its schema.
    refuseSilent: true,
    verify: {
      ...verifier,
      async verify(token) {
        const claims = await verifier.verify(token)
        if (!claimLive(claims)) throw new Error('the link no longer shows this')
        // A person's token opens a document only on its link's own address, where each person's sockets are counted
        // (routes/guests.ts `upgrade`); a socket is one person's from its first token to its last.
        if (guestOf(claims.principal)?.person) {
          const at = guestSocket.getStore()
          if (!at || at.link !== claims.link) throw new Error('the link no longer shows this')
          const no = at.enter(claims.principal)
          if (no) {
            at.close?.(no.code, no.reason)
            throw new Error(no.reason)
          }
        }
        // Someone is on the document: its compaction waits for the last of them to leave (compaction.ts).
        if (claims.doc) compaction.seen(claims.doc, claims.file)
        return claims
      }
    },
    storeFor: (name) => (name.startsWith('file:') ? liveFiles : (notServed ?? liveLifeos)),
    journalDir: join(config.dataDir, 'journal'),
    linkLive,
    // A guest's caret carries the name the owner gave the link, whatever the page claims, in a hue the server gives it
    // (work-kit guardPresence). The owner's own connections carry his name as he set it and keep the rest they sent
    // (namePresence): his hosted page would say "You", which a guest reads as themselves. Unset, his client's word stands.
    presenceName: (c) => {
      if (!c.link) return c.principal === 'owner' && config.owner ? { name: config.owner, only: 'name' } : null
      // Under a link that asks who its guest is, the person's own name, by the principal their token carries, and the
      // picture their own sign-in gave, as its address on the guest origin: never one the page sent, never an email.
      const guest = (links.get(c.link) as { guest?: GuestLinkFacts } | undefined)?.guest
      return guest ? { name: guestNameIn(guest, c.principal), image: guestFaceIn(c.link, guest, c.principal) } : 'A guest'
    },
    log: io.log
  })
  let recoveringJournals = false
  if (io.docRevision) {
    const post = io.docRevision
    collab.hocuspocus.configuration.extensions.push({
      async afterLoadDocument({ document, context }) {
        const doc = context?.file?.path as string | undefined
        if (!doc) return
        let rev = docStateRev(document)
        // A replayed journal is already dirty and cannot seed a clean Word baseline.
        post({ doc, rev, ...(recoveringJournals ? {} : { loaded: true }) })
        document.on('update', () => {
          const next = docStateRev(document)
          if (rev === next) return
          rev = next
          post({ doc, rev })
        })
      }
    })
  }
  // Versions and branches are kept where the document is: LifeOS's rows, or inside the .tcdoc (milestone 19),
  // but an agent's branch of a .tcdoc on this host's own disk, never in the file (history/privateBranches.ts).
  const lifeosVersions = new ConvexVersionStore(convex)
  const fileVersions = new PrivateBranchStore(new FileVersionStore(), join(config.dataDir, 'private-branches'))
  // One turn per document on this host around the history's acts: a check and its take run together (history/hostQueue.ts).
  const history = queuedHistory(createHistory({
    collab,
    versionsFor: (name) => (name.startsWith('file:') ? fileVersions : (notServed ?? lifeosVersions)),
    storeFor: (name) => (name.startsWith('file:') ? fileStore : (notServed ?? lifeosStore)),
    log: io.log
  }))
  // A document past 2 MiB is rewritten without its deleted words once nobody has it open (compaction.ts).
  const compaction = compactionSchedule({
    connections: (name) => collab.hocuspocus.documents.get(name)?.getConnectionsCount() ?? 0,
    compact: (name, file, minBytes) => history.compact(name, { minBytes, ...(file ? { file } : {}) }),
    log: io.log
  })
  const compacting = setInterval(() => void compaction.tick(), 60_000)
  compacting.unref()
  // Yjs updates are small; an import's bulk comes through the internal routes, never a socket.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 })
  const ctx: RouteCtx = { config: () => config, collab, history, fileBranches: fileVersions, convex, links: () => links, projects: () => projects, claimLive, wss, mark, settled: () => settled, origins: () => origins, docLeft: (doc) => compaction.left(doc), ...(io.guestAsk ? { guestAsk: io.guestAsk } : {}), stores, overrule: (name, on) => boundFiles.overrule(name, on), fileStored: (path) => io.fileStored?.({ path }), log: io.log }

  // Every op that lands on a sheet, whoever wrote it, is told to main: his open desktop grid on that sheet asks for it.
  if (io.sheetCommit) {
    const post = io.sheetCommit
    sheetHost(ctx).onCommit((c) => post({ key: c.key, rev: c.rev }))
  }

  // Who is on a sheet, to main for his desktop grid: gathered a tenth of a second a sheet, so ten selections a second are a few messages.
  const presenceWaiting = new Map<string, NodeJS.Timeout>()
  const offPresence = io.sheetPresence
    ? onPresence((key) => {
        if (presenceWaiting.has(key)) return
        presenceWaiting.set(
          key,
          setTimeout(() => {
            presenceWaiting.delete(key)
            io.sheetPresence!({ key, people: presentOn(key) })
          }, PRESENCE_GATHER_MS)
        )
      })
    : null
  // A desktop grid that went without saying so is let go.
  const sweeping = setInterval(() => sweepPresence(), 60_000)
  sweeping.unref()
  // A document socket of a file's link whose file was replaced since it signed in is let go, before its room saves over the new file.
  const fileWatch = setInterval(() => {
    for (const [id, l] of links) if ((l as { guest?: { file?: unknown } }).guest?.file && !claimLive({ link: id, iat: STANDING })) collab.closeWhere((c) => c.link === id, 'the file is not the one shared')
  }, 2000)
  fileWatch.unref()

  // ── public ────────────────────────────────────────────────────────────
  const pathOf = (req: IncomingMessage): string | null => {
    try {
      return new URL(req.url ?? '/', 'http://service').pathname
    } catch {
      return null
    }
  }
  const publicServer: Server = createServer((req, res) => {
    const path = pathOf(req)
    // By the host the request names as well as its path: the meeting pages' host answers its own routes alone (routes/index.ts).
    const found = path ? routeFor(hostOf(req), path, origins) : null
    if (!found?.route.http) return sendText(res, 404, 'not found')
    Promise.resolve(found.route.http(req, res, ctx, found.m)).catch((err: Error) => {
      io.log(`${path}: ${err.message}`)
      if (!res.headersSent) sendText(res, 500, 'the service failed')
    })
  })
  // Open sockets, all and per caller (the tunnel's CF-Connecting-IP; every request reaches us from 127.0.0.1).
  const open = new Map<string, number>()
  let openTotal = 0
  const callerOf = (req: IncomingMessage): string => {
    const cf = req.headers['cf-connecting-ip']
    return typeof cf === 'string' && cf.length < 64 ? cf : (req.socket.remoteAddress ?? '?')
  }
  publicServer.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const path = pathOf(req)
    const found = path ? routeFor(hostOf(req), path, origins, 'upgrade') : null
    if (!found?.route.upgrade) return refuseUpgrade(socket, 404, 'not found')
    // A page of another origin opens no socket here, whatever token it holds (routes/route.ts).
    if (!originAllowed(req, origins, path!)) return refuseUpgrade(socket, 403, 'this page may not open that')
    const caller = callerOf(req)
    if (openTotal >= MAX_SOCKETS || (open.get(caller) ?? 0) >= MAX_SOCKETS_PER_CALLER) return refuseUpgrade(socket, 503, 'too many sockets')
    openTotal++
    open.set(caller, (open.get(caller) ?? 0) + 1)
    socket.once('close', () => {
      openTotal--
      const left = (open.get(caller) ?? 1) - 1
      if (left > 0) open.set(caller, left)
      else open.delete(caller)
    })
    try {
      found.route.upgrade(req, socket, head, ctx, found.m)
    } catch (err) {
      io.log(`${path}: ${(err as Error).message}`)
      socket.destroy()
    }
  })
  publicServer.headersTimeout = 10_000
  publicServer.requestTimeout = 30_000

  // ── internal ──────────────────────────────────────────────────────────
  const internalServer: Server = createServer((req, res) => void internal(req, res))
  async function internal(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!bearerMatches(req.headers.authorization, config.secret)) return sendJson(res, 401, { error: 'no secret' })
    const route = INTERNAL_ROUTES.find((r) => r.path === pathOf(req))
    if (!route) return sendJson(res, 404, { error: 'no such route' })
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only' })
    try {
      const body = JSON.parse(await readBody(req)) as unknown
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RouteError(400, 'the body is not an object')
      sendJson(res, 200, (await route.run(body as Record<string, unknown>, ctx)) ?? {})
    } catch (err) {
      const status = err instanceof RouteError ? err.status : err instanceof SyntaxError ? 400 : 500
      // A route's own refusal keeps its words; anything else is logged here and told in one sentence.
      if (!(err instanceof RouteError)) io.log(`${route.path}: ${(err as Error).message}`)
      sendJson(res, status, { error: err instanceof RouteError || status < 500 ? (err as Error).message : 'the Work service failed; nothing changed' })
    }
  }

  const listen = (server: Server, how: { port: number; host: string } | { path: string }): Promise<void> =>
    new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(how, () => {
        server.off('error', reject)
        resolve()
      })
    })

  // Every connection either server takes, sockets upgraded too, so a stop can end what it holds (`stop`).
  const held = new Set<Socket>()
  for (const server of [publicServer, internalServer])
    server.on('connection', (s: Socket) => {
      held.add(s)
      s.once('close', () => held.delete(s))
    })

  if (existsSync(config.socketPath)) unlinkSync(config.socketPath)
  await listen(internalServer, { path: config.socketPath })
  chmodSync(config.socketPath, 0o660)
  try {
    await listen(publicServer, { port: config.port, host: '127.0.0.1' })
  } catch (err) {
    internalServer.close()
    await collab.stop()
    throw err
  }
  const port = (publicServer.address() as AddressInfo).port
  // Edits a killed process left in the journal, or a store that failed as its last editor left,
  // for documents nobody has opened since: stored now, and tried again every minute.
  let recovering: Promise<unknown> = Promise.resolve()
  const recover = (): void => {
    recovering = recovering.then(async () => {
      recoveringJournals = true
      try {
        await collab.recover()
      } finally {
        recoveringJournals = false
      }
    }).catch((err: Error) => io.log(`recovering the journal failed: ${err.message}`))
  }
  recover()
  const recovery = setInterval(recover, 60_000)
  recovery.unref()

  return {
    port,
    mark,
    collab,
    compactTick: () => compaction.tick(),
    setOrigins(next) {
      origins = next
      config = { ...config, origins: next }
    },
    setLinks(next) {
      settled = true
      const keyedOf = (l: ServiceLink | undefined): number => (l as { guest?: { keyedAt?: number } } | undefined)?.guest?.keyedAt ?? 0
      const before = links
      links = new Map(next.map((l) => [l.linkId, l]))
      // A picture whose person no longer wears it is let go of now (routes/guests.ts).
      pruneFaces(links)
      // A link that took a new address: every socket on it came in on a token from before, so all close now.
      const rekeyed = new Set([...links.values()].filter((l) => keyedOf(l) > keyedOf(before.get(l.linkId))).map((l) => l.linkId))
      // Under a link that asks who its guest is, a socket stands only while its person does: one he removed, or one
      // the rule no longer fits, is gone from the link's people, and their sockets close here, within the push.
      const personGone = (c: { link?: string; principal: string }): boolean => {
        const guest = c.link ? (links.get(c.link) as { guest?: GuestLinkFacts } | undefined)?.guest : undefined
        if (!guest) return false
        const person = guestOf(c.principal)?.person
        return guest.gate ? !person || !guest.people?.[person] : !!person
      }
      // A link that went: its sockets close now, not at the next sweep.
      collab.closeWhere((c, name) => (!!c.link && rekeyed.has(c.link)) || !claimLive({ link: c.link, doc: name, iat: STANDING }) || personGone(c), 'the link was revoked')
    },
    setProject(linkId, project) {
      if (project) projects.set(linkId, project)
      else projects.delete(linkId)
      // No document socket ever stands on a project's link; were one to, it closes here.
      collab.closeWhere((c, name) => c.link === linkId && !claimLive({ link: c.link, doc: name, iat: STANDING }), 'the link no longer shows this')
    },
    setTrusted(next) {
      trusted = next
      config = { ...config, trusted: next }
    },
    setZone(zone) {
      config = { ...config, zone }
    },
    async stop() {
      clearInterval(recovery)
      clearInterval(compacting)
      clearInterval(sweeping)
      clearInterval(fileWatch)
      offPresence?.()
      for (const t of presenceWaiting.values()) clearTimeout(t)
      presenceWaiting.clear()
      history.stop()
      // No new connection from here: a page (or main's own client) that reconnects while this stops is refused and tries
      // again, never taken in after the sockets below were told and left holding close() for ever.
      const closed = Promise.all([new Promise((r) => publicServer.close(r)), new Promise((r) => internalServer.close(r))])
      // Every page hears why before its socket goes: a restart, so it waits and tries again (the guest's page, the phone's).
      for (const client of wss.clients) client.close(CLOSE_RESTARTING, 'the service is restarting')
      if (wss.clients.size) await new Promise((r) => setTimeout(r, CLOSE_GRACE_MS))
      for (const client of wss.clients) client.terminate()
      await collab.stop()
      await recovering
      // close() waits for every connection to end, an upgraded one too: what is left is cut.
      for (const s of held) s.destroy()
      await closed
      if (existsSync(config.socketPath)) unlinkSync(config.socketPath)
    }
  }
}
