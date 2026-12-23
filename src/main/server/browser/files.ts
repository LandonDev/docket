import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, sep } from 'node:path'

/**
 * Files across the browser's fence (docs/agents/browser.md "Files"). A download lands in the thread's own downloads
 * folder under a safe name and a size cap, and is never opened by the app. An upload leaves this computer for a site,
 * so its path must be a real file inside a folder the thread already works in (its workspace, its attachments, its own
 * downloads), with no link leading out, and never a file that holds a credential.
 */

export const FILE_LIMITS = {
  /** one download, at most */
  downloadBytes: 200 * 1024 * 1024,
  /** a thread's downloads kept on a page's list, and all of them together */
  downloadsPerThread: 50,
  downloadBytesPerThread: 500 * 1024 * 1024,
  uploadBytes: 100 * 1024 * 1024,
  uploadFiles: 10
} as const

/** Files an agent harness loads from a folder as its instructions. */
const INSTRUCTIONS = /^(?:claude[^/]*\.md|agents?(?:\.override)?\.md|gemini\.md|codex\.md|conventions\.md|skill\.md|copilot-instructions\.md|mcp\.json|cursorrules|windsurfrules|clinerules)$/i

/** A download's name as it is saved: the page chose it, so no folder, no leading dot, no control character, 120 characters. */
export function safeName(name: string): string {
  const base = basename(name.replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    // a trailing dot or space is dropped by some file systems, so `CLAUDE.md.` would land as `CLAUDE.md`
    .replace(/[.\s]+$/, '')
  if (!base) return 'download'
  // a name an agent's harness reads as instructions is never saved under that name
  if (INSTRUCTIONS.test(base)) return safeName(`download-${base}`)
  if (base.length <= 120) return base
  const dot = base.lastIndexOf('.')
  const ext = dot > 0 && base.length - dot <= 12 ? base.slice(dot) : ''
  return `${base.slice(0, 120 - ext.length)}${ext}`
}

/** A name no earlier download of the folder has: `report.csv`, `report-2.csv`. */
export function freeName(name: string, taken: (name: string) => boolean): string {
  if (!taken(name)) return name
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let n = 2; n < 1_000; n++) if (!taken(`${stem}-${n}${ext}`)) return `${stem}-${n}${ext}`
  return `${stem}-${Date.now()}${ext}`
}

/** Files that hold a key or a sign-in, whatever folder they sit in: never sent to a site by a thread. */
const SECRET_NAME = /^(?:\.envrc|\.env(?:\..*)?|cookies(?:-journal)?|login data(?:-journal)?|web data|.*-(?:wal|shm|journal)|id_[a-z0-9]+_sk(?:\.pub)?|\.npmrc|\.netrc|\.pypirc|\.pgpass|\.htpasswd|\.git-credentials|\.claude\.json|\.terraformrc|\.?credentials(?:\.json)?|auth\.json|kubeconfig|service-account.*\.json|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|.*\.(?:pem|key|p12|pfx|keychain|keychain-db|kdbx|sqlite|sqlite3|db))$/i
const SECRET_FOLDER = /(?:^|[\\/])(?:\.git|\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.config[\\/](?:op|gh|gcloud))(?:[\\/]|$)/i

const inside = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)

/**
 * The files an upload step may send, each by its real path, or why not. Every path is absolute, a regular file, and
 * after every link is followed still inside one of the thread's folders.
 */
export async function vetUpload(paths: readonly string[], roots: readonly string[]): Promise<{ files: string[] } | string> {
  if (!paths.length) return 'upload needs `paths`'
  if (paths.length > FILE_LIMITS.uploadFiles) return `at most ${FILE_LIMITS.uploadFiles} files a step`
  const real: string[] = []
  for (const root of roots) {
    const r = await realpath(root).catch(() => null)
    if (r) real.push(r)
  }
  const files: string[] = []
  for (const path of paths) {
    if (!isAbsolute(path)) return `${path}: give the whole path`
    const at = await realpath(path).catch(() => null)
    if (!at) return `${path}: no such file`
    if (!real.some((root) => inside(at, root))) return `${path}: only a file inside this thread's own folders can be uploaded`
    if (SECRET_NAME.test(basename(at)) || SECRET_FOLDER.test(at)) return `${path}: a file that holds a key or a sign-in is never uploaded`
    const info = await stat(at).catch(() => null)
    if (!info?.isFile()) return `${path}: not a file`
    // a hard link is the same file as another name, perhaps outside these folders: its path proves nothing
    if (info.nlink > 1) return `${path}: a file with another name elsewhere (a hard link) is never uploaded`
    if (info.size > FILE_LIMITS.uploadBytes) return `${path}: larger than ${FILE_LIMITS.uploadBytes / 1024 / 1024} MB`
    files.push(at)
  }
  return { files }
}

/** What a file holds, as he was shown it: a held upload is bound to it. */
export const digestOf = (path: string): Promise<string> =>
  new Promise((done, fail) => {
    const h = createHash('sha256')
    createReadStream(path).on('error', fail).on('data', (d) => h.update(d)).on('end', () => done(h.digest('hex')))
  })

export const sizeWords = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
