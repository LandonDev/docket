import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLAUDE_ROUTE_ENV } from './claudeWarm'

/**
 * Where the CLI reads its managed (policy) settings: the one file, and the `managed-settings.d` drop-ins beside it.
 * They rank above `--settings`, so Docket's route pin (claudeWarm.ts `pinClaudeRoute`) cannot beat them.
 */
export function managedSettingsDir(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode'
  if (platform === 'win32') return 'C:\\Program Files\\ClaudeCode'
  return '/etc/claude-code'
}

/** The managed files that exist, each with its parsed settings (an unreadable or broken one is skipped). */
function managedFiles(dir: string): { path: string; settings: Record<string, unknown> }[] {
  const drop = join(dir, 'managed-settings.d')
  let drops: string[] = []
  try {
    drops = readdirSync(drop).filter((f) => f.endsWith('.json')).sort().map((f) => join(drop, f))
  } catch {
    // no drop-ins
  }
  return [join(dir, 'managed-settings.json'), ...drops].flatMap((path) => {
    try {
      const settings = JSON.parse(readFileSync(path, 'utf8')) as unknown
      return settings && typeof settings === 'object' ? [{ path, settings: settings as Record<string, unknown> }] : []
    } catch {
      return []
    }
  })
}

/**
 * The Doctor's line on the Claude Code row when this computer's managed settings move a thread off its route: an
 * `env` key of the route (a base URL, a key, a provider switch) or an `apiKeyHelper`. Undefined when none does.
 */
export function managedRouteNote(dir = managedSettingsDir()): string | undefined {
  const keys = new Set<string>()
  let where: string | undefined
  for (const { path, settings } of managedFiles(dir)) {
    const env = (settings.env ?? {}) as Record<string, unknown>
    const found = [...CLAUDE_ROUTE_ENV.filter((k) => typeof env[k] === 'string' && env[k] !== ''), ...(settings.apiKeyHelper ? ['apiKeyHelper'] : [])]
    for (const k of found) keys.add(k)
    if (found.length) where ??= path
  }
  if (!where) return undefined
  return `This computer's managed Claude Code settings (${where}) set ${[...keys].join(', ')}, which outrank Docket: Claude threads here leave their route and spend as those settings say.`
}
