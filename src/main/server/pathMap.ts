import { isAbsolute, join, normalize, posix } from 'node:path'

/**
 * Mac paths → box paths, shared by the history importer (historyImport.ts,
 * which the box runs straight from a checkout with node, so: node builtins
 * only and no repo imports here) and the harness config sync
 * (remote/harnessSync.ts), which rewrites the paths inside the text files
 * it lands. The shipped map is scripts/box/history-map.json.
 */

export interface HistoryMapping {
  /** Workspace roots that exist (or will) on the destination: source path → destination path. */
  roots: Record<string, string>
  /** Fallbacks for paths outside a mapped root (app worktrees, the home dir), longest match wins. */
  prefixes: Record<string, string>
}

export const stripSlash = (path: string): string => normalize(path).replace(/\/+$/, '') || '/'

/** A Windows drive path, `C:\Users\name` or `c:/x`. */
export const windowsPath = (path: string): boolean => /^[A-Za-z]:[\\/]/.test(path)

/**
 * A path as the maps spell it on every host: a POSIX path normalized as POSIX
 * (a Windows host's own normalize would turn its slashes), a Windows path with
 * `/` between its parts and its drive upper case (`C:/Users/name`, the one
 * spelling JSON, TOML, Node and Git Bash all read). No separator at the end.
 */
export function pathKey(path: string): string {
  if (!windowsPath(path)) return posix.normalize(path).replace(/\/+$/, '') || '/'
  const p = posix.normalize(path.replace(/\\/g, '/'))
  const out = p.length > 3 ? p.replace(/\/+$/, '') : p
  return out[0]!.toUpperCase() + out.slice(1)
}

export function parseMapping(raw: string): HistoryMapping {
  const parsed = JSON.parse(raw) as Partial<HistoryMapping>
  const clean = (table: unknown): Record<string, string> => {
    const out: Record<string, string> = {}
    if (table && typeof table === 'object') {
      for (const [from, to] of Object.entries(table as Record<string, unknown>)) {
        if (typeof to !== 'string' || !isAbsolute(from) || !isAbsolute(to)) throw new Error(`mapping: ${from} → ${String(to)} must be two absolute paths`)
        out[pathKey(from)] = pathKey(to)
      }
    }
    return out
  }
  return { roots: clean(parsed.roots), prefixes: clean(parsed.prefixes) }
}

export interface Remapper {
  /** True when the path is a mapped workspace root. */
  isRoot(path: string): boolean
  /** The path on the destination: by root, else by the longest prefix, else unchanged. */
  path(path: string): string
  /** Every mapped path inside a text rewritten the same way (roots first, then prefixes, longest first). */
  text(text: string): string
}

const byLength = (table: Record<string, string>): [string, string][] =>
  Object.entries(table)
    .map(([from, to]): [string, string] => [pathKey(from), pathKey(to)])
    .sort((a, b) => b[0].length - a[0].length)

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A separator of a Windows path in a text: `\\` (inside JSON or TOML), `\` or `/`. */
const WIN_SEP = String.raw`(?:\\\\|\\|/)`
/** One more part of a Windows path after a mapped source, up to a quote, a space or a separator. */
const WIN_TAIL = String.raw`(?:${WIN_SEP}[^\s"'\`<>|*?:\\/]+)*`
const anyCase = (s: string): string => [...s].map((c) => (c.toLowerCase() !== c.toUpperCase() ? `[${c.toLowerCase()}${c.toUpperCase()}]` : escapeRe(c))).join('')

/**
 * A Windows source (`C:/Users/name`, as pathKey spells it) as it may be written
 * in a text: any case, any of the three separators, and the parts that follow it.
 */
const windowsSource = (from: string): string => `${anyCase(from.slice(0, 2))}${WIN_SEP}${from.slice(3).split('/').map(anyCase).join(WIN_SEP)}${WIN_TAIL}`

export function remapper(mapping: HistoryMapping): Remapper {
  const roots = byLength(mapping.roots)
  const prefixes = byLength(mapping.prefixes)
  const under = (path: string, from: string): boolean =>
    path === from || path.startsWith(from === '/' ? '/' : from + '/')
  const apply = (path: string, table: [string, string][]): string | null => {
    for (const [from, to] of table) if (under(path, from)) return join(to, path.slice(from.length))
    return null
  }
  // In a text, a source path counts only on a path boundary on both sides:
  // `/Users/landonx` and `/opt/Users/landon` are left alone. The longest
  // source that matches wins (a root over a prefix of the same spelling).
  // A Windows source is matched in any case and spelling of its separators, with
  // the parts after it, which land with `/` between them (pathKey's spelling).
  const ordered = [...roots, ...prefixes].filter(([from]) => from !== '/' && !/^[A-Z]:\/?$/.test(from))
  const target = new Map<string, string>()
  for (const [from, to] of ordered) if (!target.has(from)) target.set(from, to)
  const sources = [...target.keys()].sort((a, b) => b.length - a.length)
  const windows = sources.filter(windowsPath)
  const fromWindows = (m: string): string => {
    const spelled = m.replace(/\\\\|\\/g, '/')
    const lower = spelled.toLowerCase()
    for (const from of windows) {
      const f = from.toLowerCase()
      if (lower === f || lower.startsWith(f + '/')) return target.get(from)! + spelled.slice(from.length)
    }
    return m
  }
  const re =
    sources.length > 0
      ? new RegExp(`(?<![A-Za-z0-9_.-])(${sources.map((s) => (windowsPath(s) ? windowsSource(s) : escapeRe(s))).join('|')})(?![A-Za-z0-9_.-])`, 'g')
      : null
  return {
    isRoot: (path) => roots.some(([from]) => from === stripSlash(path)),
    path: (path) => {
      if (!isAbsolute(path)) return path
      const clean = stripSlash(path)
      return apply(clean, roots) ?? apply(clean, prefixes) ?? path
    },
    text: (text) => (re ? text.replace(re, (m) => target.get(m) ?? fromWindows(m)) : text)
  }
}
