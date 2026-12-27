import type { Failure, FailureKind, LimitWindow } from '@shared/events'
import { modelInfo, type ProviderId } from '@shared/catalog'
import { isRoutedProvider, routedProviderOf, SIGN_IN_NAME, type RoutedProvider } from '@shared/accounts'
import { CONTEXT_THRASH_SUMMARY, fallbackFailure, TURN_ENDED_SUMMARY } from '@shared/failureFallback'
import { CLI_THRASH, parseContextThrashRow } from '@shared/contextThrash'
import { codexBucketKey, limitModelName } from '@shared/codexBuckets'
import { splitPath } from 'aliax-core'
import { AGY_FRESH_SESSION, AGY_MODEL_REFUSED, AGY_NO_CAPACITY, AGY_PROTOCOL_UNKNOWN, AGY_REQUEST_REFUSED, AGY_SIGNED_OUT, resetIn } from './drivers/harness/antigravityWords'
import type { NetworkInfo } from './gatewayCore'
import { CODEX_DIRECT_401, CODEX_NO_ACCOUNT, CODEX_SIGN_IN_REFUSED } from './drivers/codexSignIn'
import { resetNamed, windowByReset } from './limitReset'
import { CODEX_STREAM_HEADERS_MS } from './upstream'
import { JOB_SIGN_IN } from './work/home/jobWait'

/**
 * Why a turn failed, decided here in main and never re-derived in a
 * renderer: the harness's own words, the gateway's last refusal for the
 * thread, and what the host knows about its routing (is the account still
 * on file, can the catalog offer the model) fold into one `Failure` the
 * error event carries. The card, the rail row and the phone print its two
 * lines; the action set per kind lives with the card.
 */

export interface GatewayRefusal {
  status: number
  /** The error code the upstream body named (`token_expired`, `invalid_grant`, …). */
  code: string | null
  account: string | null
  /** A gateway deadline, kept even when the harness only reports a cut stream. */
  timeout?: { stage: 'headers' | 'body' | 'total'; timeoutMs: number }
  /** The limit the gateway classified from a 429 it could not move to another account. */
  limit?: { window: LimitWindow }
}

/**
 * The limit a stop is filed under, from the harness's words and the gateway's own classification of the 429 it saw.
 * The harness's window stands where it names one; the gateway's where the words name none, or only "rate limit".
 * Codex is the exception: its words say "You've hit your usage limit" for every window and the text rule can only
 * guess `5h`, while the gateway read the refusal's own `limit_window_minutes` and bucket. So for Codex the gateway's
 * window wins, and a weekly stop reads "Weekly usage is out", not "5-hour usage".
 */
export function stopLimitOf(
  provider: ProviderId,
  harness: { window: LimitWindow; resetsAt?: number } | null | undefined,
  gateway: { window: LimitWindow } | null | undefined
): { window: LimitWindow; resetsAt?: number } | null {
  // The reset the harness named rides with whichever window wins: it is the refusal's own, and the window is read by it.
  const reset = harness?.resetsAt !== undefined ? { resetsAt: harness.resetsAt } : {}
  if (provider === 'codex' && gateway && gateway.window !== 'transient') return { ...gateway, ...reset }
  return harness && harness.window !== 'transient' ? harness : gateway ? { ...gateway, ...reset } : (harness ?? null)
}

/**
 * Whether the provider itself just refused this account with a 429. Core asks the host for the next account in two
 * cases: after a 429 it received, and before it sends, when its cached report holds the account's window full. Only
 * the first is a refusal. Noted as one, the second filed whatever error the thread hit next as that window's limit:
 * on 2026-12-18 Codex's own "selected workspace missing from routing discovery" became "hit its weekly limit" on an
 * account 3% used, because another account's week had been filed on it a moment before (codex.ts `ownReadIsOf`).
 * `seen` holds when each account last answered 429, by `refusalKey`.
 */
export const REFUSAL_SEEN_MS = 5_000
export const refusalKey = (serviceId: string, account: string): string => `${serviceId}\n${account}`
export function providerRefused(seen: ReadonlyMap<string, number>, serviceId: string, account: string | null, now: number): boolean {
  return !!account && now - (seen.get(refusalKey(serviceId, account)) ?? -Infinity) < REFUSAL_SEEN_MS
}

function upstreamTimeoutOf(message: string): GatewayRefusal['timeout'] {
  const match = /Upstream (headers|body|total) timed out after (\d+) ms/i.exec(message)
  return match ? { stage: match[1].toLowerCase() as 'headers' | 'body' | 'total', timeoutMs: Number(match[2]) } : undefined
}

/** Carry the gateway's stage to the registry without keeping the error text. */
export function networkRefusalOf(info: NetworkInfo): { thread: string; refusal: GatewayRefusal } | null {
  const { scope } = splitPath(info.path)
  if (!scope) return null
  const timeout = upstreamTimeoutOf(info.error)
  const credential = /credential_timeout/i.test(info.error)
  return {
    thread: scope.thread,
    refusal: { status: credential ? 503 : 502, code: credential ? 'credential_timeout' : null, account: info.account, ...(timeout ? { timeout } : {}) }
  }
}

/** How long a Codex turn's send went without an answer before the gateway cut it, or null: only that call waits this
 *  long, and only Codex then sends it again without a word (upstream.ts `CODEX_STREAM_HEADERS_MS`). */
export const unansweredFor = ({ timeout }: GatewayRefusal): number | null =>
  timeout?.stage === 'headers' && timeout.timeoutMs >= CODEX_STREAM_HEADERS_MS ? timeout.timeoutMs : null

export interface FailureContext {
  message: string
  provider: ProviderId
  model: string | null
  /** The account the turn was routed to, when the thread has one. */
  account: string | null
  /** Whether that account is on file here; null when the host cannot say. */
  accountKnown: boolean | null
  /** The limit the driver's text classifier found, when it did, with the reset the harness named where it named one. */
  limit?: { window: LimitWindow; resetsAt?: number } | null
  /** The moment of the failure, for a reset its words name by the clock ("try again at 6:47 PM"); now when absent. */
  now?: number
  /** Whether the catalog offers the thread's model on this host. */
  modelVisible: boolean
  /** The gateway's last refusal for this thread, when recent. */
  gateway?: GatewayRefusal | null
  /** The provider the thread's accounts come from (`meta` for a Meta row under any harness); derived from provider and model when absent. */
  routed?: RoutedProvider | null
  /** Whether another account has room for the model now; asked for a usage cap, and for a model the account was refused. */
  roomElsewhere?: () => boolean | null
  /** When the model has room again on some account, when every one is out and the host knows; asked only for a usage cap. */
  opensAt?: () => number | null
  /** The plan the refused account is on ("Pro"), when the host knows it; read only where the provider refused the model for the account. */
  plan?: () => string | null
}

/**
 * Aliax's own refusals at the gateway (aliax-core `forward`): no credential for the request, or no saved account by
 * the scope's name. Not the provider's word: the request never left this computer, and waiting changes nothing
 * (gatewayCore.ts `noSignInRefusal` tells the CLI not to retry). Until 2026-12 the CLI retried it ten times as
 * "Provider overloaded".
 */
const ALIAX_NO_SIGN_IN = /Aliax has no usable sign-in/i
const ALIAX_NO_ACCOUNT = /Aliax has no saved account/i

const codexUnsigned = (ctx: FailureContext): boolean =>
  ctx.provider === 'codex' && (CODEX_DIRECT_401.test(ctx.message) || ctx.message.includes(CODEX_NO_ACCOUNT) || ctx.message.includes(CODEX_SIGN_IN_REFUSED))

/**
 * Codex's own check of the account before a turn ("workspace routing discovery", Codex 0.177): it asks which
 * workspaces the account has and refuses the turn when the answer does not fit the account it is signed in to. No
 * request for the model went out, so nothing was spent and no window is full: it is a fault in how the account is
 * set up here, never a usage limit. On 2026-12-18 three of a master's four builders failed on these words and were
 * filed as a weekly limit with another account's reset. The words are Codex's and may change: they live here, with
 * a fixture each in failureKind.test.ts.
 */
export const ACCOUNT_SETUP =
  /selected workspace missing from routing discovery|duplicate workspace in routing discovery|workspace routing requires a ChatGPT account id|workspace routing discovery (?:missing backend origin|has invalid account routing override|must return an origin)|invalid workspace routing override|the selected workspace (?:is unavailable|requires a new sign-in)/i
/** The one of them that means Codex is signed in here as another account than the thread was sent to. */
const OTHER_SIGN_IN = /selected workspace missing from routing discovery/i
/** The same check when it got no answer at all: the network's fault, and asking again is the fix. */
const DISCOVERY_DOWN = /workspace routing discovery (?:failed|timed out|cancelled)/i

/** What he can do about an account Codex could not set up, in one sentence: the notice and the card both say it. */
export function accountSetupFix(message: string, account: string | null): string {
  const name = account ?? 'that account'
  return OTHER_SIGN_IN.test(message)
    ? `Codex on this computer is signed in to another account: sign Codex in to ${name} here, or pin the thread to the account Codex is signed in to.`
    : `Open ${name} at chatgpt.com and check its workspace, then sign Codex in again on this computer.`
}

const routedOf = (ctx: FailureContext): RoutedProvider | null => (ctx.routed !== undefined ? ctx.routed : routedProviderOf(ctx.provider, ctx.model))
/** A Meta 429's Retry-After, as the gateway keeps it on the refusal (seconds), for the card's line. */
const META_KEY_REFUSED = /invalid[_ ]api[_ ]key|invalid key|api key|unauthorized|forbidden|\b40[13]\b/i

const OAUTH_EXPIRED =
  /oauth session expired|could not be refreshed|oauth token (has )?expired|token (has been |was )?revoked|please run \/login|invalid api key|authentication_error|failed to authenticate|needs sign-in|not logged in|unauthorized|\(401\)|\b401\b/i
/** The CLI was never signed in, as opposed to a session that lapsed. */
const NOT_SIGNED_IN = /not logged in|please run \/login|invalid api key|needs sign-in/i
const TOKEN_EXPIRED = /token_expired/i
/** The host's own refusal of a Meta send with no key on file (sessions.ts). */
export const NO_META_KEY_MESSAGE = 'No Meta Model API key on this host'
const NO_META_KEY = /No Meta Model API key/i
const QUOTA = /out of credits|insufficient[_ ]credits|credit balance|insufficient_quota|billing|exceeded your current quota|no credits/i
const RATE_LIMITED = /rate[ _-]?limit|too many requests|usage limit|\b429\b|overloaded_error|overloaded|hit your limit|reached (your|the) (usage )?limit|quota: tierlimit/i
/** The codes of a Codex 400 that refuses the account the model (aliax-core `CODEX_ENTITLEMENT_CODES`), and the words
 *  Codex passes on when the gateway saw none of it (openai/codex #67287). Read ahead of every limit rule: it is none. */
const NOT_ON_PLAN_CODE = /^model_not_(found|in_accessible_catalog)$/
const NOT_ON_PLAN = /model_not_in_accessible_catalog|model_not_found|model is not supported when using codex with a chatgpt account|does not exist or you do not have access to it/i
const MODEL_UNAVAILABLE =
  /model[^.\n]{0,40}(not found|does not exist|is not supported|not supported|unavailable|not available|is deprecated|has been retired)|not_found_error|unknown model|invalid model|minCodexVersion|no such model/i
const NETWORK =
  /econnrefused|econnreset|etimedout|enotfound|eai_again|epipe|ehostunreach|enetunreach|fetch failed|network error|connection error|socket hang up|getaddrinfo|stream disconnected|certificate|unable to verify|tls|dns|request timed out|timed out/i
/** The API's refusal of a request larger than the window: Claude Code's
 *  synthetic "Prompt is too long", Codex's context-window error, Gemini's
 *  "The input token count (…) exceeds the maximum number of tokens allowed
 *  (…)" as agy passes it on. */
const CONTEXT_OVERFLOW =
  /prompt is too long|outgrew its context window|context_length_exceeded|maximum context length|ran out of room in the model's context window|exceeds the context window|input token count\b[^\n]*?\bexceeds the maximum number of tokens allowed/i
/** The API's refusal of a Claude Code build too old for the model: "Claude Code 2.1.280 does not support this model;
 *  version 2.1.290 or newer is required", and the older "version 2.1.251 or newer is required". Asking again cannot
 *  work until the CLI on that computer is newer (binaries.ts resolveClaude). */
const CLI_TOO_OLD = /version (\d+(?:\.\d+)+) or newer is required/i
const CLI_VERSION = /Claude Code (\d+(?:\.\d+)+) does not support/i
const HARNESS_CRASHED =
  /harness stream ended mid-turn|exited unexpectedly|never reported the turn done|process exited|exited with code|exit code|\benoent\b|closed before|crashed|killed|sigkill|sigterm|out of memory|heap out of memory|the harness is gone|harness (was )?lost/i
/** The claude driver's row for a result the CLI ended itself: the subtype,
 *  then the CLI's own first error line when it gave one. A stop is the
 *  same row stamped `stopped` by the registry and never reaches here. */
const TURN_ENDED = /^turn ended: (\w+)(?:: ([\s\S]*))?$/

const PROVIDER_NAME: Record<ProviderId, string> = {
  claude: 'Anthropic',
  codex: 'OpenAI',
  cursor: 'Cursor',
  grok: 'xAI',
  opencode: 'OpenCode',
  pi: 'Pi',
  omp: 'OMP',
  fx: 'FX',
  muse: 'Meta',
  antigravity: 'Google'
}

const HARNESS_NAME: Record<ProviderId, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor agent',
  grok: 'Grok',
  opencode: 'OpenCode',
  pi: 'Pi',
  omp: 'OMP',
  fx: 'FX',
  muse: 'Muse Code',
  antigravity: 'Antigravity'
}

/** What the sign-in is called where the account lives. */
function sessionName(provider: ProviderId): string {
  return provider === 'codex' ? 'ChatGPT sign-in' : `${PROVIDER_NAME[provider] ?? provider} session`
}

/** The kind alone: the precedence the two lines are written from. */
export function failureKindOf(ctx: FailureContext): FailureKind {
  const text = ctx.message
  // The host's own guard, or Claude Code's: the window refills on every
  // request. Ahead of everything, since the CLI's line ends the turn as an
  // execution error and would read as turn_ended or unknown.
  if (parseContextThrashRow(text) || CLI_THRASH.test(text)) return 'context_thrash'
  // Ahead of the CLI's turn-ended row it often rides in.
  if (CONTEXT_OVERFLOW.test(text)) return 'context_overflow'
  // The CLI's version, not the account or the model: ahead of every account rule.
  if (ctx.provider === 'claude' && CLI_TOO_OLD.test(text)) return 'model_unavailable'
  // The host knows more than the words: an account gone from the vault
  // explains every 401 and every "no account" the harness reported.
  if (ctx.account && ctx.accountKnown === false) return 'account_unknown'
  // Codex with no sign-in of its own and none Docket could give it (codexSignIn.ts): no session lapsed, none was there.
  if (codexUnsigned(ctx)) return 'oauth_expired'
  if (JOB_AWAY.test(text)) return 'network'
  if (ALIAX_NO_ACCOUNT.test(text)) return 'account_unknown'
  if (ALIAX_NO_SIGN_IN.test(text)) return 'oauth_expired'
  // Codex's check of the account, ahead of every limit and sign-in rule: a refusal the gateway kept for the thread
  // (a window the picture held full) says nothing about a turn that never reached the model.
  if (ctx.provider === 'codex' && routedOf(ctx) !== 'meta') {
    if (ACCOUNT_SETUP.test(text)) return 'account_setup'
    if (DISCOVERY_DOWN.test(text)) return 'network'
  }
  const gateway = ctx.gateway ?? null
  if (gateway?.timeout || gateway?.code === 'credential_timeout' || /credential_timeout/i.test(text)) return 'network'
  if (routedOf(ctx) === 'meta') {
    // A Meta key has no session to lapse: a 401 or 403 is the key itself refused; 402 and billing words are the team's balance; 429 is the per-minute limit.
    if (NO_META_KEY.test(text)) return 'account_unknown'
    if (gateway?.status === 401 || gateway?.status === 403 || META_KEY_REFUSED.test(text)) return 'key_invalid'
    if (gateway?.status === 402 || QUOTA.test(text)) return 'quota'
    if (gateway?.status === 429 || ctx.limit || RATE_LIMITED.test(text)) return 'rate_limited'
  }
  if (ctx.provider === 'antigravity') {
    // agy's own refusals, in the words its driver's rows carry (drivers/antigravity.ts). It takes no gateway lane,
    // so there is no refusal of ours to read: ACP's -32000 "Authentication required" is the whole of "signed out".
    if (text.includes(AGY_SIGNED_OUT) || /Authentication required/i.test(text)) return 'oauth_expired'
    if (text.includes(AGY_PROTOCOL_UNKNOWN) || AGY_MODEL_REFUSED.test(text)) return 'model_unavailable'
    // A 503: no room for the model at Google. It lifts by itself, as a per-minute limit does.
    if (text.includes(AGY_NO_CAPACITY)) return 'rate_limited'
    // Google refused the reply mid-stream: the turn ended on Google's word, and Retry is the press.
    if (text.includes(AGY_REQUEST_REFUSED)) return 'turn_ended'
  }
  // Entitlement is not quota: OpenAI refused the model for this account, and neither a limit's words nor a reset apply.
  // A model this host hides (an old CLI) is the host's own answer and stays model_unavailable.
  if (ctx.provider === 'codex' && ctx.modelVisible && ((gateway?.status === 400 && NOT_ON_PLAN_CODE.test(gateway.code ?? '')) || NOT_ON_PLAN.test(text))) return 'model_not_on_plan'
  if (gateway?.status === 401 && gateway.code && TOKEN_EXPIRED.test(gateway.code)) return 'token_expired'
  if (TOKEN_EXPIRED.test(text)) return 'token_expired'
  if (OAUTH_EXPIRED.test(text) || gateway?.status === 401 || gateway?.status === 403) return 'oauth_expired'
  // The driver's limit classifier read the message before we did: trust it.
  if (ctx.limit) return ctx.limit.window === 'credits' ? 'quota' : 'rate_limited'
  if (gateway?.status === 429) return QUOTA.test(text) ? 'quota' : 'rate_limited'
  if (QUOTA.test(text)) return 'quota'
  if (RATE_LIMITED.test(text)) return 'rate_limited'
  if (!ctx.modelVisible || MODEL_UNAVAILABLE.test(text)) return 'model_unavailable'
  if (gateway && gateway.status === 404) return 'model_unavailable'
  if (HARNESS_CRASHED.test(text)) return 'harness_crashed'
  if (NETWORK.test(text) || (gateway && gateway.status >= 500)) return 'network'
  // After the deaths and the network: a turn the CLI ended with a cause of
  // its own keeps that cause's kind.
  if (TURN_ENDED.test(text)) return 'turn_ended'
  return 'unknown'
}

/** Why the CLI ended the turn, when it gave no line of its own. */
function turnEndedCause(subtype: string, harness: string): string {
  switch (subtype) {
    case 'error_max_turns':
      return "The CLI's turn limit was reached."
    case 'error_max_budget_usd':
      return "The CLI's spend limit was reached."
    case 'error_max_structured_output_retries':
      return 'The CLI gave up on a structured answer.'
    case 'error_during_execution':
      return `${harness} hit an error during the turn.`
    default:
      // An unmapped subtype is an id, never words for the card.
      return `${harness} ended the turn and gave no reason.`
  }
}

function limitLabel(window: LimitWindow | undefined): string {
  if (!window) return 'usage limit'
  if (typeof window === 'object') return `cap for ${limitModelName(window.model)}`
  switch (window) {
    case '5h':
      return '5-hour limit'
    case 'weekly':
      return 'weekly limit'
    case 'transient':
      return 'per-minute limit'
    case 'credits':
      return 'credits'
  }
}

/** A `retry-after` the CLI's words or the gateway's body carry, in seconds. */
function retryAfterOf(message: string): number | null {
  const m = /retry[- ]after[:= ]+(\d+)|retry in (\d+) ?s/i.exec(message)
  const n = m ? Number(m[1] ?? m[2]) : NaN
  return Number.isFinite(n) ? n : null
}

/** The job of a thread could not be asked (work/home/jobWait.ts `JobNotReady`): a wait, so the cut-turn resume takes it up. */
const JOB_AWAY = /LifeOS is not connected on this computer yet|The box is offline\. It must confirm this job|Cannot reach this job on /
/** The cause of a failure no rule names: the harness's words are raw text, never the card's. */
export const UNKNOWN_CAUSE = 'The harness stopped on an error it did not explain.'

/** The raw message as one line, short enough for a card's second line. */
function oneLine(message: string, max = 160): string {
  const line = message.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** The two lines for a kind: what happened (with the account) and why. */
/** `room`: a cap's verdict on the other accounts (classifyFailure asks it once); null when unknown. */
export function describeFailure(kind: FailureKind, ctx: FailureContext, room: boolean | null = null): { summary: string; cause: string } {
  const account = refusedAccount(ctx)
  const provider = PROVIDER_NAME[ctx.provider] ?? ctx.provider
  const harness = HARNESS_NAME[ctx.provider] ?? ctx.provider
  const model = ctx.model ?? 'The model'
  switch (kind) {
    case 'oauth_expired':
      if (codexUnsigned(ctx)) {
        const cause = ctx.message.includes(CODEX_SIGN_IN_REFUSED)
          ? CODEX_SIGN_IN_REFUSED
          : ctx.message.includes(CODEX_NO_ACCOUNT)
            ? CODEX_NO_ACCOUNT
            : 'Codex found no usable sign-in here and called OpenAI directly instead of through Docket. Sign in to Codex on this computer again.'
        return { summary: 'Codex is not signed in on this computer', cause }
      }
      if (ctx.provider === 'antigravity') {
        return { summary: 'Not signed in to Antigravity', cause: 'No Google account is signed in for it on this computer.' }
      }
      if (ALIAX_NO_SIGN_IN.test(ctx.message)) {
        const name = isRoutedProvider(ctx.provider) ? SIGN_IN_NAME[ctx.provider] : provider
        return {
          summary: `No usable ${name} sign-in on this computer`,
          cause: account
            ? `The gateway could not sign in as ${account} here, so the request never left this computer.`
            : 'The request reached the gateway with no account to send it as: none is current here, or the request lost its route.'
        }
      }
      if (!account && isRoutedProvider(ctx.provider) && NOT_SIGNED_IN.test(ctx.message)) {
        return { summary: `Not signed in to ${SIGN_IN_NAME[ctx.provider]}`, cause: 'No account on this host is signed in.' }
      }
      if (ctx.provider === 'muse' && NOT_SIGNED_IN.test(ctx.message)) {
        return { summary: 'Not signed in to Muse Code', cause: 'Run `muse login` once on this host, or route the thread to an account that is signed in.' }
      }
      return {
        summary: account
          ? `${sessionName(ctx.provider)} for ${account} expired and could not be refreshed`
          : `The ${sessionName(ctx.provider)} expired and could not be refreshed`,
        cause: 'The stored sign-in lapsed and its refresh was refused; signing in again mints a new one.'
      }
    case 'account_unknown':
      if (routedOf(ctx) === 'meta') {
        return account
          ? { summary: `Meta key ${account} is no longer on this host`, cause: 'The key was removed here; add a key to route this thread again.' }
          : { summary: NO_META_KEY_MESSAGE, cause: 'A Meta model needs a Meta Model API key; add one in Settings → Accounts.' }
      }
      return {
        summary: account ? `Account ${account} is no longer on file` : 'The account this thread used is no longer on file',
        cause: 'The account was removed or cancelled, so there is no sign-in to route this thread under.'
      }
    case 'key_invalid':
      return {
        summary: account ? `Meta refused the key ${account}` : 'Meta refused the API key',
        cause: 'The key was revoked or never valid; make a new one at dev.meta.ai and add it in Settings → Accounts.'
      }
    case 'token_expired':
      return {
        summary: account ? `The token for ${account} expired on this instance` : `The ${provider} token expired on this instance`,
        cause: 'This instance does not own the gateway and never refreshes tokens; the owner renews it on its next use.'
      }
    case 'rate_limited': {
      if (routedOf(ctx) === 'meta') {
        const after = retryAfterOf(ctx.message)
        return {
          summary: after ? `Meta rate limit, retry in ${after} s` : 'Meta rate limit',
          cause: "The team's per-minute request or token limit is spent; the thread retries once it lifts."
        }
      }
      if (ctx.provider === 'antigravity') {
        if (ctx.message.includes(AGY_NO_CAPACITY)) {
          return { summary: `Google has no capacity for ${ctx.model || 'this model'} right now`, cause: "Google's servers are full for this model. Another model can take the thread." }
        }
        return {
          summary: `${account ?? 'The Google account'} hit its Antigravity ${limitLabel(ctx.limit?.window)}`,
          cause: 'The usage window is spent until it resets. Another model can take the thread.'
        }
      }
      const label = limitLabel(ctx.limit?.window)
      return {
        summary: account ? `${account} hit its ${label}` : `${provider} answered with a ${label}`,
        cause:
          room === false
            ? 'The usage window is spent until it resets, and no other account has room for this model; another model can take the thread.'
            : 'The usage window is spent until it resets; another account with room can take the thread.'
      }
    }
    case 'quota':
      if (routedOf(ctx) === 'meta') {
        return { summary: 'Meta billing refused the request', cause: 'Pay as you go: top up the team at dev.meta.ai.' }
      }
      return {
        summary: account ? `${account} is out of credits` : `The ${provider} plan is out of credits`,
        cause:
          room === false
            ? 'The plan has nothing left to spend, and no other account has room; top it up or continue on another model.'
            : 'The plan has nothing left to spend; top it up or route the thread to another account.'
      }
    case 'model_not_on_plan': {
      // The model as he picks it ("GPT-6.3 Astra"), the account, and its plan when the host knows one.
      const name = (ctx.model && (modelInfo(ctx.provider, ctx.model)?.label ?? limitModelName(codexBucketKey(ctx.model)))) || 'This model'
      const plan = ctx.plan?.() ?? null
      return {
        summary: account ? `${name} is not open to ${account}` : `${name} is not open to this account`,
        cause: `${provider} refused the model for ${plan ? `the account's ${plan} plan` : "the account's plan"}: the plan lacks it, or the model has not reached the account yet. No usage was spent and nothing waits on a reset.`
      }
    }
    case 'account_setup':
      return {
        summary: account ? `Codex could not set up ${account}` : 'Codex could not set up the account',
        cause: `Not a usage limit: no usage was spent and nothing waits on a reset. ${accountSetupFix(ctx.message, account)}${
          room === true ? ' Another account with room can take the thread.' : ''
        }`
      }
    case 'model_unavailable':
      if (ctx.provider === 'antigravity' && ctx.message.includes(AGY_PROTOCOL_UNKNOWN)) {
        return { summary: 'The installed agy speaks a protocol Docket does not know', cause: 'Update Docket, or install an agy version it was proven with. Another model can take the thread.' }
      }
      if (ctx.provider === 'claude' && CLI_TOO_OLD.test(ctx.message)) {
        const needs = CLI_TOO_OLD.exec(ctx.message)?.[1]
        const has = CLI_VERSION.exec(ctx.message)?.[1]
        const id = ctx.model?.replace(/\[1m\]$/i, '') ?? null
        const name = (id && modelInfo('claude', id)?.label) || id || 'this model'
        return {
          summary: `Claude Code${has ? ` ${has}` : ''} on this computer is too old for ${name}`,
          cause: `${name} needs Claude Code ${needs} or newer. Update Claude Code in this computer's Agent apps, or continue on another model.`
        }
      }
      return {
        summary: `${model} is not available on this host`,
        cause:
          ctx.provider === 'codex'
            ? `The installed Codex CLI is older than the model needs (${(ctx.model && modelInfo('codex', ctx.model)?.minCodexVersion) || '0.162.1'} or newer), or the provider refused the model.`
            : 'The provider refused the model, or the catalog here does not offer it.'
      }
    case 'network': {
      if (JOB_AWAY.test(ctx.message)) return { summary: 'This thread’s job could not be reached', cause: oneLine(ctx.message) }
      if (ctx.gateway?.code === 'credential_timeout' || /credential_timeout/i.test(ctx.message)) {
        return { summary: 'The gateway could not get a credential in time', cause: 'The host did not answer the credential request within its deadline.' }
      }
      const timeout = ctx.gateway?.timeout ?? upstreamTimeoutOf(ctx.message)
      if (timeout) {
        const seconds = timeout.timeoutMs / 1000
        const summary = timeout.stage === 'headers'
          ? `No answer from the provider in ${seconds} s`
          : timeout.stage === 'body'
            ? `The provider stopped sending data for ${seconds} s`
            : `The provider request took longer than ${seconds} s`
        return { summary, cause: 'The gateway ended the request when its deadline passed.' }
      }
      return {
        summary: `Could not reach ${provider}`,
        cause: 'The connection dropped or was refused: a network change here, or an outage on their side.'
      }
    }
    case 'harness_crashed':
      return {
        summary: `The ${harness} process died mid-turn`,
        cause: 'The conversation can pick up from its last message.'
      }
    case 'turn_ended': {
      if (ctx.provider === 'antigravity' && ctx.message.includes(AGY_REQUEST_REFUSED)) {
        const fresh = ctx.message.startsWith(AGY_FRESH_SESSION)
        return {
          summary: 'Google refused the reply',
          cause: `Gemini's reply was cut off with a 400 while it wrote its tool calls; a fresh session from this thread's history ${fresh ? 'goes on' : 'did not get past it'}.`
        }
      }
      // The CLI's own line is raw harness text: the card says the subtype's meaning.
      const [, subtype = ''] = TURN_ENDED.exec(ctx.message) ?? []
      return { summary: TURN_ENDED_SUMMARY, cause: turnEndedCause(subtype, harness) }
    }
    case 'context_thrash': {
      const row = parseContextThrashRow(ctx.message)
      // A cause is a sentence and ends in a period, as every kind's does (council round 4, O F3.1).
      if (!row) return { summary: CONTEXT_THRASH_SUMMARY, cause: `${harness} stopped after the context refilled to its limit 3 times in a row.` }
      const span = `${row.count} compactions in ${row.minutes} ${row.minutes === 1 ? 'minute' : 'minutes'}`
      // The tokens in the meter's own words ("176K of 200K", formatTokens), so the card and the meter beside it read alike.
      return { summary: CONTEXT_THRASH_SUMMARY, cause: row.first && row.window ? `${span}; the first request held ${row.first.toUpperCase()} of ${row.window.toUpperCase()}.` : `${span}.` }
    }
    case 'context_overflow':
      return {
        summary: 'The conversation outgrew its context window',
        cause: 'The next request was larger than the model accepts. Compacting the conversation makes room.'
      }
    case 'unknown': {
      // No reason at all reads as the renderer's fallback, word for word; a
      // reason no rule knows is raw harness text and stays off the card.
      if (!oneLine(ctx.message)) {
        const { summary, cause } = fallbackFailure()
        return { summary, cause }
      }
      if (ctx.message.includes(JOB_SIGN_IN)) return { summary: 'Not signed in to LifeOS', cause: JOB_SIGN_IN }
      return { summary: 'The turn failed', cause: UNKNOWN_CAUSE }
    }
  }
}

/** The providers whose refusal words name a reset in a recorded form (limitReset.test.ts). */
const WORDS_NAME_RESET: ReadonlySet<ProviderId> = new Set<ProviderId>(['codex', 'muse', 'antigravity'])

export function classifyFailure(ctx: FailureContext): Failure {
  const kind = failureKindOf(ctx)
  const cap = kind === 'rate_limited' || kind === 'quota'
  // The window is read from the reset the refusal names (limitReset.ts): more than five hours away is the week's.
  const now = ctx.now ?? Date.now()
  // Only the words of a provider whose wording is on record (limitReset.ts); Claude's windows come from its headers.
  const named = cap ? (ctx.limit?.resetsAt ?? (WORDS_NAME_RESET.has(ctx.provider) ? resetNamed(ctx.message, now) : null)) : null
  const window = cap ? windowByReset(ctx.limit?.window, named, now) : undefined
  const read: FailureContext = window !== undefined && window !== ctx.limit?.window ? { ...ctx, limit: { ...ctx.limit, window } } : ctx
  // A refused model, and an account Codex could not set up, ask the same of the other accounts: the card leads with
  // Route automatically only when one could take the thread.
  const room = cap || kind === 'model_not_on_plan' || kind === 'account_setup' ? (ctx.roomElsewhere?.() ?? null) : null
  const { summary, cause } = describeFailure(kind, read, room)
  // The stop a board reads: which window, and when the model is back (src/shared/limitResume.ts): by the host's
  // picture of every account, else the reset the refusal itself named (the whole of it for Antigravity, whose
  // accounts are not on the host's books, and for a window the picture has not read yet).
  const resetsAt = cap ? (ctx.opensAt?.() ?? named ?? (ctx.provider === 'antigravity' ? resetIn(ctx.message) : null)) : null
  // A quota stop always carries it, with no window and no reset known too: the limits strip reads stops by it.
  const limit = cap && (window !== undefined || resetsAt !== null || kind === 'quota') ? { limit: { ...(window !== undefined ? { window } : {}), resetsAt } } : {}
  return { kind, account: refusedAccount(ctx), summary, cause, ...(room === null ? {} : { roomElsewhere: room }), ...limit }
}

/** The account the failure is about: the one the provider refused when the
 *  gateway saw the refusal (a live CLI can still spend from an account the
 *  row has moved off), else the thread's. */
function refusedAccount(ctx: FailureContext): string | null {
  return ctx.gateway?.account ?? ctx.account ?? null
}

/** The error code an upstream refusal's body names, if any (never the body itself). */
export function refusalCodeOf(body: string | undefined): string | null {
  if (!body) return null
  try {
    const parsed = JSON.parse(body) as { error?: { type?: unknown; code?: unknown } | string; code?: unknown; type?: unknown }
    const inner = typeof parsed.error === 'object' && parsed.error ? parsed.error : null
    const code = inner?.code ?? inner?.type ?? parsed.code ?? parsed.type ?? (typeof parsed.error === 'string' ? parsed.error : null)
    return typeof code === 'string' ? code : null
  } catch {
    const m = /credential_timeout|token_expired|invalid_grant|authentication_error|rate_limit_error|overloaded_error|not_found_error|insufficient_quota/i.exec(body)
    return m ? m[0].toLowerCase() : null
  }
}
