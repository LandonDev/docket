import { readFileSync } from 'node:fs'
import { applyProbedCatalog, PROBED_PROVIDERS, type ProviderId } from '@shared/catalog'
import { probeCatalog as probeAntigravity } from './harness/antigravityCatalog'
import { probeCatalog as probeFx } from './harness/fxCatalog'
import { probeCatalog as probeGrok } from './harness/grokCatalog'
import { probeCatalog as probeMuse } from './harness/museCatalog'
import { probeCatalog as probeOpenCode } from './harness/opencodeCatalog'
import { probeCatalog as probePi } from './harness/piCatalog'

/**
 * The ported harnesses and Antigravity have no static model list: each
 * driver asks its CLI. Probed once per boot (in the background) and again on
 * `catalog.get {refresh: true}`; a provider that is not installed keeps
 * an empty list.
 */
const PROBES: Partial<Record<ProviderId, () => Promise<unknown>>> = {
  grok: probeGrok,
  opencode: probeOpenCode,
  pi: () => probePi('pi'),
  omp: () => probePi('omp'),
  fx: probeFx,
  muse: () => probeMuse(),
  antigravity: () => probeAntigravity()
}

/**
 * Proof seam: `TEMP_CODE_PROBED_CATALOG=<file>` on an isolated instance (one
 * with TEMP_CODE_USER_DATA) answers the providers the file names
 * (`{ "muse": { "models": [...], "defaultModel": "..." } }`) in place of
 * their CLIs, so a two-host proof can give one host rows the other lacks
 * (scripts/e2e-rules-sync.ts).
 */
export function seamedProbes(env: NodeJS.ProcessEnv = process.env): Partial<Record<ProviderId, unknown>> | null {
  const path = env.TEMP_CODE_PROBED_CATALOG
  if (!path || !env.TEMP_CODE_USER_DATA) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Partial<Record<ProviderId, unknown>>
  } catch (err) {
    console.error(`[catalog] TEMP_CODE_PROBED_CATALOG unreadable: ${err instanceof Error ? err.message : err}`)
    return null
  }
}

/**
 * `TEMP_CODE_NO_PROVIDER_CLI=1`: a test host that starts no provider CLI to learn a catalog (the iOS proof's
 * test server, scripts/lib/noHarness.ts). The probed providers keep empty lists and codex its cached tiers;
 * each probe here, and codex's tier probe, boots the CLI's agent with every MCP server of its config.
 */
export const providerCliOff = (env: NodeJS.ProcessEnv = process.env): boolean => env.TEMP_CODE_NO_PROVIDER_CLI === '1'

let inflight: Promise<void> | null = null
let probedOnce = false

export function probeCatalogs(refresh = false): Promise<void> {
  if (providerCliOff()) return Promise.resolve()
  if (inflight) return inflight
  if (probedOnce && !refresh) return Promise.resolve()
  const seam = seamedProbes()
  inflight = Promise.all(
    PROBED_PROVIDERS.map(async (id) => {
      try {
        const probe = seam?.[id] ? async () => seam[id] : PROBES[id]
        if (!probe) return
        const probed = (await probe()) as Parameters<typeof applyProbedCatalog>[1]
        applyProbedCatalog(id as ProviderId, probed)
      } catch (err) {
        console.error(`[catalog] ${id} probe failed:`, err instanceof Error ? err.message : err)
      }
    })
  )
    .then(() => undefined)
    .finally(() => {
      probedOnce = true
      inflight = null
    })
  return inflight
}

/** One provider's probe again, alone: Antigravity's after a Google account signs in (antigravitySignIn.ts). */
export async function probeCatalogOf(id: ProviderId): Promise<void> {
  const probe = PROBES[id]
  if (providerCliOff() || !probe) return
  try {
    applyProbedCatalog(id, (await probe()) as Parameters<typeof applyProbedCatalog>[1])
  } catch (err) {
    console.error(`[catalog] ${id} probe failed:`, err instanceof Error ? err.message : err)
  }
}
