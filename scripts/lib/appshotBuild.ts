import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Compiles the Appshots native helper into resources/ (which rides every
 * update path). Skipped when the binary is newer than the source; a missing
 * or failing swiftc only warns: the feature disables itself at run time.
 * The main build starts it (electron.vite.config.ts), and so does a build
 * that keeps main (scripts/build-changed.ts).
 */
export function buildAppshotHelper(root: string, exec: typeof execFileSync = execFileSync): 'built' | 'current' | 'failed' {
  const src = join(root, 'resources/native/appshot-helper.swift')
  const bin = join(root, 'resources/native/appshot-helper')
  const mtime = (p: string): number => {
    try {
      return statSync(p).mtimeMs
    } catch {
      return 0
    }
  }
  if (mtime(bin) >= mtime(src)) return 'current'
  try {
    exec('swiftc', ['-O', src, '-o', bin], { stdio: 'inherit' })
    return 'built'
  } catch {
    console.warn('[appshot-helper] swiftc failed or missing — Appshots will be disabled')
    return 'failed'
  }
}
