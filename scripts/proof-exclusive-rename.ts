import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renameExclusive } from '../src/main/server/work/files/exclusiveRename'

/**
 * The no-card move's one step, proven in a real sync folder (docs/agents/work-files.md "Agents"):
 *
 *   bun scripts/proof-exclusive-rename.ts <a folder inside a OneDrive or Teams sync folder>
 *
 * On Windows it runs MoveFileExW with no flags through the helper csc compiles; on macOS renamex_np(RENAME_EXCL)
 * through osascript; on Linux renameat2(RENAME_NOREPLACE) through perl. In a fresh folder of its own under the one
 * named it makes a file and a folder, then checks that each moves under a new name and into a subfolder as itself
 * (the same file id), that a taken name refuses (a file, a folder, an empty folder), and that nothing is replaced. It
 * waits 20 s after each move so the sync client sees it, and reads the folder again. It removes its folder at the
 * end; pass --keep to leave it for a look in the web library. Exit 0 and "PASS" when every check held.
 */
const [at] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const keep = process.argv.includes('--keep')
if (!at || !existsSync(at)) {
  console.error('usage: bun scripts/proof-exclusive-rename.ts <folder in a sync folder> [--keep]')
  process.exit(2)
}
const dir = join(at, `tc-rename-proof-${Date.now()}`)
const fails: string[] = []
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) fails.push(what)
}
const id = (p: string): bigint => statSync(p, { bigint: true }).ino
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, Number(process.env.SETTLE_MS ?? 20_000)))

mkdirSync(join(dir, 'Into'), { recursive: true })
writeFileSync(join(dir, 'a.txt'), 'A')
mkdirSync(join(dir, 'Old'))
writeFileSync(join(dir, 'Old', 'in.txt'), 'in')
writeFileSync(join(dir, 'taken.txt'), 'other')
mkdirSync(join(dir, 'Empty'))
await settle()

const file = id(join(dir, 'a.txt'))
const folder = id(join(dir, 'Old'))
check(await renameExclusive(join(dir, 'a.txt'), join(dir, 'b.txt')), 'a file renames')
check(await renameExclusive(join(dir, 'Old'), join(dir, '2025')), 'a folder renames')
await settle()
check(id(join(dir, 'b.txt')) === file && id(join(dir, '2025')) === folder, 'each is itself under its new name')
check(await renameExclusive(join(dir, 'b.txt'), join(dir, 'Into', 'b.txt')), 'a file moves into a subfolder')
check(await renameExclusive(join(dir, '2025'), join(dir, 'Into', '2025')), 'a folder moves into a subfolder')
await settle()
check(id(join(dir, 'Into', 'b.txt')) === file && id(join(dir, 'Into', '2025')) === folder, 'each is itself where it went')
check(readFileSync(join(dir, 'Into', '2025', 'in.txt'), 'utf8') === 'in', 'the folder kept what it held')

check(!(await renameExclusive(join(dir, 'Into', 'b.txt'), join(dir, 'taken.txt'))), 'a taken file name refuses')
check(!(await renameExclusive(join(dir, 'Into', '2025'), join(dir, 'Empty'))), 'an empty folder by that name refuses')
check(!(await renameExclusive(join(dir, 'Into', '2025'), join(dir, 'taken.txt'))), 'a file by that name refuses a folder')
await settle()
check(readFileSync(join(dir, 'taken.txt'), 'utf8') === 'other' && readdirSync(join(dir, 'Empty')).length === 0, 'nothing was replaced')
check(readdirSync(dir).sort().join(',') === ['Empty', 'Into', 'taken.txt'].sort().join(','), 'no second name and no copy left anywhere')

if (!keep) rmSync(dir, { recursive: true, force: true })
console.log(fails.length ? `FAIL: ${fails.length}` : 'PASS')
process.exit(fails.length ? 1 : 0)
