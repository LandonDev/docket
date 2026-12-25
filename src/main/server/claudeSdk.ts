import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { forModel } from '@shared/toolAnswer'

/**
 * The Claude Agent SDK, loaded at its first use and never at boot: sdk.mjs is 1.6 MB that main parsed in about 100 ms
 * before the first window, for a box or a desktop that may start no Claude thread for minutes. Every value of the SDK
 * main uses comes through here; elsewhere it is `import type` only (scripts/mainEntryGraph.test.ts keeps it out of the
 * boot graph). `tool` is pure and copied, so the tool lists build with nothing loaded; a server (`createSdkMcpServer`)
 * and a query need the module, which a Claude start awaits first (`loadClaudeSdk`) and the builders then read sync.
 */
export type ClaudeSdk = typeof Sdk

let loading: Promise<ClaudeSdk> | null = null
let loaded: ClaudeSdk | null = null

/**
 * The SDK, imported once: every caller shares the one load, and a failed one is tried again at the next call.
 * On Linux a `query()` given no path to the CLI reads `process.report.getReport()` to learn the C library, on the main
 * thread. The host names the path (drivers/binaries.ts `bundledClaudeExe`), so no query asks; where it can't (musl, no
 * glibc package), the report waits for every worker thread and looks up the name behind every open socket. The switch
 * leaves the lookups out; it stays on, since each such query asks again. (@types/node 22 does not know it, hence the assign.)
 */
export function loadClaudeSdk(): Promise<ClaudeSdk> {
  if (process.report) Object.assign(process.report, { excludeNetwork: true })
  loading ??= import('@anthropic-ai/claude-agent-sdk').then(
    (sdk) => (loaded = sdk),
    (err: unknown) => {
      loading = null
      throw err
    }
  )
  return loading
}

/** The SDK a Claude start loaded; throws before `loadClaudeSdk` has resolved, so a builder run too early says so. */
export function claudeSdk(): ClaudeSdk {
  if (!loaded) throw new Error('The Claude Agent SDK is not loaded yet: await loadClaudeSdk() first')
  return loaded
}

/**
 * An in-process MCP server; the SDK must be loaded (`loadClaudeSdk`). Every tool's answer goes out as words that say
 * everything (@shared/toolAnswer): Claude Code shows the model an answer's data in place of its words. A tool
 * registered later on a live server wraps its own (addons/exposure.ts).
 */
export const createSdkMcpServer: ClaudeSdk['createSdkMcpServer'] = (options) =>
  claudeSdk().createSdkMcpServer({
    ...options,
    ...(options.tools ? { tools: options.tools.map((t): typeof t => ({ ...t, handler: async (args, extra) => forModel(await t.handler(args, extra)) })) } : {})
  })

/** The SDK's `tool`, which builds a plain definition and loads nothing (claudeSdk.test.ts holds it to the SDK's own). */
export const tool: ClaudeSdk['tool'] = (name, description, inputSchema, handler, extras) => {
  const meta: Record<string, unknown> = {}
  if (extras?.searchHint) meta['anthropic/searchHint'] = extras.searchHint
  if (extras?.alwaysLoad) meta['anthropic/alwaysLoad'] = true
  return { name, description, inputSchema, handler, annotations: extras?.annotations, _meta: Object.keys(meta).length > 0 ? meta : undefined }
}
