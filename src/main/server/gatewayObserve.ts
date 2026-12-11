import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { accounts, classify429, codexEntitlementCode, codexSnapshotPlan, limitLabel, codexSnapshotToWindows, parseUnifiedHeaders, pinnedProfile, scopedCapOf, serviceIdOf, type ForwardHooks, type ServiceId } from 'aliax-core'
import { shortHash, type NetworkInfo, type RoutingHooks } from './gatewayCore'
import type { HeadroomStore } from './headroom'

/**
 * What the gateway learns from traffic it forwards: Claude's unified headers
 * move the answering account's 5h, Weekly and (for a model with a scoped
 * cap, the 7d_oi header) Fable windows on every answer, and every 429 and
 * 529 goes to a log (status, account, model, limit headers, body, the
 * replay attempt when core says; never credentials) so the failover
 * classifier can be built from real refusals, as does a Codex 400 that
 * refuses the account the model (entitlement, which is no limit: nothing
 * here charges a window for it); a fetch that got no answer
 * at all is a `network` record there too (the path, the account hashed,
 * the error), so a silent provider shows up where the throttles do. Every
 * answer with an account also goes to the headroom store (headroom.ts):
 * the per-request limit headers, the request rate and any 429 or 529.
 */
let observed: (() => void) | null = null

export function observeHooks({ logDir, onObserved, headroom }: { logDir: string; onObserved?: () => void; headroom?: Pick<HeadroomStore, 'observe'> }): ForwardHooks & Pick<RoutingHooks, 'onNetwork'> {
  observed = onObserved ?? null
  return {
    onNetwork: (info) => logNetwork(logDir, info),
    onResponse: (info) => {
      const { service, path, status, headers, body, account, model } = info
      if (status === 429 || status === 529 || codexEntitlementCode(status, body)) logLimit(logDir, { service, path, status, headers, body, account, model, attempt: attemptOf(info) })
      // The scope's service when the answer came from a Meta key on a claude or codex lane.
      const serviceId = (info as { serviceId?: ServiceId | null }).serviceId ?? serviceIdOf(service)
      if (headroom && serviceId && account) headroom.observe({ service: serviceId, account, model, status, headers, ...(status === 429 ? { quotaWindow: limitLabel(serviceId, classify429(serviceId === 'meta' ? 'meta' : service, headers, body ?? '', model).window) } : {}) })
      if (service !== 'claude' || serviceId === 'meta') return
      const limits = parseUnifiedHeaders(headers, scopedCapOf('claude-code', model))
      if (!limits || !account || limits.windows.length === 0) return
      if (accounts.observeWindows('claude-code', account, limits.windows)) onObserved?.()
    }
  }
}

/**
 * Codex's windows come from its app-server: it pushes `account/rateLimits/updated`
 * (one bucket) and answers `account/rateLimits/read` (every bucket). The codex
 * driver hands either here whole, with the account its process spends from;
 * without one they describe the pin. Core reads the payload by its `limitId`:
 * only the `codex` bucket is the account's `5h` and `week`, and a model's own
 * bucket lands under labels of its own, so a 6.3-only update never moves the
 * account's bars. The account's own bucket also names its plan.
 */
export function observeCodexSnapshot(snapshot: unknown, account: string | null = null): void {
  const name = account ?? pinnedProfile('codex')
  if (!name) return
  const windows = codexSnapshotToWindows(snapshot)
  const moved = windows.length > 0 && !!accounts.observeWindows('codex', name, windows)
  // The payload's `planType` is the live word on the account's plan: it wins over the id_token's claim, which can
  // be weeks stale (a "lapsed" Pro on an account upgraded an hour ago).
  const plan = !!accounts.observeCodexPlan(name, codexSnapshotPlan(snapshot))
  if (moved || plan) observed?.()
}

const KEPT_HEADERS = new Set(['retry-after', 'request-id', 'content-type'])
/** Codex's limit headers: the bucket that refused (`x-codex-active-limit`), its credits and reason, and each bucket's
 *  own windows and name (`x-<limit id>-primary-used-percent`, `-limit-name`). Never a header that names an account. */
const CODEX_LIMIT_HEADER = /^x-codex-(?!.*(?:account|token|session|auth))|^x-[a-z0-9-]+-(?:(?:primary|secondary)-(?:used-percent|window-minutes|reset-at|reset-after-seconds)|limit-name)$/

/** The replay attempt a hook answer carries once core says it; absent until then. */
function attemptOf(info: unknown): number | undefined {
  const attempt = (info as { attempt?: unknown }).attempt
  return typeof attempt === 'number' ? attempt : undefined
}

function logLimit(
  dir: string,
  info: { service: string; path: string; status: number; headers: Headers; body?: string; account: string | null; model: string | null; attempt?: number }
): void {
  const headers: Record<string, string> = {}
  info.headers.forEach((value, key) => {
    if (key.startsWith('anthropic-ratelimit') || key.startsWith('x-ratelimit') || KEPT_HEADERS.has(key) || CODEX_LIMIT_HEADER.test(key)) headers[key] = value
  })
  const line = {
    ts: Date.now(),
    service: info.service,
    path: info.path,
    status: info.status,
    account: info.account,
    model: info.model,
    ...(info.attempt !== undefined ? { attempt: info.attempt } : {}),
    headers,
    body: info.body?.slice(0, 4000)
  }
  appendRecord(dir, line, `a ${info.status}`)
}

/** No upstream answer: the request's path, its account hashed, the fetch error. */
function logNetwork(dir: string, info: NetworkInfo): void {
  appendRecord(dir, { ts: Date.now(), kind: 'network', service: info.service, path: info.path, account: info.account ? shortHash(info.account) : null, error: info.error.slice(0, 500) }, 'a network failure')
}

function appendRecord(dir: string, line: Record<string, unknown>, what: string): void {
  try {
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, 'gateway-limits.jsonl'), JSON.stringify(line) + '\n')
  } catch (e) {
    console.warn(`[gateway] could not log ${what}:`, (e as Error).message)
  }
}
