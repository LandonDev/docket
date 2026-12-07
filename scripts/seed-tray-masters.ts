/**
 * Seed an isolated userData with two masters for the menu bar item's proof
 * (docs/agents/menu-bar-masters.md, scripts/lib/trayMastersSeed.ts), so a
 * dev or preview instance on it shows the item's two groups without running
 * a model:
 *
 *   bun run script:seed-tray-masters -- --user-data /private/tmp/d5-tray/data --reset
 *
 * The folder must be under a temp dir: `--reset` deletes it whole.
 */
import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { TRAY_SEED, seedTrayMasters } from './lib/trayMastersSeed'

const args = process.argv.slice(2)
const at = args.indexOf('--user-data')
const userData = at >= 0 && args[at + 1] ? resolve(args[at + 1]) : ''
// `--reset` deletes the folder: only one whose parent really is a temp dir (links followed) is ever taken.
const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return ''
  }
}
const parent = userData ? real(dirname(userData)) : ''
const roots = [tmpdir(), '/tmp'].map(real).filter((root) => root.length > 1)
const scratch = !!parent && roots.some((root) => parent === root || parent.startsWith(`${root}/`))
if (!scratch) {
  console.error(`refusing to seed "${userData}": pass --user-data <a folder in an existing temp dir, such as /tmp/x>, never a real app's data`)
  process.exit(1)
}
if (args.includes('--reset')) rmSync(userData, { recursive: true, force: true })
mkdirSync(userData, { recursive: true })
const dbPath = join(userData, 'temp-code.db')
if (existsSync(dbPath)) {
  console.error(`${dbPath} exists; pass --reset to start over`)
  process.exit(1)
}
seedTrayMasters(dbPath, userData)
console.log(`seeded ${dbPath}: masters ${TRAY_SEED.needs.id} (needs him) and ${TRAY_SEED.works.id} (at work)`)
