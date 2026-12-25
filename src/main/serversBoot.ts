import { app } from 'electron'
import { dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { CODE_DIR, MANIFEST_FILE, brokenEntry, manifestRefusal, parseBase, parseManifest, releaseOf, BASE_FILE } from './codeChoice'

/**
 * Docket's program started as its Servers service (docs/agents/servers.md "The process"; server/servers/launch.ts
 * starts it). Part of boot.ts, so it imports nothing index.ts does: the names below are written in
 * src/shared/servers/service.ts and server/servers/launch.ts, and serversBoot.test.ts holds them equal.
 *
 * It opens no window, takes no lock, moves no data and keeps a Chromium profile of its own beside the service's
 * folder. It is Docket's own program, and not a plain Node, so that the Keychain and DPAPI open for it quietly.
 */
export const FLAG = '--docket-servers'
export const DIR_ENV = 'DOCKET_SERVERS_DIR'
export const TREE_ENV = 'DOCKET_SERVERS_TREE'
export const FILE = 'main/serversServiceProcess.js'

/**
 * The service's file: the staged code-only tree's when Docket ran from one, else the bundle's. Only a tree that
 * boot.ts itself would run, by its base, its release and the hash of every entry: a command line cannot make Docket's
 * signed program run a file of its own choosing.
 */
export function serviceFile(o: { bundleRoot: string; dir: string; tree?: string }): string {
  const bundle = join(o.bundleRoot, 'out', ...FILE.split('/'))
  if (!o.tree || !/^[0-9a-f]{40}$/.test(o.tree)) return bundle
  const read = (path: string): unknown => {
    try {
      return JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      return null
    }
  }
  const version = String((read(join(o.bundleRoot, 'package.json')) as { version?: unknown } | null)?.version ?? '')
  const tree = join(dirname(o.dir), CODE_DIR, o.tree)
  const manifest = parseManifest(read(join(tree, MANIFEST_FILE)))
  if (!manifest || manifest.commit !== o.tree || !manifest.entries[FILE]) return bundle
  if (manifestRefusal(manifest, { version, release: releaseOf(version), base: parseBase(read(join(o.bundleRoot, 'out', BASE_FILE))) })) return bundle
  return brokenEntry(join(tree, 'out'), manifest) ? bundle : join(tree, 'out', ...FILE.split('/'))
}

/** True when this process is the service: it runs that and nothing else. */
export function serversService(): boolean {
  if (!process.argv.includes(FLAG)) return false
  const dir = process.env[DIR_ENV]
  if (!dir) {
    console.error(`[servers] ${DIR_ENV} names no folder`)
    app.exit(2)
    return true
  }
  app.setPath('userData', join(dir, 'profile'))
  app.disableHardwareAcceleration()
  if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
  app.on('window-all-closed', () => {})
  const file = serviceFile({ bundleRoot: app.getAppPath(), dir, tree: process.env[TREE_ENV] })
  // its sealed keys open only once Electron is ready
  void app.whenReady().then(() => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require(file)
    } catch (err) {
      console.error('[servers] the service did not start', err)
      app.exit(1)
    }
  })
  return true
}
