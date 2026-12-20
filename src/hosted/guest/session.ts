import type { GuestProjection } from "@shared/work/guestProjection";
import { DOWNLOAD_REFUSALS, type GuestDownload } from "@shared/work/guestDownloads";
import type { GuestGateFacts } from "@shared/work/guestAccess";
import { SIGNIN_CALLBACK, SIGNIN_MS, SIGNIN_STATE } from "@shared/work/guestSignin";
import type { GuestPicture } from "@shared/work/guestResource";

/**
 * The hosted page's side of the Work service (docs/agents/work-guests.md "The
 * page"): what the address holds, the one request that opens it, the token it
 * keeps fresh, and a document's comments. No React, so a test drives it.
 *
 * Two ways in, one page:
 *  - a guest: `/g/<id>#k=<secret>`, the secret read from the fragment, which
 *    no request carries;
 *  - the owner: `/w/open#t=<ticket>`, a ticket that opens once; the renewal
 *    key it is traded for stays in this tab's session storage, so a reload
 *    of the tab keeps working and nothing else learns it.
 *
 * A guest's link may be for a project (view only): the open answers what the
 * project shows (asked again every 15 seconds), and each document or sheet
 * it lists opens through a session of its own (`child`), answered only while
 * the project still lists that item: a document as its text now (no socket),
 * a sheet with a view token for its socket.
 *
 * A link may ask who its guest is ("Who can open"): the open answers 401 `who` and nothing of the item until this
 * device holds a pass (`passKey`), which the gate (gate/Gate.tsx) earns with a mailed code. The pass rides every
 * call that takes the secret, the renewal too. A link with no rule never has one, and nothing here changes for it.
 *
 * Where he has turned on Google's or Microsoft's sign-in ("Sign-in"), the gate can send the browser to the provider.
 * The address's fragment would not come back with it, so the page stashes what it was doing in this tab
 * (`stashSignin`) under the sign-in's `state`, and on the way back (`/g/auth/callback`) finds it again
 * (`signinArrival`): a callback with no stash in this tab was started somewhere else, and opens nothing.
 */

export type Mode = { kind: "guest"; id: string; secret: string } | { kind: "owner"; ticket: string | null } | { kind: "none" };

export function modeOf(pathname: string, hash: string): Mode {
  const frag = new URLSearchParams(hash.replace(/^#/, ""));
  const guest = /^\/g\/([A-Za-z0-9_-]{1,40})$/.exec(pathname);
  if (guest) {
    const secret = frag.get("k");
    return secret ? { kind: "guest", id: guest[1]!, secret } : { kind: "none" };
  }
  if (/^\/w\/open\/?$/.test(pathname)) return { kind: "owner", ticket: frag.get("t") };
  return { kind: "none" };
}

export type Role = "view" | "comment" | "edit";

export interface Opened {
  kind: "doc" | "sheet" | "project" | "page" | "pictures";
  role: Role;
  title: string;
  /** the guest's name; absent for the owner */
  name?: string;
  /** whose item it is; absent for the owner */
  owner?: string;
  expiresAt: number;
  token: string;
  tokenExp: number;
  /** the principal the server writes as: `guest:<id>` or `owner` */
  me: string;
  doc?: string;
  sheet?: string;
  renew?: string;
  /** a project's link: what it shows now; it has no token of its own */
  projection?: GuestProjection;
  /** a document of a project's link: its text as it stands, in place of a token and a socket */
  markdown?: string;
  /** false: a document kept as a file, whose comments the page cannot reach; it draws none */
  comments?: false;
  /** the owner's hosted editor: his own name, for his caret on a guest's page */
  self?: string;
  /** a page shared from Resources: the kit's sealed markup the host drew (ResourcePage.tsx) */
  html?: string;
  /** a picture set shared from Resources: its pictures inline, with their labels and captions */
  pictures?: GuestPicture[];
  /** the formats the guest may download the item as; none drawn when empty or absent */
  downloads?: GuestDownload[];
}

/** A download the host refused, in the words the page says; `off`: the link does not allow it (any more). */
export class DownloadFailed extends Error {
  constructor(
    message: string,
    readonly off = false,
  ) {
    super(message);
  }
}

/** A document or sheet of a project's link. */
export type ChildItem = { table: "docs" | "sheets"; id: string };

/**
 * Why the page could not open: the link is gone (ended, revoked, never made), too many tries, the host cannot be
 * reached, or it is starting (503: it answers, and cannot say yet whether the link stands; never an end).
 */
export type Failure = "gone" | "busy" | "down" | "starting";

/** What a link that asks who its guest is tells a visitor who has proved nothing: the rule's kind (a domain rule's domains), the ways in, and whose it is. Never a title. */
export interface Who {
  gate: GuestGateFacts;
  ways: string[];
  owner: string;
}

/**
 * Why a call was refused: a `Failure`, or one of a gated link's two answers. `who`: the link asks who this is (no
 * pass, or one that ended), which is a gate to draw and never an end. `removed`: he took this person off the link.
 */
export type Refusal = Failure | "who" | "removed";
export class OpenFailed extends Error {
  constructor(
    readonly why: Refusal,
    /** with `who`: what the gate says */
    readonly who?: Who,
  ) {
    super(why);
  }
}

/** Where this browser keeps the pass a gated link's code earned: one per link, shared by its tabs. */
export const passKey = (linkId: string): string => `tc-guest-pass:${linkId}`;

function whoOf(body: unknown): Who {
  const b = (body ?? {}) as { gate?: { kind?: unknown; domains?: unknown }; ways?: unknown; owner?: unknown };
  const domains = Array.isArray(b.gate?.domains) ? b.gate.domains.filter((d): d is string => typeof d === "string") : [];
  return {
    gate: b.gate?.kind === "domain" ? { kind: "domain", domains } : { kind: "emails" },
    ways: Array.isArray(b.ways) ? b.ways.filter((w): w is string => typeof w === "string") : [],
    owner: typeof b.owner === "string" ? b.owner : "",
  };
}

export interface Storage {
  get(): string | null;
  set(v: string | null): void;
}

/** A browser's storage area, as much of it as the sign-in stash uses. `length` and `key`: to find the stashes of sign-ins that never came back. */
export interface Area {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

const SIGNIN_PREFIX = "tc-guest-signin:";

/** Drops every stash older than a sign-in may take: a guest who left for a provider and never came back leaves nothing kept. */
function sweepStashes(area: Area, now: number): void {
  const old: string[] = [];
  for (let i = 0; i < (area.length ?? 0); i++) {
    const key = area.key?.(i);
    if (!key?.startsWith(SIGNIN_PREFIX)) continue;
    let at: unknown;
    try {
      at = (JSON.parse(area.getItem(key) ?? "null") as { at?: unknown } | null)?.at;
    } catch {
      at = undefined;
    }
    if (typeof at !== "number" || at + SIGNIN_MS <= now) old.push(key);
  }
  for (const key of old) area.removeItem(key);
}

/** Where this tab keeps what its guest was doing while they are away at a provider, by that sign-in's `state`. */
export const signinKey = (state: string): string => `${SIGNIN_PREFIX}${state}`;

/**
 * Before the browser leaves for a provider: the link and its secret, and the address's whole fragment, kept in this
 * tab's session storage under the sign-in's state. False when nothing could be kept (then the guest must not be
 * sent away: they could not come back).
 */
export function stashSignin(area: Area, state: string, link: { id: string; secret: string }, hash: string, now = Date.now()): boolean {
  try {
    sweepStashes(area, now);
    area.setItem(signinKey(state), JSON.stringify({ id: link.id, secret: link.secret, hash, at: now }));
    return area.getItem(signinKey(state)) !== null;
  } catch {
    return false;
  }
}

/**
 * What a page load is, as sign-in sees it. `none`: any other address. `back`: a provider sent this tab back, and what
 * it was doing is found: the link's own address to restore, the state, and the provider's code (null when the
 * provider sent an error, as for a guest who pressed Cancel there, or when the guest took more than the ten minutes
 * a sign-in may: the tab is theirs and the link known, so they are back at its gate to try again). `lost`: the
 * callback's address with no stash in this tab (opened in another browser, fed to someone else, used already).
 */
export type Arrival = { kind: "none" } | { kind: "lost" } | { kind: "back"; id: string; secret: string; address: string; state: string; code: string | null };

/** Reads a callback and spends its stash: the same address loaded twice finds nothing the second time. */
export function signinArrival(loc: { pathname: string; search: string }, area: Area | null, now = Date.now()): Arrival {
  if (loc.pathname !== SIGNIN_CALLBACK) return { kind: "none" };
  const query = new URLSearchParams(loc.search);
  const state = query.get("state") ?? "";
  if (!area || !SIGNIN_STATE.test(state)) return { kind: "lost" };
  const read = (): { id?: unknown; secret?: unknown; hash?: unknown; at?: unknown } | null => {
    try {
      const got = JSON.parse(area.getItem(signinKey(state)) ?? "null") as unknown;
      area.removeItem(signinKey(state));
      return got && typeof got === "object" ? got : null;
    } catch {
      return null;
    }
  };
  const kept = read();
  if (!kept || typeof kept.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(kept.id) || typeof kept.secret !== "string" || !kept.secret || typeof kept.at !== "number") return { kind: "lost" };
  // The fragment as it was, when it was this link's own; else the plain one. Never anything the callback's address said.
  const hash = typeof kept.hash === "string" && new URLSearchParams(kept.hash.replace(/^#/, "")).get("k") === kept.secret ? kept.hash : `#k=${kept.secret}`;
  const code = query.get("code");
  // Too late for the host to take the code: no code is carried, and the gate says the sign-in did not go through.
  const late = kept.at + SIGNIN_MS <= now;
  return { kind: "back", id: kept.id, secret: kept.secret, address: `/g/${kept.id}${hash}`, state, code: code && !late && !query.get("error") ? code : null };
}

/**
 * What the page keeps of a guest's link between visits, in this browser alone: when it ends and whose it is, so a
 * link past its end says so (the service gives one answer for every link that opens nothing), and the document it
 * opened, so the copy kept for an Edit link can be found and wiped when the link is over.
 */
export interface Remembered {
  until: number;
  owner?: string;
  doc?: string;
  /** what the page draws while it opens next time (bones.tsx `Marks`, public/scheme.js): the link's kind, role, and whether it allows a download */
  kind?: Opened["kind"];
  role?: Role;
  download?: boolean;
}

export interface ThreadRows {
  rows: unknown[];
  names: Record<string, string>;
}

/** A token is asked for again with two minutes left. */
const FRESH_MS = 2 * 60_000;

export class Session {
  private opened: Opened | null = null;
  private asking: Promise<Opened> | null = null;
  /** The page's session: a project's item answers to it. */
  private root: Session = this;
  /** Told when any ask of this link is answered `who` or `removed`: whichever part of the page asked, the page draws the gate or the removed screen. */
  onRefused: ((err: OpenFailed) => void) | null = null;

  constructor(
    readonly mode: Exclude<Mode, { kind: "none" }>,
    private readonly origin: string,
    private readonly renewKey: Storage,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
    /** set on a session for one document or sheet of a project's link */
    private readonly item: ChildItem | null = null,
    /** what the page keeps of this link between visits (`Remembered`); none for the owner's page or a test */
    private readonly memory: Storage | null = null,
    /** the pass of a link that asks who its guest is (`passKey`); none for the owner's page */
    private readonly pass: Storage | null = null,
  ) {}

  /** Whether this device holds a pass for the link: a gated link's page. */
  hasPass(): boolean {
    return !!this.pass?.get();
  }

  /** What this browser kept of the link from an earlier visit, or null. */
  remembered(): Remembered | null {
    try {
      const kept = JSON.parse(this.memory?.get() ?? "null") as Remembered | null;
      return kept && typeof kept.until === "number" ? kept : null;
    } catch {
      return null;
    }
  }

  /** A session for one document or sheet a project's link lists: its own token, asked for with the link's secret. */
  child(item: ChildItem): Session {
    const own = new Session(this.mode, this.origin, this.renewKey, this.fetchFn, item, null, this.pass);
    own.root = this.root;
    return own;
  }

  private async post(path: string, body: unknown): Promise<Opened> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.origin}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "omit" });
    } catch {
      throw new OpenFailed("down");
    }
    if (res.status === 403 || res.status === 401) {
      const said = (await res.json().catch(() => null)) as { error?: unknown } | null;
      if (res.status === 403) throw new OpenFailed(said?.error === "removed" ? "removed" : "gone");
      if (said?.error === "who") throw new OpenFailed("who", whoOf(said));
    }
    if (res.status === 429) throw new OpenFailed("busy");
    if (res.status === 503) throw new OpenFailed("starting");
    if (!res.ok) throw new OpenFailed("down");
    return (await res.json()) as Opened;
  }

  /** What a guest's ask carries: the link's secret, and this device's pass when it holds one. */
  private proof(m: Extract<Mode, { kind: "guest" }>): { secret: string; pass?: string } {
    const pass = this.pass?.get();
    return { secret: m.secret, ...(pass ? { pass } : {}) };
  }

  private ask(): Promise<Opened> {
    const m = this.mode;
    if (m.kind === "guest") return this.item ? this.post(`/g/${m.id}/item`, { ...this.proof(m), table: this.item.table, id: this.item.id }) : this.post(`/g/${m.id}/open`, this.proof(m));
    const renew = this.renewKey.get();
    if (renew) return this.post("/w/open/renew", { renew });
    if (!m.ticket) return Promise.reject(new OpenFailed("gone"));
    const ticket = m.ticket;
    m.ticket = null;
    return this.post("/w/open/redeem", { ticket }).then((got) => {
      if (got.renew) this.renewKey.set(got.renew);
      return got;
    });
  }

  /** Opens the item, or answers what the last open said. */
  async open(): Promise<Opened> {
    if (this.opened) return this.opened;
    return this.refresh();
  }

  /** Asks again (one ask at a time): a fresh token, or the failure that says the link is gone. */
  refresh(): Promise<Opened> {
    this.asking ??= this.ask()
      .then((got) => {
        if (this.mode.kind === "guest" && !this.item) this.memory?.set(JSON.stringify({ until: got.expiresAt, ...(got.owner ? { owner: got.owner } : {}), ...(got.doc ? { doc: got.doc } : {}), kind: got.kind, role: got.role, ...(got.downloads?.length ? { download: true } : {}) } satisfies Remembered));
        return (this.opened = got);
      })
      .catch((err: unknown) => {
        if (err instanceof OpenFailed && err.why === "gone") this.renewKey.set(null);
        // A project's item that is gone says nothing of the link (the project may only have stopped listing it): its pass stays.
        if (err instanceof OpenFailed && ((err.why === "gone" && !this.item) || err.why === "removed")) this.pass?.set(null);
        if (err instanceof OpenFailed && (err.why === "who" || err.why === "removed")) {
          // What was open is no longer this visitor's: nothing of it is answered again.
          this.opened = null;
          this.root.onRefused?.(err);
        }
        throw err;
      })
      .finally(() => (this.asking = null));
    return this.asking;
  }

  /** A token for the item's socket, fresh for two minutes at least. */
  async token(): Promise<{ token: string; expiresAt: number }> {
    let o = await this.open();
    if (o.tokenExp - Date.now() < FRESH_MS) o = await this.refresh();
    return { token: o.token, expiresAt: o.tokenExp };
  }

  /** The item's live socket: the link's own for a guest, the item's route for the owner. */
  socketUrl(o: Opened): string {
    const ws = this.origin.replace(/^http/, "ws");
    if (this.mode.kind === "guest") return `${ws}/g/ws/${this.mode.id}${this.item ? `/${this.item.table}/${this.item.id}` : ""}`;
    return o.kind === "doc" ? `${ws}/w/doc/${encodeURIComponent(o.doc!)}` : `${ws}/w/sheet/${encodeURIComponent(o.sheet!)}`;
  }

  private async authed(path: string, init: RequestInit = {}): Promise<Response> {
    const { token } = await this.token();
    const res = await this.fetchFn(`${this.origin}${path}`, { ...init, credentials: "omit", headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } });
    if (res.status === 403) throw new OpenFailed("gone");
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "That did not go through. Try again.");
    return res;
  }

  /** A document's comments, as the guest may see them; a guest's link only. */
  async threads(): Promise<ThreadRows> {
    if (this.mode.kind !== "guest") return { rows: [], names: {} };
    return (await (await this.authed(`/g/${this.mode.id}/threads`)).json()) as ThreadRows;
  }

  /**
   * The item as a file in one of the formats the link allows (`sheet`: the sheet the page shows, for a CSV), made by
   * the host from the item as it stands now. A link that is gone throws `OpenFailed("gone")`; any other refusal
   * `DownloadFailed` in the host's words.
   */
  async download(format: GuestDownload, sheet?: string): Promise<{ name: string; blob: Blob }> {
    if (this.mode.kind !== "guest") throw new DownloadFailed(DOWNLOAD_REFUSALS.off, true);
    const { token } = await this.token();
    let res: Response;
    try {
      res = await this.fetchFn(`${this.origin}/g/${this.mode.id}/download`, {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ format, ...(sheet ? { sheet } : {}) }),
      });
    } catch {
      throw new DownloadFailed("This page cannot be reached right now. Try again in a minute.");
    }
    if (!res.ok) {
      const error = ((await res.json().catch(() => ({}))) as { error?: unknown }).error;
      if (res.status === 403 && error === "gone") throw new OpenFailed("gone");
      if (res.status === 403) throw new DownloadFailed(DOWNLOAD_REFUSALS.off, true);
      throw new DownloadFailed(typeof error === "string" && error && error.length < 200 ? error : DOWNLOAD_REFUSALS.failed);
    }
    return { name: fileNameOf(res.headers.get("Content-Disposition"), format), blob: await res.blob() };
  }

  /** A new comment on the words `quote`, or a reply on a thread: plain words only. */
  async comment(c: { quote: string; text: string } | { threadId: string; text: string }): Promise<{ threadId?: string; commentId?: string }> {
    if (this.mode.kind !== "guest") throw new Error("Comments are made in Docket.");
    return (await (await this.authed(`/g/${this.mode.id}/comment`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) })).json()) as {
      threadId?: string;
      commentId?: string;
    };
  }
}

/** A download's name from its `Content-Disposition` (the UTF-8 one first); a plain name of its format else. */
export function fileNameOf(disposition: string | null, format: GuestDownload): string {
  const utf = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? "")?.[1];
  if (utf) {
    try {
      return decodeURIComponent(utf);
    } catch {
      // a name the host would never send: the plain one below
    }
  }
  return /filename="([^"]+)"/i.exec(disposition ?? "")?.[1] ?? `download.${format}`;
}

/** How often a page asks again while the host says it is starting, and for how long before it says the page cannot be reached. */
export const STARTING_EVERY_MS = 2000;
export const STARTING_FOR_MS = 2 * 60_000;

/**
 * An open that waits out a host that is starting (503): asked again every two seconds for two minutes, then failed
 * as out of reach. Any other answer, good or bad, is given back as it came.
 */
export async function openWhenUp(ask: () => Promise<Opened>, o: { now?(): number; sleep?(ms: number): Promise<void>; stopped?(): boolean } = {}): Promise<Opened> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const began = now();
  for (;;) {
    try {
      return await ask();
    } catch (err) {
      if (!(err instanceof OpenFailed) || err.why !== "starting") throw err;
      if (now() - began >= STARTING_FOR_MS || o.stopped?.()) throw new OpenFailed("down");
      await sleep(STARTING_EVERY_MS);
    }
  }
}

/**
 * The line a link that opens nothing gets. One past the end time this browser was given says so, with the day and
 * whose it was; any other (revoked, a new address, never made) says only that it opens nothing.
 */
/** What a person he took off the link is told. */
export const removedWords = (owner?: string): { title: string; detail: string } => ({ title: "You no longer have access to this", detail: `Ask ${owner || "the person who sent it"} if you still need it.` });

/**
 * A pass another tab of this browser wrote for the link (a `storage` event, which only other tabs hear): a tab
 * showing the gate opens with it. Answers the way to stop listening.
 */
export function onPassElsewhere(linkId: string, open: () => void, target: Pick<EventTarget, "addEventListener" | "removeEventListener"> = window): () => void {
  const heard = (e: Event): void => {
    const { key, newValue } = e as StorageEvent;
    if (key === passKey(linkId) && newValue) open();
  };
  target.addEventListener("storage", heard);
  return () => target.removeEventListener("storage", heard);
}

export function endWords(kept: Remembered | null, now = Date.now()): { title: string; detail: string } {
  if (kept && kept.until > 0 && kept.until <= now) return { title: `This link ended ${untilDay(kept.until)}`, detail: `Ask ${kept.owner ?? "the person who sent it"} for a new one if you still need it.` };
  return { title: "This link no longer opens anything", detail: "Ask the person who sent it if you still need it." };
}

/**
 * Whether the page's own Comment action shows. A guest comments through the page. The owner's comments are made
 * in TempCode (the phone's own Comment, the desktop's margin): `Session.comment` refuses his, so the page's
 * action would take his words and send none of them.
 */
export const commentsOnPage = (mode: Mode["kind"], role: string): boolean => mode === "guest" && role !== "view";

/** A comment body (the editor's block JSON) as the plain words the service takes. */
export function textOf(body: string): string {
  const out: string[] = [];
  const walk = (blocks: unknown): void => {
    if (!Array.isArray(blocks)) return;
    for (const b of blocks as { content?: unknown; children?: unknown }[]) {
      const runs = Array.isArray(b.content) ? (b.content as { text?: unknown; content?: unknown }[]) : [];
      out.push(runs.map((r) => (typeof r.text === "string" ? r.text : Array.isArray(r.content) ? (r.content as { text?: unknown }[]).map((x) => (typeof x.text === "string" ? x.text : "")).join("") : "")).join(""));
      walk(b.children);
    }
  };
  try {
    walk(JSON.parse(body));
  } catch {
    return body;
  }
  return out.join("\n").trim();
}

export const untilDay = (at: number): string => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
