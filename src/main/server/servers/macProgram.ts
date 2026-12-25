import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * The program of a Mac's Servers service: Docket's own, copied into `program/` of the service's folder.
 *
 * macOS knows a running app by its program file. A service run straight out of Docket.app is Docket to it, so once he
 * quits, Finder, the Dock and `open` hand him that process and start nothing. A copy is another file. Docket's
 * Info.plist stands beside it as it was signed: the Keychain opens an item to Docket's signature alone, and the
 * signature covers that file. All the rest is linked. The folder is not named `.app`, or macOS would list a second Docket.
 */
export const PROGRAM_DIR = 'program'
/** A copy finds no graphics library and needs none: it runs with no GPU and no network process. */
export const PROGRAM_ARGS = ['--in-process-gpu', '--disable-gpu', '--enable-features=NetworkServiceInProcess2']

const COPIED = ['Info.plist', '_CodeSignature/CodeResources']
const LINKED = ['Frameworks', 'Resources']

/** Whether `program` is an app's, and so has to be copied. */
export const inApp = (program: string): boolean => /\.app\/Contents\/MacOS\/[^/]+$/.test(program)

/** Makes the copy anew and answers its program: a full update brings another. The files of a service that still runs stay with it. */
export function copyProgram(dir: string, program: string): string {
  const from = dirname(dirname(program))
  const to = join(dir, PROGRAM_DIR, 'Contents')
  const name = basename(program)
  // written new and moved into place: macOS ends a process whose program file is written over
  const put = (path: string, mode: number): void => {
    const at = join(to, path)
    mkdirSync(dirname(at), { recursive: true, mode: 0o700 })
    writeFileSync(`${at}.new`, readFileSync(join(from, path)), { mode })
    renameSync(`${at}.new`, at)
  }
  put(join('MacOS', name), 0o700)
  for (const path of COPIED) put(path, 0o600)
  for (const path of LINKED) {
    const at = join(to, path)
    if (lstatSync(at, { throwIfNoEntry: false })) rmSync(at, { recursive: true })
    symlinkSync(join(from, path), at)
  }
  return join(to, 'MacOS', name)
}
