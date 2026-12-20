import type { TrustedIssuer } from 'work-kit/collab-server'
import type { GuestProjection } from '@shared/work/guestProjection'
import type { GuestResourceView } from '@shared/work/guestResource'
import type { GuestDownload } from '@shared/work/guestDownloads'
import type { SigninWay } from '@shared/work/guestSignin'

/**
 * The wire between main and the Work service's utility process
 * (docs/agents/work-service.md). The service opens neither the app's
 * database nor the vault: everything it needs comes this way, at start and
 * on every change (architecture §8.1).
 */

/** A guest link as the service checks it (rows are main's; milestone 31 makes them). */
export interface ServiceLink {
  linkId: string
  item: { doc: string } | { sheet: string } | { project: string } | { resource: string }
  role: 'view' | 'comment' | 'edit'
  expiresAt: number
  revokedAt: number | null
}

/**
 * What a project's link shows, sent in a message of its own (never inside `links`, which goes whole
 * on every change): the projection as main last read it, and a view token main signed for each
 * sheet it lists (`sheets:<id>`), for this link and that sheet alone. A document has none: the
 * service hands its text as it stands.
 */
export interface ServiceProject {
  projection: GuestProjection
  tokens: Record<string, { token: string; exp: number }>
}

/**
 * What a page or picture set's link shows (docs/agents/resources.md "Share"), sent in a message of its own as a
 * project's is: drawn by main, pictures inline. Its link has no token and opens no socket.
 */
export type ServiceResource = GuestResourceView

/**
 * Which pages may open a socket on the public listener (routes/route.ts `originAllowed`): a browser
 * says where its page came from, and a page of any other origin is refused before a route sees it.
 */
export interface ServiceOrigins {
  /** this host's public origin and, once guest pages have their own, that one too */
  allowed: string[]
  /** the guest pages' own origin (`work.guests.origin`); null while they share the public one */
  guest: string | null
  /** an isolated instance, a proof or a test: a page on loopback passes, and so does a guest's socket that names no origin */
  loopback: boolean
  /**
   * The public meeting pages' own origin (`work.meet.origin`), or null while none is set. Never in `allowed`: no
   * socket opens there. A request that names this host reaches the meeting routes, the hosted files and the health
   * mark alone, and on every other host the meeting routes are not served (routes/index.ts `routeFor`); with none
   * set, an isolated instance serves them on loopback for a proof.
   */
  meet: string | null
}

/** Who serves LifeOS's documents: this host, or the one named (the box); null for none (an isolated instance). */
export type LifeosServer = { here: true } | { here: false; host: string | null }

export interface ServiceConfig {
  /** the public listener's port on 127.0.0.1; 0 for any free one */
  port: number
  /** the internal routes' Unix socket (0660) and the secret every call carries */
  socketPath: string
  secret: string
  /** the service's own folder: its journal, and what agents propose over a .tcsheet (sheets/suggestions, kept out of the file) */
  dataDir: string
  /** out/hosted, served at /w/hosted/ */
  hostedDir: string
  /** this host's environment id */
  host: string
  /** the owner's zone for times written to response sheets */
  zone?: string
  /** the owner's name as he set it (Settings → Work), when he has: his own connections' presence carries it, whatever their client says */
  owner?: string
  lifeos: LifeosServer & { url: string }
  /** every issuer whose tokens open a socket: public keys only (main signs; the key never reaches this process) */
  trusted: TrustedIssuer[]
  links: ServiceLink[]
  /**
   * Whether `links` is a list main settled: its last one, handed on when the service alone restarted. False after main
   * itself started, when it knows no links yet: until the first `links` message a guest's address answers 503
   * ("starting"), never 403 ("gone"), since a start is not an end (docs/agents/work-guests.md "A start is not an end").
   * The supervisor always says; left out (a test's own config), the list given is the list.
   */
  linksSettled?: boolean
  /** absent (a test's config): loopback pages pass and nothing else is named */
  origins?: ServiceOrigins
}

/** Main → service. */
export type ToService =
  | { t: 'config'; config: ServiceConfig }
  | { t: 'zone'; zone: string }
  | { t: 'links'; links: ServiceLink[] }
  /** one project link's projection; null takes it away */
  | { t: 'project'; linkId: string; project: ServiceProject | null }
  /** one page or picture set link's view; null takes it away */
  | { t: 'resource'; linkId: string; view: ServiceResource | null }
  | { t: 'trusted'; trusted: TrustedIssuer[] }
  | { t: 'origins'; origins: ServiceOrigins }
  | { t: 'jwt'; id: number; jwt?: string; error?: string }
  | { t: 'guest-answer'; id: number; value?: unknown; error?: string }
  | { t: 'stop' }

/** A file-backed document's live revision. The first notice is from loading it. */
export type DocRevision = { doc: string; rev: string; loaded?: true }

/**
 * An op landed on a sheet the service holds, whoever wrote it (a guest's page, his phone's, main itself): the host's
 * key for the sheet (`lifeos:<id>` or `tcsheet:<path>`, sheets/host/host.ts `refKey`) and the revision it is at now.
 * Main tells his open canvases on that sheet, which then ask for what they miss.
 */
export type SheetCommit = { key: string; rev: number }

/**
 * Who is on a sheet the service holds, each time it changes: everyone with a selection on it, under the name and
 * hue the service gives (routes/sheetRooms.ts `SheetPerson`). Main tells his open desktop grid on that sheet, which
 * is on no socket of its own.
 */
/**
 * `principal`: whose presence each is, as their token says (`owner`, `guest:<link>`, `guest:<link>.<person>`). It goes
 * to main alone, never to a socket: his window reads who a person is from it (`work.guests.who`).
 */
export type SheetPresent = { key: string; people: { id: string; principal: string; name: string; hue: number; image?: string; sheet: string; range: { startRow: number; endRow: number; startColumn: number; endColumn: number } }[] }

/**
 * What the service asks main of a guest link whose item only main holds: a `.tcdoc`'s comments are rows in the
 * app's database (docs/threads.ts), which this process never opens. `body` is the comment as the service built it
 * from a guest's plain words. Main answers for that link's own file alone (guests/comments.ts).
 */
export type GuestAsk =
  /** `person`: under a gated link, the person whose token asked (main checks they are the link's and still in) */
  | { what: 'threads'; linkId: string; person?: string }
  | { what: 'comment'; linkId: string; person?: string; body: string; quote?: string; threadId?: string }
  /**
   * A download of the link's item as it stands (docs/agents/work-guests.md "Downloads"): main holds the exporters, and
   * answers `GuestDownloadFile` or refuses in a guest's words. `sheet`: the sheet the page shows, for a CSV.
   */
  | { what: 'download'; linkId: string; person?: string; format: GuestDownload; sheet?: string }
  /**
   * A device's proof under a gated link ("A person under a link"): main checks the pass, the person and the rule as
   * it stands now, and answers `GuestWhoOpened` with that person's token. `sheet`: a project link's sheet, for its
   * view token; a project link asked with none gets no token.
   */
  | { what: 'who-open'; linkId: string; pass: string; sheet?: string }
  /**
   * The mailed code of a gated link (src/shared/work/guestCode.ts, docs/agents/work-guests.md "The code"): a guest asks
   * for one, types one, or asks where theirs stands. Main makes, keeps and judges the code and answers
   * `GuestCodeAsked`, `GuestCodeChecked` or `GuestCodeState`; this process checks the secret and a caller's limits.
   */
  | { what: 'who-code'; linkId: string; email: string; name: string; handle: string }
  | { what: 'who-code-check'; linkId: string; email: string; code: string; handle: string; name?: string }
  | { what: 'who-code-state'; linkId: string; handle: string }
  /**
   * A person's picture, for `GET /g/<id>/face/<tag>` (the service names the person the tag is on): main answers `GuestFace` while the link stands, the
   * person stands under it, the tag is their picture's and they have one; anything else is refused as gone.
   */
  | { what: 'face'; linkId: string; person: string; tag: string }
  /**
   * A sign-in come back from its provider ("Sign-in", src/shared/work/guestSignin.ts): this process kept the verifier
   * and the nonce and spent the state; main trades the code with the client's secret, checks the id token and the
   * provider's rule, and lets the visitor in through the one door. It answers `GuestSigninDone`.
   */
  | { what: 'who-exchange'; linkId: string; way: SigninWay; code: string; verifier: string; nonce: string }
  /** A proof main holds for want of a name (`ticket`), finished with the name the visitor typed: `GuestSigninDone`. */
  | { what: 'who-name'; linkId: string; ticket: string; name: string }

/** Main's answer to `who-open`: the gate again, a person he removed, or the person and their token. */
export type GuestWhoOpened = { state: 'who' } | { state: 'removed' } | { state: 'ok'; person: string; name: string; token: string; exp: number }

/** Main's answer to `face`: the picture's image type and its bytes in base64. */
export interface GuestFace {
  type: string
  data: string
}

/** Main's answer to a download: the file's name for the guest's disk and its bytes. */
export interface GuestDownloadFile {
  name: string
  type: string
  data: string
}

/** How long the service waits on main for each kind of ask: a download may be a LibreOffice run. */
export const GUEST_ASK_MS = { threads: 15_000, comment: 15_000, download: 120_000, 'who-open': 15_000, 'who-code': 20_000, 'who-code-check': 15_000, 'who-code-state': 15_000, face: 15_000, 'who-exchange': 40_000, 'who-name': 20_000 } as const satisfies Record<GuestAsk['what'], number>

/** Service → main. */
export type FromService =
  /** `mark`: a random value this run of the service made at its start, what `/w/healthz` answers */
  | { t: 'ready'; port: number; mark?: string }
  | ({ t: 'doc-revision' } & DocRevision)
  | ({ t: 'sheet-commit' } & SheetCommit)
  | ({ t: 'sheet-presence' } & SheetPresent)
  /** answered with `guest-answer` of the same id */
  | { t: 'guest-ask'; id: number; ask: GuestAsk }
  | { t: 'jwt?'; id: number }
  | { t: 'log'; line: string }
  | { t: 'fault'; message: string }
  | { t: 'stopped' }
