import { grantFieldNames } from "@shared/addons";
import { SIGNIN_STEP_WORDS } from "@shared/addonGrantWords";
import type { AddonGrantView } from "@shared/contract-addonGrants";
import { ADDON_CLIENT_PORT, type AddonAuth, type AddonClient, type AddonInput, type AddonPlatform, type AddonRow, type AddonSpec, type AddonStatus } from "@shared/contract-addons";
import type { MenuRow } from "../../../chrome/menuRows";
import { nameInLine } from "../../../lib/hostWords";
import type { ThreadState } from "../../../components/ui/status";

/**
 * Settings → Add-ons in words (docs/LAYOUT.md "Settings → Add-ons and
 * Skills"): a row's status mark, its facts, its menu, and the form's fields
 * to and from an `AddonSpec`. Pure: the page and its dialogs read these, and
 * every word the page says that no shared module has lives here.
 */

/** A grant as the page knows it: a view, `null` when the host holds nothing
 *  for the add-on (the list names only add-ons with values or a sign-in),
 *  `undefined` while the grants are unread. */
export type GrantKnown = AddonGrantView | null | undefined;

export type AddonMark = { state: ThreadState; word: string; detail?: string };

const tools = (n: number): string => (n === 1 ? "1 tool" : `${n} tools`);

/** "Mac only" or "Linux only" for an add-on limited to one kind of host; null for every host. */
function onlyOn(platforms: readonly AddonPlatform[] | undefined, words: { darwin: string; linux: string }): string | null {
  if (!platforms || platforms.length !== 1) return null;
  return platforms[0] === "darwin" ? words.darwin : words.linux;
}

/** Whether the add-on waits on a sign-in rather than a value: the grant's gaps once read, else its auth. */
function needsSignIn(spec: AddonSpec, grant: GrantKnown): boolean {
  if (grant) return grant.gaps.includes("sign-in") || grant.oauth?.refused === true;
  return spec.auth === "oauth";
}

/**
 * The row's second line, in the Hosts page's way (`linkMarkOf`): a sign-in in
 * flight first, then Off for a disabled row, then the host's state of the
 * add-on. A needs-grant detail is the host's own words unless they only
 * restate the word ("Needs values for …"), then the missing names once known.
 */
export function addonMark(row: AddonRow, status: AddonStatus | undefined, grant: GrantKnown): AddonMark {
  const signIn = grant?.signIn;
  if (signIn && signIn.state !== "failed") return { state: "working", word: "Signing in", detail: SIGNIN_STEP_WORDS[signIn.state] };
  if (!row.enabled) return { state: "idle", word: "Off" };
  if (!status) return { state: "working", word: "Starting" };
  switch (status.state) {
    case "off":
      return { state: "idle", word: "Off" };
    case "starting":
      return { state: "working", word: "Starting" };
    case "ready":
      // The host's own words when it cut the list ("12 of 300 tools listed").
      return { state: "done", word: "Connected", detail: status.detail || tools(status.tools) };
    case "failed": {
      // The state in the house's words, then the server's reason without its builder's lead ("Disconnected: …").
      const why = failedReason(status.detail);
      return why ? { state: "failed", word: "Not connected", detail: why } : { state: "failed", word: "Not connected" };
    }
    case "needs-grant":
      // Which values are missing is the key dialog's to show; the row names no secret.
      return { state: "waiting", word: needsSignIn(row.spec, grant) ? "Sign in needed" : "Needs a key" };
    case "other-platform":
      return { state: "idle", word: onlyOn(row.spec.platforms, { darwin: "Mac only", linux: "Linux only" }) ?? "Not on this computer" };
  }
}

/** A failed add-on's reason, short: the host's first line without the lead it puts before the cause ("Disconnected:",
 *  "Exited (code 3):"), starting with a capital; null when it gave none. */
export function failedReason(detail: string | undefined): string | null {
  const line = detail?.split("\n")[0]?.trim();
  if (!line) return null;
  const cause = line.replace(/^(?:[A-Z][a-z]+(?: \(code -?\d+\))?: )+/, "").trim();
  if (!cause) return null;
  const cut = cause.length > 80 ? `${cause.slice(0, 79).trimEnd()}…` : cause;
  return cut.charAt(0).toUpperCase() + cut.slice(1);
}

/** The grant's facts: "key saved" once a value is, "sign-in saved" for a stored sign-in (what the host keeps, never
 *  whether it works now: that is the mark's, so "Not connected" never stands beside a live-sounding "Signed in"). No
 *  secret's name: those are the key dialog's. Nothing for an add-on with no grant, nothing saved, or grants unread. */
export function grantFact(spec: AddonSpec, grant: GrantKnown): string[] {
  if (spec.auth === "none" || !grant) return [];
  const out: string[] = [];
  if (grant.fields.some((f) => f.set)) out.push("key saved");
  if (grant.oauth?.signedIn) out.push("sign-in saved");
  return out;
}

/** "Where" in an add-on's or a skill's dialog: every workspace names the computer that keeps the one copy. */
export function everyWorkspace(home: { name: string } | null | undefined): string {
  return home ? `Every workspace, on ${nameInLine(home.name)}` : "Every workspace";
}

/** A scope's name: the workspace's, null for every workspace, or "A removed workspace" for an id this computer no longer lists. */
export function scopeName(workspaceId: string | null, names: ReadonlyMap<string, string>): string | null {
  if (workspaceId === null) return null;
  return names.get(workspaceId) ?? "A removed workspace";
}

/** The row's third line: its grant, the computers it runs on (unless line two says so), and the workspace it is for
 *  (every workspace is the list's rule, said on no row). */
export function addonFacts(row: AddonRow, mark: AddonMark, grant: GrantKnown, workspaceName: string | null): string[] {
  const platform = onlyOn(row.spec.platforms, { darwin: "Macs only", linux: "Linux computers only" });
  const saysPlatform = mark.word === "Mac only" || mark.word === "Linux only";
  // The house's own words first, so the line starts with a capital; a workspace keeps its name as written, last.
  const words = [...grantFact(row.spec, grant), ...(platform && !saysPlatform ? [platform] : [])];
  if (words[0]) words[0] = words[0].charAt(0).toUpperCase() + words[0].slice(1);
  return [...words, ...(workspaceName ? [workspaceName] : [])];
}

export type AddonMenuPick = "edit" | "key" | "signin" | "cancel-signin" | "signout" | "remove";

/**
 * The row's ⋯: Edit…, Add key… (Change key… once a value is saved) when the
 * spec names values, Sign in… for an http OAuth add-on in the desktop app
 * (Sign in again… once signed in or refused, Cancel sign-in while one runs),
 * Sign out… (it asks first) while an OAuth grant holds a client or a sign-in, then Remove….
 * `unread` is why the grants are not known yet ("Loading"): the grant rows
 * stay, disabled with it as their reason.
 */
export function addonMenuRows(row: AddonRow, grant: GrantKnown, opts: { web: boolean; unread?: string }): MenuRow[] {
  const { spec } = row;
  const unread = opts.unread;
  const off = unread ? { disabled: true, reason: unread } : {};
  const rows: MenuRow[] = [{ kind: "item", id: "edit", label: "Edit…" }];
  if (grantFieldNames(spec).length) {
    const saved = grant?.fields.some((f) => f.set) ?? false;
    rows.push({ kind: "item", id: "key", label: saved ? "Change key…" : "Add key…", ...off });
  }
  if (spec.auth === "oauth" && spec.transport === "http" && !opts.web) {
    const running = grant?.signIn && grant.signIn.state !== "failed";
    if (running) rows.push({ kind: "item", id: "cancel-signin", label: "Cancel sign-in", ...off });
    else rows.push({ kind: "item", id: "signin", label: grant?.oauth?.signedIn || grant?.oauth?.refused ? "Sign in again…" : "Sign in…", ...off });
  }
  if (spec.auth === "oauth" && (unread || grant?.oauth)) rows.push({ kind: "item", id: "signout", label: "Sign out…", ...off });
  rows.push({ kind: "sep" }, { kind: "item", id: "remove", label: "Remove…", danger: true });
  return rows;
}

// ── the form ────────────────────────────────────────────────────────────

export type AddonHosts = "all" | AddonPlatform;

/** Add… and Edit…'s fields, as the person types them. */
export interface AddonForm {
  name: string;
  description: string;
  workspaceId: string | null;
  transport: "stdio" | "http";
  command: string;
  /** one argument a line */
  args: string;
  /** variable names, split on spaces and commas */
  env: string;
  tokenEnv: string;
  url: string;
  /** header names, split the same way */
  headers: string;
  auth: AddonAuth;
  hosts: AddonHosts;
  /** A preset client, for an address that signs in and lets no app register (Slack): its id, empty for none */
  clientId: string;
  /** the redirect's port as typed, empty for the default */
  clientPort: string;
  /** the redirect's host: no field, kept as the row has it */
  clientHost: NonNullable<AddonClient["host"]>;
  /** scopes, split as names are */
  scopes: string;
}

/** One argument a line; empty lines dropped. */
export const argLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

/** Names split on spaces and commas. */
export const nameList = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);

/** A new form, or a row's own to edit. */
export function formOf(row: AddonRow | null, workspaceId: string | null = null): AddonForm {
  if (!row) {
    return { name: "", description: "", workspaceId, transport: "stdio", command: "", args: "", env: "", tokenEnv: "", url: "", headers: "", auth: "none", hosts: "all", ...NO_CLIENT };
  }
  const { spec } = row;
  const client = spec.transport === "http" ? spec.client : undefined;
  return {
    name: row.name,
    description: row.description,
    workspaceId: row.workspaceId,
    transport: spec.transport,
    command: spec.transport === "stdio" ? spec.command : "",
    args: spec.transport === "stdio" ? spec.args.join("\n") : "",
    env: spec.transport === "stdio" ? spec.env.join(" ") : "",
    tokenEnv: spec.transport === "stdio" ? (spec.tokenEnv ?? "") : "",
    url: spec.transport === "http" ? spec.url : "",
    headers: spec.transport === "http" ? spec.headers.join(" ") : "",
    auth: spec.auth,
    hosts: spec.platforms?.length === 1 ? spec.platforms[0]! : "all",
    ...(client ? { clientId: client.id, clientPort: String(client.port), clientHost: client.host ?? "localhost", scopes: client.scopes?.join(" ") ?? "" } : NO_CLIENT),
  };
}

const NO_CLIENT = { clientId: "", clientPort: "", clientHost: "localhost", scopes: "" } as const;

/** The preset client an address that signs in carries: none without an id. A port that is no number goes as typed
 *  (NaN), for `addonProblem` to name. */
function clientOf(form: AddonForm): { client?: AddonClient } {
  const id = form.clientId.trim();
  if (form.auth !== "oauth" || !id) return {};
  const port = form.clientPort.trim() ? Number(form.clientPort.trim()) : ADDON_CLIENT_PORT;
  const scopes = nameList(form.scopes);
  return { client: { id, port, ...(form.clientHost !== "localhost" ? { host: form.clientHost } : {}), ...(scopes.length ? { scopes } : {}) } };
}

/** The form as the spec `addons.set` takes. A command signs in only with a token variable (a thread's row keeps it). */
export function specOf(form: AddonForm): AddonSpec {
  const platforms = form.hosts === "all" ? {} : { platforms: [form.hosts] };
  if (form.transport === "stdio") {
    const tokenEnv = form.auth === "oauth" && form.tokenEnv.trim() ? { tokenEnv: form.tokenEnv.trim() } : {};
    return { transport: "stdio", command: form.command.trim(), args: argLines(form.args), env: nameList(form.env), auth: form.auth, ...tokenEnv, ...platforms };
  }
  return { transport: "http", url: form.url.trim(), headers: nameList(form.headers), auth: form.auth, ...clientOf(form), ...platforms };
}

/** What Save sends: the row's id and on/off for an edit, a fresh id for a new add-on. */
export function inputOf(form: AddonForm, row: AddonRow | null): AddonInput {
  return {
    id: row?.id ?? newAddonId(),
    name: form.name.trim(),
    workspaceId: form.workspaceId,
    description: form.description.trim(),
    spec: specOf(form),
    enabled: row?.enabled ?? true,
  };
}

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/**
 * A fresh row id, `ad_` and 12 URL-safe characters, as the store mints them.
 * A new add-on always sends one: without an id `addons.set` replaces the row
 * of that scope and name, while a new id makes a taken name a refusal.
 */
export function newAddonId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `ad_${Array.from(bytes, (b) => ID_ALPHABET[b & 63]).join("")}`;
}

/** The field-name rule's words under Name. */
export const NAME_RULE = "Lowercase letters, digits and dashes, 20 at most";
/** Sign in on a command: there is no address to sign in at. */
export const COMMAND_NO_SIGNIN = "A command has no address to sign in at";
