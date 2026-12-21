import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileBudgeted as execFileP } from './spawnBudget'
import type { WorkspaceIcon } from '@shared/domain'


type GitHost = WorkspaceIcon['host']

/** Icon files worth showing, best first — big app icons before 16px .ico. */
const CANDIDATES = [
  'apple-touch-icon.png',
  'public/apple-touch-icon.png',
  'resources/icon.png',
  'build/icon.png',
  'public/logo.svg',
  'public/logo.png',
  'logo.svg',
  'logo.png',
  'public/favicon.svg',
  'favicon.svg',
  'public/favicon.png',
  'favicon.png',
  'app/favicon.ico',
  'src/app/favicon.ico',
  'public/favicon.ico',
  'static/favicon.ico',
  'favicon.ico'
]

const MIME: Record<string, string> = {
  png: 'image/png',
  svg: 'image/svg+xml',
  ico: 'image/x-icon'
}

const cache = new Map<string, Promise<WorkspaceIcon>>()

/** Maximum time a first `workspace.icon` call waits on an external GitHub avatar fetch before returning `{ dataUrl: null, host }` while finishing in the background. */
const AVATAR_WAIT_MS = 400

export function workspaceIcon(dir: string): Promise<WorkspaceIcon> {
  let hit = cache.get(dir)
  if (!hit) {
    hit = resolve(dir).catch(() => ({ dataUrl: null, host: null }))
    cache.set(dir, hit)
  }
  return hit
}

/** Tests: clear cached workspace icons. */
export function resetWorkspaceIconCache(): void {
  cache.clear()
}

async function resolve(dir: string): Promise<WorkspaceIcon> {
  const [local, { host, owner }] = await Promise.all([localIcon(dir), originHost(dir)])
  if (local) return { dataUrl: local, host }
  if (host === 'github' && owner) {
    const avatarPromise = fetchAvatar(`https://github.com/${owner}.png?size=128`)
    let settled = false
    const avatar = await Promise.race([
      avatarPromise.then((v) => {
        settled = true
        return v
      }),
      new Promise<null>((r) => setTimeout(() => r(null), AVATAR_WAIT_MS))
    ])
    if (avatar) return { dataUrl: avatar, host }
    if (!settled) {
      // Warm the cache when GitHub eventually answers so subsequent callers get the avatar without waiting.
      void avatarPromise.then((late) => {
        if (late) cache.set(dir, Promise.resolve({ dataUrl: late, host }))
      })
    }
  }
  return { dataUrl: null, host }
}

async function localIcon(dir: string): Promise<string | null> {
  const checks = await Promise.all(
    CANDIDATES.map(async (rel) => {
      const path = join(dir, rel)
      try {
        const s = await stat(path)
        if (!s.isFile() || s.size === 0 || s.size > 1024 * 1024) return null
        return { rel, path }
      } catch {
        return null
      }
    })
  )
  const hit = checks.find((c): c is { rel: string; path: string } => c !== null)
  if (!hit) return null
  try {
    const ext = hit.rel.split('.').pop() as string
    const buf = await readFile(hit.path)
    return `data:${MIME[ext]};base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}

export function parseOriginUrl(url: string): { host: GitHost | null; owner: string | null } {
  const trimmed = url.trim()
  const host = trimmed.includes('github.com')
    ? 'github'
    : trimmed.includes('gitlab')
      ? 'gitlab'
      : trimmed.includes('bitbucket')
        ? 'bitbucket'
        : null
  // git@github.com:owner/repo.git | https://github.com/owner/repo.git
  const owner = /github\.com[:/]([^/]+)\//.exec(trimmed)?.[1] ?? null
  return { host, owner }
}

export function extractOriginFromGitConfig(config: string): string | null {
  let inOrigin = false
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    if (line.startsWith('[')) {
      inOrigin = /^\[remote\s+"origin"\]$/i.test(line)
      continue
    }
    if (inOrigin) {
      const m = /^url\s*=\s*(.+)$/.exec(line)
      if (m) return m[1]!.trim()
    }
  }
  return null
}

async function originHost(dir: string): Promise<{ host: GitHost | null; owner: string | null }> {
  // Fast path: read `.git/config` directly without spawning a `git` child process.
  try {
    const config = await readFile(join(dir, '.git', 'config'), 'utf8')
    const url = extractOriginFromGitConfig(config)
    if (url) return parseOriginUrl(url)
    return { host: null, owner: null }
  } catch {
    // `.git` may be a worktree gitfile or missing — fall back to `git remote get-url origin`.
  }
  try {
    const { stdout } = await execFileP('git', ['-C', dir, 'remote', 'get-url', 'origin'])
    return parseOriginUrl(stdout)
  } catch {
    return { host: null, owner: null }
  }
}

async function fetchAvatar(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'follow' })
    if (!res.ok) return null
    const type = res.headers.get('content-type') ?? 'image/png'
    if (!type.startsWith('image/')) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length === 0 || buf.length > 1024 * 1024) return null
    return `data:${type};base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}
