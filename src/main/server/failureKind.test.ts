import { describe, expect, it, vi } from 'vitest'
import { FailureKindSchema } from '@shared/events'
import { fallbackFailure } from '@shared/failureFallback'
import { stopWhyOf } from '@shared/limitResume'
import { UpstreamTimeout } from './upstream'
import { AGY_FRESH_SESSION, AGY_REQUEST_REFUSED } from './drivers/harness/antigravityWords'
import { classifyFailure, describeFailure, failureKindOf, networkRefusalOf, providerRefused, REFUSAL_SEEN_MS, refusalCodeOf, refusalKey, stopLimitOf, UNKNOWN_CAUSE, type FailureContext } from './failureKind'

const ctx = (over: Partial<FailureContext> = {}): FailureContext => ({
  message: '',
  provider: 'claude',
  model: 'claude-fable-5-1',
  account: 'landon@example.com',
  accountKnown: true,
  modelVisible: true,
  ...over
})

describe('failureKindOf on captured messages', () => {
  it('the Mac threads of 2026-10-20: the CLI could not refresh the OAuth session', () => {
    // Every This Mac thread failed with this line from the Claude CLI.
    const message = 'Failed to authenticate: OAuth session expired and could not be refreshed'
    expect(failureKindOf(ctx({ message }))).toBe('oauth_expired')
    const failure = classifyFailure(ctx({ message }))
    expect(failure.summary).toBe('Anthropic session for landon@example.com expired and could not be refreshed')
    expect(failure.cause).toMatch(/signing in again/)
    expect(failure.account).toBe('landon@example.com')
  })

  it('the box thread of 2026-10-20: the account it was routed to had been cancelled', () => {
    // The gateway had nothing to route under and the host wrote its one row;
    // the vault no longer lists the account, which explains the 401 outright.
    const message = 'Aliax account work@example.com needs sign-in'
    const failure = classifyFailure(ctx({ message, account: 'work@example.com', accountKnown: false }))
    expect(failure.kind).toBe('account_unknown')
    expect(failure.summary).toBe('Account work@example.com is no longer on file')
    // The same words with the account still on file read as a lapsed sign-in.
    expect(failureKindOf(ctx({ message, account: 'work@example.com' }))).toBe('oauth_expired')
  })

  it("the 16-inch's threads of 2026-12-17: Aliax's no-sign-in 503 is no overload, and the host does not resume it", () => {
    // The CLI's words once the gateway refused a request with no account to send it as (an unscoped one there).
    const message =
      'API Error: 503 Aliax has no usable sign-in for claude. Open Aliax and switch to an account, or sign in again. This is a server-side issue, usually temporary — try again in a moment. If it persists, check your inference gateway (127.0.0.1:8787).'
    const failure = classifyFailure(ctx({ message, account: null, accountKnown: null }))
    expect(failure.kind).toBe('oauth_expired')
    expect(failure.summary).toBe('No usable Claude sign-in on this computer')
    expect(failure.cause).toMatch(/no account to send it as.*lost its route/)
    expect(stopWhyOf(failure)).toBeNull()
    // a thread's own account the vault holds with no usable sign-in
    expect(classifyFailure(ctx({ message })).cause).toBe('The gateway could not sign in as landon@example.com here, so the request never left this computer.')
    // a scope naming an account the vault never had
    const gone = classifyFailure(ctx({ message: 'API Error: 503 Aliax has no saved account "old@example.com" for claude. Add it in Aliax or pick another account.', account: null }))
    expect(gone.kind).toBe('account_unknown')
    expect(stopWhyOf(gone)).toBeNull()
  })

  it("codex's own 401 wording and the CLI's /login prompts are a lapsed sign-in", () => {
    for (const message of [
      'workspace routing discovery unauthorized (401)',
      'OAuth token has expired. Please obtain a new token or refresh your existing token.',
      'Invalid API key · Please run /login',
      'OAuth token revoked · Please run /login',
      'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth authentication is currently not supported."}}'
    ]) {
      expect(failureKindOf(ctx({ message })), message).toBe('oauth_expired')
    }
  })

  it("a non-owner instance's 401 token_expired from the gateway is its own kind", () => {
    const refused = ctx({
      message: 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"token expired"}}',
      gateway: { status: 401, code: 'token_expired', account: 'landon@example.com' }
    })
    expect(failureKindOf(refused)).toBe('token_expired')
    expect(classifyFailure(refused).summary).toBe('The token for landon@example.com expired on this instance')
    expect(failureKindOf(ctx({ message: 'upstream answered 401 (token_expired)' }))).toBe('token_expired')
    // A plain 401 the gateway saw, with no code, is still a dead sign-in.
    expect(failureKindOf(ctx({ message: 'request failed', gateway: { status: 401, code: null, account: null } }))).toBe('oauth_expired')
  })

  it("the drivers' limit classifier wins: windows are rate limits, credits are quota", () => {
    expect(failureKindOf(ctx({ message: "You've hit your session limit · resets 6:20am (America/Chicago)", limit: { window: '5h' } }))).toBe('rate_limited')
    expect(failureKindOf(ctx({ message: "You've hit your weekly limit · resets Tue 9am", limit: { window: 'weekly' } }))).toBe('rate_limited')
    expect(failureKindOf(ctx({ message: "You've reached your Fable limit. Switch to another model…", limit: { window: { model: 'Fable' } } }))).toBe('rate_limited')
    expect(failureKindOf(ctx({ message: "You're out of usage credits.", limit: { window: 'credits' } }))).toBe('quota')
    expect(failureKindOf(ctx({ provider: 'codex', message: "You're out of credits. Add credits to continue using Codex.", limit: { window: 'credits' } }))).toBe('quota')
    expect(failureKindOf(ctx({ provider: 'codex', message: "You've hit your usage limit. Upgrade to Pro (…)", limit: { window: '5h' } }))).toBe('rate_limited')
  })

  it('limit wording without the classifier, and a 429 from the gateway', () => {
    expect(failureKindOf(ctx({ message: 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your rate limit"}}' }))).toBe('rate_limited')
    expect(failureKindOf(ctx({ message: 'Request failed', gateway: { status: 429, code: 'rate_limit_error', account: null } }))).toBe('rate_limited')
    expect(failureKindOf(ctx({ provider: 'codex', message: 'The server had an error: insufficient_quota' }))).toBe('quota')
    expect(failureKindOf(ctx({ message: 'Your credit balance is too low to access the Anthropic API.' }))).toBe('quota')
  })

  it("muse's rows: a tier limit is a rate limit with its window, a logged-out host says how to sign in", () => {
    expect(failureKindOf(ctx({ provider: 'muse', message: 'quota: tierLimit, resets 6:20 PM', limit: { window: '5h' } }))).toBe('rate_limited')
    expect(failureKindOf(ctx({ provider: 'muse', message: 'quota: tierLimit, resets 6:20 PM' }))).toBe('rate_limited')
    const signIn = ctx({ provider: 'muse', message: 'Muse Code is not logged in on this host: run `muse login` once' })
    expect(failureKindOf(signIn)).toBe('oauth_expired')
    expect(describeFailure('oauth_expired', signIn).summary).toBe('Not signed in to Muse Code')
    expect(describeFailure('harness_crashed', ctx({ provider: 'muse', message: 'muse serve exited unexpectedly (SIGKILL)' })).summary).toContain('Muse Code')
  })

  it('a model the host hides or the provider refuses', () => {
    expect(failureKindOf(ctx({ message: 'API Error: 404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-opus-9 not found"}}' }))).toBe('model_unavailable')
    expect(failureKindOf(ctx({ provider: 'codex', model: 'gpt-6.1-sol', message: 'codex error', modelVisible: false }))).toBe('model_unavailable')
    const failure = classifyFailure(ctx({ provider: 'codex', model: 'gpt-6.1-sol', message: 'codex error', modelVisible: false }))
    expect(failure.summary).toBe('gpt-6.1-sol is not available on this host')
    expect(failure.cause).toMatch(/0\.162\.1/)
  })

  it("the mini's Fable threads of 2026-12-17: a Claude Code too old for the model says which, what it needs and what to do", () => {
    const message =
      "API Error: 400 Claude Code 2.1.280 does not support this model; version 2.1.290 or newer is required. Run 'claude update', or update the Claude desktop app, then try again."
    const failure = classifyFailure(ctx({ message, model: 'claude-fable-5-2' }))
    expect(failure.kind).toBe('model_unavailable')
    expect(failure.summary).toBe('Claude Code 2.1.280 on this computer is too old for Fable 5.2')
    expect(failure.cause).toBe("Fable 5.2 needs Claude Code 2.1.290 or newer. Update Claude Code in this computer's Agent apps, or continue on another model.")
    // The 1M variant names the same model; an account gone from the vault does not hide the real cause.
    expect(classifyFailure(ctx({ message, model: 'claude-fable-5-2[1m]', accountKnown: false })).summary).toBe('Claude Code 2.1.280 on this computer is too old for Fable 5.2')
    // The older wording names no version of its own.
    const older = classifyFailure(ctx({ message: 'API Error: 400 version 2.1.251 or newer is required', model: 'claude-fable-5-1' }))
    expect(older.kind).toBe('model_unavailable')
    expect(older.summary).toBe('Claude Code on this computer is too old for Fable 5.1')
    expect(older.cause).toMatch(/^Fable 5\.1 needs Claude Code 2\.1\.251 or newer\./)
    // Asking again cannot work: no limit, no reset, nothing the board resumes.
    expect(failure.limit).toBeUndefined()
    expect(stopWhyOf(failure)).toBeNull()
  })

  it('the provider out of reach', () => {
    for (const message of [
      'fetch failed',
      'Connection error.',
      'connect ECONNREFUSED 127.0.0.1:8787',
      'stream disconnected before completion: error sending request',
      'getaddrinfo ENOTFOUND api.anthropic.com'
    ]) {
      expect(failureKindOf(ctx({ message })), message).toBe('network')
    }
    expect(classifyFailure(ctx({ message: 'fetch failed' })).summary).toBe('Could not reach Anthropic')
    expect(failureKindOf(ctx({ message: 'bad gateway', gateway: { status: 502, code: null, account: null } }))).toBe('network')
  })

  it('a credential deadline is network with the gateway summary, from text or its refusal code', () => {
    for (const context of [
      ctx({ message: 'API Error: 503 credential_timeout' }),
      ctx({ message: 'request failed', gateway: { status: 503, code: 'credential_timeout', account: null } })
    ]) {
      expect(classifyFailure(context)).toMatchObject({ kind: 'network', summary: 'The gateway could not get a credential in time' })
    }
    expect(refusalCodeOf('{"error":{"type":"credential_timeout"}}')).toBe('credential_timeout')
    expect(refusalCodeOf('API Error: credential_timeout')).toBe('credential_timeout')
  })

  it.each([
    ['headers', 60_000, 'No answer from the provider in 60 s'],
    ['body', 120_000, 'The provider stopped sending data for 120 s'],
    ['total', 600_000, 'The provider request took longer than 600 s']
  ] as const)('an upstream %s deadline remains network after its error crosses as text', (stage, ms, summary) => {
    const error = new UpstreamTimeout(stage, ms)
    expect(classifyFailure(ctx({ message: `Aliax could not reach codex: ${error.message}`, provider: 'codex' }))).toMatchObject({ kind: 'network', summary })
  })

  it('a Codex RPC deadline is a network failure', () => {
    expect(failureKindOf(ctx({ provider: 'codex', message: 'codex app-server turn/start timed out after 60000 ms' }))).toBe('network')
  })

  it('the harness process gone', () => {
    for (const message of [
      'harness stream ended mid-turn',
      'codex app-server exited unexpectedly (137)',
      'the harness never reported the turn done — recovered',
      'spawn claude ENOENT'
    ]) {
      expect(failureKindOf(ctx({ message })), message).toBe('harness_crashed')
    }
    expect(classifyFailure(ctx({ provider: 'codex', message: 'codex app-server exited unexpectedly (137)' })).summary).toBe('The Codex process died mid-turn')
    // The cause adds the way on, never the heading again.
    expect(classifyFailure(ctx({ provider: 'codex', message: 'codex app-server exited unexpectedly (137)' })).cause).toBe('The conversation can pick up from its last message.')
  })

  it("a turn the CLI ended itself is turn_ended, after the deaths and the network, with the CLI's line as the cause", () => {
    expect(FailureKindSchema.options).toContain('turn_ended')
    expect(failureKindOf(ctx({ message: 'turn ended: error_during_execution' }))).toBe('turn_ended')
    expect(failureKindOf(ctx({ message: 'turn ended: error_max_turns' }))).toBe('turn_ended')
    // A real death or a network cut keeps its own kind.
    expect(failureKindOf(ctx({ message: 'turn ended: error_during_execution: process exited with code 1' }))).toBe('harness_crashed')
    expect(failureKindOf(ctx({ message: 'turn ended: error_during_execution: fetch failed' }))).toBe('network')
    expect(classifyFailure(ctx({ message: 'turn ended: error_during_execution: Invalid tool input: missing field' }))).toMatchObject({
      kind: 'turn_ended',
      account: 'landon@example.com',
      summary: 'The turn ended before it finished',
      cause: 'Claude Code hit an error during the turn.'
    })
    expect(classifyFailure(ctx({ message: 'turn ended: error_during_execution' })).cause).toBe('Claude Code hit an error during the turn.')
    // An unmapped subtype is an id: the card never prints it.
    expect(classifyFailure(ctx({ message: 'turn ended: error_something_new' })).cause).toBe('Claude Code ended the turn and gave no reason.')
    expect(classifyFailure(ctx({ message: 'turn ended: error_max_turns' })).cause).toBe("The CLI's turn limit was reached.")
    expect(classifyFailure(ctx({ message: 'turn ended: error_max_budget_usd' })).cause).toBe("The CLI's spend limit was reached.")
    expect(classifyFailure(ctx({ message: 'turn ended: error_max_structured_output_retries' })).cause).toBe('The CLI gave up on a structured answer.')
    expect(classifyFailure(ctx({ provider: 'codex', message: 'turn ended: error_during_execution' })).cause).toBe('Codex hit an error during the turn.')
  })

  it("an unknown with no reason reads as the renderer's fallback, word for word", () => {
    const failure = classifyFailure(ctx({ message: '   ' }))
    expect(failure.kind).toBe('unknown')
    expect({ summary: failure.summary, cause: failure.cause }).toEqual({ summary: fallbackFailure().summary, cause: fallbackFailure().cause })
  })

  it('anything else is unknown, and its raw words never reach the card', () => {
    const failure = classifyFailure(ctx({ message: 'declined unhandled harness request: item/foo' }))
    expect(failure.kind).toBe('unknown')
    expect(failure.summary).toBe('The turn failed')
    expect(failure.cause).toBe(UNKNOWN_CAUSE)
    expect(classifyFailure(ctx({ message: 'x'.repeat(400) })).cause).toBe(UNKNOWN_CAUSE)
  })

  it('a missing account changes the wording, never the kind', () => {
    const none = describeFailure('oauth_expired', ctx({ account: null, message: 'Failed to authenticate: OAuth session expired and could not be refreshed' }))
    expect(none.summary).toBe('The Anthropic session expired and could not be refreshed')
    const codex = describeFailure('oauth_expired', ctx({ provider: 'codex', account: 'me@example.com' }))
    expect(codex.summary).toBe('ChatGPT sign-in for me@example.com expired and could not be refreshed')
    const limited = describeFailure('rate_limited', ctx({ account: null, limit: { window: 'weekly' } }))
    expect(limited.summary).toBe('Anthropic answered with a weekly limit')
  })

  it('says not signed in when no account exists and the CLI was never signed in', () => {
    const message = 'Not logged in · Please run /login'
    const claude = classifyFailure(ctx({ account: null, message }))
    expect(claude).toMatchObject({ kind: 'oauth_expired', summary: 'Not signed in to Claude', cause: 'No account on this host is signed in.' })
    const codex = classifyFailure(ctx({ provider: 'codex', account: null, message }))
    expect(codex).toMatchObject({ kind: 'oauth_expired', summary: 'Not signed in to ChatGPT' })
    const lapsed = describeFailure('oauth_expired', ctx({ account: 'me@example.com', message }))
    expect(lapsed.summary).toBe('Anthropic session for me@example.com expired and could not be refreshed')
  })
})

describe('a Meta thread', () => {
  const meta = (over: Partial<FailureContext> = {}): FailureContext => ctx({ provider: 'claude', model: 'muse-wonder-1.0', account: 'Meta key …LJY', ...over })
  it('a 401 or 403 from the gateway, or the key words, is key_invalid with Meta named, never a lapsed session', () => {
    expect(failureKindOf(meta({ gateway: { status: 401, code: null, account: 'Meta key …LJY' } }))).toBe('key_invalid')
    expect(failureKindOf(meta({ gateway: { status: 403, code: null, account: 'Meta key …LJY' } }))).toBe('key_invalid')
    expect(failureKindOf(meta({ message: 'API Error: 401 {"error":{"message":"Invalid API key"}}' }))).toBe('key_invalid')
    const failure = classifyFailure(meta({ gateway: { status: 401, code: null, account: 'Meta key …LJY' } }))
    expect(failure.summary).toBe('Meta refused the key Meta key …LJY')
    expect(failure.cause).toMatch(/dev\.meta\.ai/)
    // The same words on an Anthropic thread stay a lapsed sign-in.
    expect(failureKindOf(ctx({ gateway: { status: 401, code: null, account: 'a@x' } }))).toBe('oauth_expired')
    // The codex harness on a Meta row routes the same way.
    expect(failureKindOf(meta({ provider: 'codex', model: 'muse-spark-1.3', gateway: { status: 401, code: null, account: 'k' } }))).toBe('key_invalid')
  })
  it('402 or billing words are quota with the billing line; 429 is the per-minute limit with Retry-After', () => {
    expect(failureKindOf(meta({ gateway: { status: 402, code: null, account: 'k' }, message: 'insufficient balance' }))).toBe('quota')
    expect(classifyFailure(meta({ gateway: { status: 402, code: null, account: 'k' }, message: 'insufficient balance' })).summary).toBe('Meta billing refused the request')
    expect(failureKindOf(meta({ gateway: { status: 429, code: null, account: 'k' }, message: 'rate limited, retry-after: 30' }))).toBe('rate_limited')
    const limited = classifyFailure(meta({ gateway: { status: 429, code: null, account: 'k' }, message: 'Too many requests, retry-after: 30' }))
    expect(limited.summary).toBe('Meta rate limit, retry in 30 s')
    expect(classifyFailure(meta({ message: '429 Too Many Requests' })).summary).toBe('Meta rate limit')
  })
  it("a Meta send with no key on this host is account_unknown with the host's line and an Add key cause; a key gone from the host names it", () => {
    const none = classifyFailure(meta({ account: null, message: 'No Meta Model API key on this host' }))
    expect(none.kind).toBe('account_unknown')
    expect(none.summary).toBe('No Meta Model API key on this host')
    expect(none.cause).toMatch(/Settings → Accounts/)
    const gone = classifyFailure(meta({ accountKnown: false, message: 'Aliax account Meta key …LJY needs sign-in' }))
    expect(gone.kind).toBe('account_unknown')
    expect(gone.summary).toBe('Meta key Meta key …LJY is no longer on this host')
  })
  it('the schema lists key_invalid', () => {
    expect(FailureKindSchema.options).toContain('key_invalid')
  })
})

describe('refusalCodeOf', () => {
  it("reads the upstream body's code and never keeps the body", () => {
    expect(refusalCodeOf('{"type":"error","error":{"type":"authentication_error","message":"x"}}')).toBe('authentication_error')
    expect(refusalCodeOf('{"error":{"code":"token_expired","message":"token expired"}}')).toBe('token_expired')
    expect(refusalCodeOf('{"error":"token_expired"}')).toBe('token_expired')
    expect(refusalCodeOf('<html>token_expired</html>')).toBe('token_expired')
    expect(refusalCodeOf('<html>nothing</html>')).toBeNull()
    expect(refusalCodeOf(undefined)).toBeNull()
  })
})


describe('networkRefusalOf', () => {
  const info = { service: 'codex', path: '/codex/~t=thread%201;a=acct/responses', account: 'acct', error: 'Upstream headers timed out after 60000 ms' }
  it('reads the scoped thread and keeps only the timeout stage and deadline for the registry', () => {
    const result = networkRefusalOf(info)
    expect(result).toEqual({ thread: 'thread 1', refusal: { status: 502, account: 'acct', code: null, timeout: { stage: 'headers', timeoutMs: 60_000 } } })
    expect(classifyFailure(ctx({ message: 'stream ended', gateway: result!.refusal }))).toMatchObject({ kind: 'network', summary: 'No answer from the provider in 60 s' })
    expect(networkRefusalOf({ ...info, error: 'credential_timeout: host did not reply' })?.refusal.code).toBe('credential_timeout')
    expect(networkRefusalOf({ ...info, error: 'fetch failed' })?.refusal).toEqual({ status: 502, account: 'acct', code: null })
    expect(networkRefusalOf({ ...info, path: '/codex/responses' })).toBeNull()
  })
})

describe('a usage cap', () => {
  const fable = "You've reached your Fable limit. Switch to another model…"
  const cap = { message: fable, limit: { window: { model: 'Fable' } } } as const

  it('says whether another account has room, on the cap kinds alone', () => {
    expect(classifyFailure(ctx({ ...cap, roomElsewhere: () => true }))).toMatchObject({ kind: 'rate_limited', roomElsewhere: true })
    expect(classifyFailure(ctx({ ...cap, roomElsewhere: () => false }))).toMatchObject({ kind: 'rate_limited', roomElsewhere: false })
    // The cause says what the card can offer: another account while one has room, else another model.
    expect(classifyFailure(ctx({ ...cap, roomElsewhere: () => true })).cause).toContain('another account with room')
    expect(classifyFailure(ctx({ ...cap, roomElsewhere: () => false })).cause).toContain('no other account has room for this model; another model')
    expect(classifyFailure(ctx({ message: 'insufficient_quota', roomElsewhere: () => false })).cause).toContain('continue on another model')
    // No answer (no snapshot yet) leaves the field out.
    expect(classifyFailure(ctx({ ...cap, roomElsewhere: () => null }))).not.toHaveProperty('roomElsewhere')
    // Another kind never asks.
    const asked = vi.fn(() => true)
    expect(classifyFailure(ctx({ message: 'fetch failed', roomElsewhere: asked }))).not.toHaveProperty('roomElsewhere')
    expect(asked).not.toHaveBeenCalled()
  })

  it('names the account the provider refused over the one the row shows', () => {
    const failure = classifyFailure(ctx({ ...cap, account: 'discord@example.com', gateway: { status: 429, code: null, account: 'throwaway@example.com' } }))
    expect(failure.account).toBe('throwaway@example.com')
    expect(failure.summary).toContain('throwaway@example.com')
    expect(failure.summary).not.toContain('discord@example.com')
    // No refusal seen: the row's account.
    expect(classifyFailure(ctx({ ...cap, account: 'discord@example.com' })).account).toBe('discord@example.com')
  })
})

describe('context_thrash', () => {
  // Claude Code's line that ended five turns of NdDwla3D-WUO (seq 133).
  const CLI_LINE = 'Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row.'

  it("reads Claude Code's own guard, bare or as the turn it ended, ahead of turn_ended and unknown", () => {
    expect(failureKindOf(ctx({ message: CLI_LINE }))).toBe('context_thrash')
    expect(failureKindOf(ctx({ message: `turn ended: error_during_execution: ${CLI_LINE}` }))).toBe('context_thrash')
    expect(classifyFailure(ctx({ message: CLI_LINE }))).toMatchObject({
      kind: 'context_thrash',
      summary: 'The context window keeps filling up',
      cause: 'Claude Code stopped after the context refilled to its limit 3 times in a row.'
    })
  })

  it("reads the host's row with and without the first request", () => {
    expect(classifyFailure(ctx({ message: 'context thrash: 4 compactions in 6 min; first request 167k of 200k' }))).toMatchObject({
      kind: 'context_thrash',
      summary: 'The context window keeps filling up',
      cause: '4 compactions in 6 minutes; the first request held 167K of 200K.'
    })
    expect(classifyFailure(ctx({ provider: 'codex', model: 'gpt-6.1-sol', message: 'context thrash: 4 compactions in 1 min' })).cause).toBe('4 compactions in 1 minute.')
  })

  it('is a kind of the schema', () => {
    expect(FailureKindSchema.options).toContain('context_thrash')
  })
})

describe("an Antigravity request Google refused (400)", () => {
  const agy = (message: string) => ctx({ message, provider: 'antigravity', model: 'gemini-4-neon', account: null, accountKnown: null })
  it('is a turn Google ended: the fresh start says it goes on, a second refusal that it did not get past', () => {
    expect(classifyFailure(agy(AGY_FRESH_SESSION))).toMatchObject({
      kind: 'turn_ended',
      summary: 'Google refused the reply',
      cause: "Gemini's reply was cut off with a 400 while it wrote its tool calls; a fresh session from this thread's history goes on."
    })
    expect(classifyFailure(agy(`${AGY_REQUEST_REFUSED} (400): Request contains an invalid argument.`))).toMatchObject({
      kind: 'turn_ended',
      summary: 'Google refused the reply',
      cause: "Gemini's reply was cut off with a 400 while it wrote its tool calls; a fresh session from this thread's history did not get past it."
    })
  })
})

describe('context_overflow', () => {
  it("reads the API's too-long refusal from Claude Code and Codex, bare or as the turn it ended, in plain words", () => {
    for (const message of [
      'Prompt is too long: the conversation outgrew its context window',
      'turn ended: error_during_execution: Prompt is too long',
      "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying."
    ]) {
      expect(failureKindOf(ctx({ message })), message).toBe('context_overflow')
    }
    expect(classifyFailure(ctx({ message: 'Prompt is too long' }))).toMatchObject({
      kind: 'context_overflow',
      summary: 'The conversation outgrew its context window',
      cause: 'The next request was larger than the model accepts. Compacting the conversation makes room.'
    })
  })

  it("reads Gemini's too-long refusal on an Antigravity thread, so its card offers Compact and retry", () => {
    for (const message of [
      'INVALID_ARGUMENT (code 400): The input token count (1052113) exceeds the maximum number of tokens allowed (1048576).',
      'Error 400, Message: The input token count (1100000) exceeds the maximum number of tokens allowed (1048576)., Status: INVALID_ARGUMENT'
    ]) {
      expect(failureKindOf(ctx({ message, provider: 'antigravity', model: 'gemini-4-carbon', account: null, accountKnown: null })), message).toBe('context_overflow')
    }
    // Words about tokens that are no refusal of the window stay what they were.
    expect(failureKindOf(ctx({ message: 'the input token count was 1200' }))).not.toBe('context_overflow')
  })

  it('leaves the thrash guard its own kind', () => {
    expect(failureKindOf(ctx({ message: 'context thrash: 4 compactions in 6 min' }))).toBe('context_thrash')
  })
})

// Antigravity takes no gateway lane: its verdicts come from the words its driver's rows carry (drivers/antigravity.ts).
describe("antigravity's rows", () => {
  const agy = (over: Partial<FailureContext> = {}): FailureContext => ctx({ provider: 'antigravity', model: 'gemini-4-carbon', account: null, accountKnown: null, ...over })

  it('signed out: ACP -32000 "Authentication required", from the recorded 1.5.26 answers', () => {
    for (const message of [
      'Antigravity is not signed in on this computer: No browser is available here (this is a remote (SSH) session, so the browser\'s sign-in redirect can\'t reach this machine). Run `agy acp --login` in a terminal on this machine, then retry; or use a Gemini API key.',
      'Antigravity is not signed in on this computer: Authentication required',
      'Antigravity is not signed in on this computer: no Google account has a profile here',
      'Authentication required'
    ]) {
      expect(classifyFailure(agy({ message })), message).toMatchObject({ kind: 'oauth_expired', summary: 'Not signed in to Antigravity', account: null })
      // No program's name on screen: the summary and Sign in say the rest (Round 2, host words).
      expect(classifyFailure(agy({ message })).cause, message).toBe('No Google account is signed in for it on this computer.')
    }
    // The same words from another provider keep that provider's reading.
    expect(failureKindOf(ctx({ message: 'Authentication required' }))).toBe('unknown')
  })

  it('the 5-hour and the weekly limit, each with the reset time agy gave', () => {
    const five = classifyFailure(agy({ message: 'Antigravity: 5-hour usage limit reached (resets 2026-12-08T13:00:00.000Z)', limit: { window: '5h' } }))
    expect(five).toMatchObject({ kind: 'rate_limited', summary: 'The Google account hit its Antigravity 5-hour limit', limit: { window: '5h', resetsAt: Date.UTC(2026, 11, 8, 13) } })
    const weekly = classifyFailure(agy({ message: 'Antigravity: weekly usage limit reached (resets 2026-12-11T09:00:00.000Z)', limit: { window: 'weekly' }, account: 'spare@env_box' }))
    expect(weekly).toMatchObject({ kind: 'rate_limited', summary: 'spare@env_box hit its Antigravity weekly limit', limit: { window: 'weekly', resetsAt: Date.UTC(2026, 11, 11, 9) } })
    // No time from agy: the window alone, and no reset is made up.
    expect(classifyFailure(agy({ message: 'Antigravity: 5-hour usage limit reached', limit: { window: '5h' } })).limit).toEqual({ window: '5h', resetsAt: null })
    // The host's own books win once the account is on them.
    expect(classifyFailure(agy({ message: 'Antigravity: 5-hour usage limit reached (resets 2026-12-08T13:00:00.000Z)', limit: { window: '5h' }, opensAt: () => 42 })).limit?.resetsAt).toBe(42)
    // A reset in another provider's words is not read.
    expect(classifyFailure(ctx({ message: 'usage limit reached (resets 2026-12-08T13:00:00.000Z)', limit: { window: '5h' } })).limit?.resetsAt).toBeNull()
  })

  it('a 503 is a limit that lifts by itself, named as capacity', () => {
    const failure = classifyFailure(agy({ message: 'Google has no capacity for this model right now (503): No capacity available for model gemini-4-carbon on the server', limit: { window: 'transient' } }))
    expect(failure).toMatchObject({ kind: 'rate_limited', summary: 'Google has no capacity for gemini-4-carbon right now', limit: { window: 'transient', resetsAt: null } })
    expect(failure.cause).toBe("Google's servers are full for this model. Another model can take the thread.")
  })

  it('an agy whose protocol Docket does not know, and a model the account is not offered', () => {
    const protocol = classifyFailure(agy({ message: 'This agy (agy_acp_server_1.1.1) speaks an ACP protocol this Docket does not know: it answered protocol 2, and Docket knows 1. Update Docket, or install an agy it was proven with.' }))
    expect(protocol).toMatchObject({ kind: 'model_unavailable', summary: 'The installed agy speaks a protocol Docket does not know' })
    expect(classifyFailure(agy({ message: 'Antigravity model gemini-3.8-flash is not available for this Google account', model: 'gemini-3.8-flash' }))).toMatchObject({ kind: 'model_unavailable', summary: 'gemini-3.8-flash is not available on this host' })
  })

  it('a dead or silent agy is a crashed harness', () => {
    expect(failureKindOf(agy({ message: 'agy exited unexpectedly (2): panic: runtime error' }))).toBe('harness_crashed')
    expect(failureKindOf(agy({ message: 'Antigravity sent nothing for 15 minutes with a turn open: the harness was lost' }))).toBe('harness_crashed')
  })
})

// Council round 4 (O F3.1): the card's cause read "…no reason." for one kind and "…in a row" for another.
describe('every cause', () => {
  it('is a sentence that ends in a period, for every kind and its variants', () => {
    const messages = ['', 'context thrash: 4 compactions in 6 min; first request 167k of 200k', 'context thrash: 4 compactions in 1 min', 'Claude Code: context refilled', 'Credit balance is too low', 'error_max_turns', 'something odd', 'Google has no capacity for this model right now (503)', 'speaks an ACP protocol this Docket does not know']
    const causes = new Set<string>([fallbackFailure().cause])
    for (const kind of FailureKindSchema.options)
      for (const message of messages)
        for (const room of [true, false, null])
          for (const over of [{}, { provider: 'codex', model: 'gpt-6.1-sol' }, { account: 'work' }, { provider: 'antigravity', model: 'gemini-4-carbon' }] as Partial<FailureContext>[])
            causes.add(describeFailure(kind, ctx({ message, ...over }), room).cause)
    expect([...causes].filter((c) => !/[.?!]$/.test(c))).toEqual([])
  })
})

it('a quota stop with no window and no reset known still carries the limit the strip reads (R1-S11)', () => {
  const failure = classifyFailure(ctx({ message: 'Your credit balance is too low to access the Anthropic API.' }))
  expect(failure.kind).toBe('quota')
  expect(failure.limit).toEqual({ resetsAt: null })
})

describe('the window a Codex stop is filed under (GPT-6.3 Astra audit, G4)', () => {
  // The recorded refusal of 2026-12-11: Codex's words for a spent week, which the text rule can only read as 5h.
  const WORDS = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 14th, 2026 11:04 PM.'
  const codex = (over: Partial<FailureContext> = {}): FailureContext => ctx({ provider: 'codex', model: 'gpt-6.3-astra', account: 'the one Codex account', message: WORDS, ...over })

  it('the gateway\'s window from limit_window_minutes wins over the text\'s 5h', () => {
    const gateway = { status: 429, code: null, account: 'the one Codex account', limit: { window: 'weekly' as const } }
    const limit = stopLimitOf('codex', { window: '5h' }, gateway.limit)
    expect(limit).toEqual({ window: 'weekly' })
    const failure = classifyFailure(codex({ limit, gateway, opensAt: () => 1797307464_000 }))
    expect(failure).toMatchObject({ kind: 'rate_limited', summary: 'the one Codex account hit its weekly limit', limit: { window: 'weekly', resetsAt: 1797307464_000 } })
  })

  it('a model\'s own bucket from the gateway wins too, and reads as the model', () => {
    const limit = stopLimitOf('codex', { window: { model: 'gpt-6-3-astra' } }, { window: { model: 'gpt-6-3-astra:week' } })
    expect(limit).toEqual({ window: { model: 'gpt-6-3-astra:week' } })
    expect(classifyFailure(codex({ limit })).summary).toBe('the one Codex account hit its cap for GPT-6.3 Astra')
  })

  it('with no gateway window, or a transient one, the text stands; other providers keep their own words first', () => {
    expect(stopLimitOf('codex', { window: '5h' }, undefined)).toEqual({ window: '5h' })
    expect(stopLimitOf('codex', { window: '5h' }, { window: 'transient' })).toEqual({ window: '5h' })
    expect(stopLimitOf('codex', null, { window: 'weekly' })).toEqual({ window: 'weekly' })
    expect(stopLimitOf('claude', { window: { model: 'Fable' } }, { window: 'weekly' })).toEqual({ window: { model: 'Fable' } })
    expect(stopLimitOf('claude', { window: 'transient' }, { window: 'weekly' })).toEqual({ window: 'weekly' })
    expect(stopLimitOf('claude', null, undefined)).toBeNull()
  })
})

describe('entitlement is not quota: a Codex 400 that refuses the account the model', () => {
  const NOT_FOUND = 'unexpected status 400 Bad Request: {"error":{"message":"The model `gpt-6.3-astra` does not exist or you do not have access to it.","type":"invalid_request_error","code":"model_not_found"}}'
  // openai/codex #67287, while the rollout flapped.
  const DETAIL = "unexpected status 400 Bad Request: {\"detail\":\"The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.\"}"
  const codex = (over: Partial<FailureContext> = {}): FailureContext => ctx({ provider: 'codex', model: 'gpt-6.2-sol', account: 'a@x.com', message: NOT_FOUND, ...over })

  it('is a kind of its own, from the gateway\'s code or from Codex\'s words alone, and never a limit', () => {
    for (const code of ['model_not_found', 'model_not_in_accessible_catalog']) {
      expect(failureKindOf(codex({ message: 'turn failed', gateway: { status: 400, code, account: 'a@x.com' } }))).toBe('model_not_on_plan')
    }
    expect(failureKindOf(codex())).toBe('model_not_on_plan')
    expect(failureKindOf(codex({ message: DETAIL }))).toBe('model_not_on_plan')
    const failure = classifyFailure(codex({ roomElsewhere: () => true, opensAt: () => 5 }))
    // No window, no reset, no resume owed: the limits strip and the limit resumer never see it.
    expect(failure.limit).toBeUndefined()
    expect(failure.resume).toBeUndefined()
    expect(stopWhyOf(failure)).toBeNull()
    expect(failure.roomElsewhere).toBe(true)
  })

  it('names the model as he picks it, the account and its plan', () => {
    expect(describeFailure('model_not_on_plan', codex({ plan: () => 'Pro' }))).toEqual({
      summary: 'GPT-6.2 Sol is not open to a@x.com',
      cause: "OpenAI refused the model for the account's Pro plan: the plan lacks it, or the model has not reached the account yet. No usage was spent and nothing waits on a reset."
    })
    // A model the catalog does not list yet, an account and a plan the host does not know.
    expect(describeFailure('model_not_on_plan', codex({ model: 'gpt-6.3-astra', account: null }))).toEqual({
      summary: 'GPT-6.3 Astra is not open to this account',
      cause: "OpenAI refused the model for the account's plan: the plan lacks it, or the model has not reached the account yet. No usage was spent and nothing waits on a reset."
    })
    // The account the provider refused, when the gateway saw it.
    expect(classifyFailure(codex({ gateway: { status: 400, code: 'model_not_found', account: 'b@x.com' } })).account).toBe('b@x.com')
  })

  it('a model this host hides is still the host\'s own answer; another provider\'s 404 and a plain 400 are as before', () => {
    expect(failureKindOf(codex({ modelVisible: false }))).toBe('model_unavailable')
    expect(failureKindOf(ctx({ message: 'not_found_error: model: claude-x' }))).toBe('model_unavailable')
    expect(failureKindOf(codex({ message: 'turn failed', gateway: { status: 400, code: 'context_length_exceeded', account: 'a@x.com' } }))).toBe('unknown')
    expect(FailureKindSchema.options).toContain('model_not_on_plan')
  })
})

describe('a refusal\'s window is read from the reset it names (limits read right, 2026-12-19)', () => {
  // The 77 Codex stops of 2026-12-09 and 12-10, word for word: the text rule could only guess `5h`.
  const message = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 14th, 2026 11:04 PM.'
  const stoppedAt = new Date(2026, 11, 10, 18, 17).getTime()
  const reset = new Date(2026, 11, 14, 23, 4).getTime()
  const codex = (over: Partial<FailureContext> = {}): FailureContext =>
    ctx({ provider: 'codex', model: 'gpt-6.1-sol', account: null, accountKnown: null, message, limit: { window: '5h' }, now: stoppedAt, ...over })

  it('the recorded weekly refusal is filed as weekly, with the reset its words named', () => {
    const failure = classifyFailure(codex())
    expect(failure.kind).toBe('rate_limited')
    expect(failure.limit).toEqual({ window: 'weekly', resetsAt: reset })
    expect(failure.summary).toBe('OpenAI answered with a weekly limit')
    expect(stopWhyOf(failure)).toBe('limit')
  })

  it('the same words with a reset three hours off stay the 5-hour window', () => {
    const near = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at 9:17 PM.'
    const failure = classifyFailure(codex({ message: near }))
    expect(failure.limit).toEqual({ window: '5h', resetsAt: new Date(2026, 11, 10, 21, 17).getTime() })
    expect(failure.summary).toBe('OpenAI answered with a 5-hour limit')
  })

  it('the harness\'s own reset (Codex\'s snapshot) is read before its words, and the picture\'s time for every account wins for the board', () => {
    const snapshot = classifyFailure(codex({ limit: { window: '5h', resetsAt: stoppedAt + 6 * 3_600_000 } }))
    expect(snapshot.limit).toEqual({ window: 'weekly', resetsAt: stoppedAt + 6 * 3_600_000 })
    // When another account is back sooner, the board says that time; the window is still this refusal's.
    const sooner = classifyFailure(codex({ opensAt: () => stoppedAt + 3_600_000 }))
    expect(sooner.limit).toEqual({ window: 'weekly', resetsAt: stoppedAt + 3_600_000 })
  })

  it('a model\'s own cap, credits and a per-minute limiter keep their names whatever the reset', () => {
    expect(classifyFailure(codex({ limit: { window: { model: 'gpt-6-astra' } } })).limit?.window).toEqual({ model: 'gpt-6-astra' })
    expect(classifyFailure(codex({ limit: { window: 'credits' } })).kind).toBe('quota')
    expect(classifyFailure(codex({ limit: { window: 'transient' } })).limit?.window).toBe('transient')
  })

  it('stopLimitOf carries the harness\'s reset beside the gateway\'s window', () => {
    expect(stopLimitOf('codex', { window: '5h', resetsAt: 5 }, { window: 'weekly' })).toEqual({ window: 'weekly', resetsAt: 5 })
    expect(stopLimitOf('claude', { window: 'transient', resetsAt: 5 }, { window: '5h' })).toEqual({ window: '5h', resetsAt: 5 })
    expect(stopLimitOf('codex', { window: '5h' }, null)).toEqual({ window: '5h' })
  })

  it('Antigravity\'s one account, 2026-12-15: a reset 21 hours off is no 5-hour stop', () => {
    const agy = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 20h52m16s. (resets 2026-12-16T21:09:30.000Z)'
    const failure = classifyFailure(ctx({ provider: 'antigravity', model: 'gemini-4-neon', account: 'me@example.com', message: agy, limit: { window: '5h' }, now: Date.parse('2026-12-16T00:17:14Z') }))
    expect(failure.limit).toEqual({ window: 'weekly', resetsAt: Date.parse('2026-12-16T21:09:30.000Z') })
  })

  it('a Muse refusal whose words named no window but a reset days out waits as a limit, not as a cut turn', () => {
    const muse = 'API error 429 [request_id=d1bda2a7]: Subscription quota exhausted. Your usage window resets at 2026-11-23T00:00:00Z. (rate_limit_error)'
    const failure = classifyFailure(ctx({ provider: 'muse', model: 'muse-wonder-1.0', message: muse, now: Date.parse('2026-11-19T20:42:00Z') }))
    expect(failure.kind).toBe('rate_limited')
    expect(failure.limit).toEqual({ window: 'weekly', resetsAt: Date.parse('2026-11-23T00:00:00Z') })
    expect(stopWhyOf(failure)).toBe('limit')
  })
})

describe('an account Codex could not set up is no limit (2026-12-18)', () => {
  // The builders' error, word for word, with what the gateway had kept for the thread: a window the picture held
  // full on that account, noted as a 429 though no 429 came.
  const message = 'selected workspace missing from routing discovery'
  const phantom = { status: 429, code: null, account: 'two@example.com', limit: { window: 'weekly' as const } }
  const codex = (over: Partial<FailureContext> = {}): FailureContext =>
    ctx({ provider: 'codex', model: 'gpt-6.3-astra', account: 'two@example.com', message, ...over })

  it('is its own kind, with no limit and no reset, even when a limit is fresh for the thread', () => {
    const failure = classifyFailure(codex({ gateway: phantom, limit: { window: 'weekly' }, opensAt: () => 1797896838000, roomElsewhere: () => false }))
    expect(failure.kind).toBe('account_setup')
    expect(failure.limit).toBeUndefined()
    expect(failure.account).toBe('two@example.com')
    expect(failure.summary).toBe('Codex could not set up two@example.com')
    expect(failure.cause).toMatch(/^Not a usage limit: no usage was spent and nothing waits on a reset\./)
    expect(failure.cause).toMatch(/sign Codex in to two@example\.com here/)
    expect(failure.roomElsewhere).toBe(false)
  })

  it('says another account can take the thread when one has room', () => {
    const failure = classifyFailure(codex({ roomElsewhere: () => true }))
    expect(failure.roomElsewhere).toBe(true)
    expect(failure.cause).toMatch(/Another account with room can take the thread\.$/)
  })

  it('reads before the 401 rule too, and holds Codex\'s other setup words', () => {
    expect(failureKindOf(codex({ gateway: { status: 401, code: null, account: 'two@example.com' } }))).toBe('account_setup')
    for (const words of [
      'duplicate workspace in routing discovery',
      'workspace routing requires a ChatGPT account id',
      'workspace routing discovery missing backend origin',
      'workspace routing discovery has invalid account routing override',
      'The selected workspace is unavailable'
    ]) {
      const failure = classifyFailure(codex({ message: words }))
      expect(failure.kind, words).toBe('account_setup')
      expect(failure.cause, words).toMatch(/at chatgpt\.com/)
    }
  })

  it('the host owes it no resume of its own kind, and the check that got no answer is the network\'s', () => {
    expect(stopWhyOf(classifyFailure(codex()))).toBe('setup')
    // 2026-11-29, 22 rows: the check itself failed while OpenAI was unreachable.
    expect(failureKindOf(codex({ message: 'workspace routing discovery failed' }))).toBe('network')
    expect(failureKindOf(codex({ message: 'workspace routing discovery timed out' }))).toBe('network')
    // A lapsed sign-in at the check stays a sign-in.
    expect(failureKindOf(codex({ message: 'workspace routing discovery unauthorized (401)' }))).toBe('oauth_expired')
    // The words are Codex's alone: another harness saying them is not judged by this rule.
    expect(failureKindOf(ctx({ message }))).not.toBe('account_setup')
  })
})

describe('a refusal is noted only when the provider sent one (2026-12-18)', () => {
  it('a 429 the account answered a moment ago is a refusal; a window core read from its cache before sending is not', () => {
    const seen = new Map([[refusalKey('codex', 'full@example.com'), 1_000]])
    expect(providerRefused(seen, 'codex', 'full@example.com', 2_000)).toBe(true)
    expect(providerRefused(seen, 'codex', 'open@example.com', 2_000)).toBe(false)
    expect(providerRefused(seen, 'codex', 'full@example.com', 1_000 + REFUSAL_SEEN_MS)).toBe(false)
    expect(providerRefused(seen, 'codex', null, 2_000)).toBe(false)
  })
})
