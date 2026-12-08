/**
 * The fence scripts/lib/noHarness.ts puts on node:child_process: a provider CLI's start runs a stand-in that exits
 * 127, is logged and kept in `refusedClis`; a bare `--version` or `--help` still runs (Settings' installed rows
 * read them, and they exit at once with nothing loaded). Imports nothing of the server, so it can be a test
 * server's first import and a plain node child can load it (cliFence.test.ts).
 */
import cp from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { promisify } from 'node:util'

const PROVIDER_CLI = /(^|[/\\])(claude|codex|muse|cursor-agent|opencode|grok|omp|pi|fx|agy|antigravity)(\.exe|\.cmd)?$/
/** The Agent SDK's own CLI, run as `node <path>/cli.js` when no standalone `claude` is installed. */
const SDK_CLI = /claude-(agent-sdk|code)[/\\]cli\.js$/

/** Whether a child is a provider CLI the fence refuses: anything of theirs but a bare `--version` or `--help`. */
export function isProviderCli(file: unknown, args: readonly unknown[] = []): boolean {
  if (typeof file !== 'string') return false
  if (args.some((a) => typeof a === 'string' && SDK_CLI.test(a))) return true
  if (!PROVIDER_CLI.test(file)) return false
  return !(args.length === 1 && (args[0] === '--version' || args[0] === '--help'))
}

export type RefusedCli = { file: string; args: string[]; at: number }
export const refusedClis: RefusedCli[] = []

type Fn = (...a: unknown[]) => unknown
const STAND_IN: [string, string[]] = [process.execPath, ['-e', 'process.exit(127)']]

/** Patches the module's start functions (and execFile's and exec's promisified forms) so a provider CLI never starts. */
export function fenceProviderClis(mod: typeof cp = cp, log: (line: string) => void = (l) => console.error(l)): RefusedCli[] {
  const m = mod as unknown as Record<string, Fn>
  /** The call to make in place of `call`: the same one, or the stand-in with the caller's options. */
  const checked = (key: string, call: unknown[]): unknown[] => {
    const shell = key === 'exec' || key === 'execSync'
    const words = shell ? String(call[0]).trim().split(/\s+/) : []
    const file = shell ? words[0] : call[0]
    const args = shell ? words.slice(1) : Array.isArray(call[1]) ? (call[1] as unknown[]) : []
    if (!isProviderCli(file, args)) return call
    const shown = args.map(String)
    refusedClis.push({ file: String(file), args: shown, at: Date.now() })
    log(`[no-harness] refused ${String(file)} ${shown.slice(0, 4).join(' ')}`)
    if (shell) return [`"${STAND_IN[0]}" -e "process.exit(127)"`, ...call.slice(1)]
    return [STAND_IN[0], STAND_IN[1], ...(Array.isArray(call[1]) ? call.slice(2) : call.slice(1))]
  }
  for (const key of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']) {
    const real = m[key]!
    const fenced: Fn = function (this: unknown, ...call: unknown[]) {
      return real.apply(this, checked(key, call))
    }
    const custom = (real as unknown as Record<symbol, Fn | undefined>)[promisify.custom]
    if (custom) Object.defineProperty(fenced, promisify.custom, { value: (...call: unknown[]) => custom(...checked(key, call)) })
    m[key] = fenced
  }
  if (mod === cp) syncBuiltinESMExports()
  return refusedClis
}
