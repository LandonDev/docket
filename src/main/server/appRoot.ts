import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/**
 * The app's root: the folder that holds its package.json, found by walking up
 * from where this code runs. The build splits the main bundle into chunks
 * (out/main/index.js, out/main/chunks/*.js), so a path counted up from
 * `__dirname` depends on which file the code landed in; the walk does not. It
 * is the checkout in a dev tree, the build's folder on the box, app.asar in
 * the packaged app. An ES module bundle has no `__dirname` (the iOS client
 * tests' server): the walk starts at the working directory there.
 */
export function appRoot(start: string = typeof __dirname === 'string' ? __dirname : process.cwd(), exists: (path: string) => boolean = existsSync): string {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    if (exists(join(dir, 'package.json'))) return dir
    // nothing above holds one: as before, two up from out/main
    if (dirname(dir) === dir) return resolve(start, '..', '..')
  }
}

/**
 * A built file under `out/`: `outFile('main', 'gateway.js')`,
 * `outFile('preload', 'capture.js')`, `outFile('renderer')`. Named from the
 * root, never counted up from `__dirname`, which is out/main in index.js but
 * out/main/chunks in a lazy chunk (codePaths.test.ts holds src/main to it).
 * Under a code-only update it is the staged tree's own `out/`.
 */
export const outFile = (...parts: string[]): string => join(appRoot(), 'out', ...parts)

/**
 * A file the bundle ships beside `out/`, by its real path. Under a code-only
 * update (docs/agents/code-only-updates.md) `appRoot()` is the staged tree's
 * folder and `resources/` there is a link to the bundle's: a program started
 * from here (tc-computer, the appshot helper) is named by the bundle's own
 * path, the one its signature and its privacy grants were given under. A
 * file that is not there yet keeps the plain path. In a packed app (Windows
 * ships app.asar) it is the file's copy in app.asar.unpacked.
 */
export function bundleFile(...parts: string[]): string {
  const path = unpacked(join(appRoot(), ...parts))
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * A packed app's path as the operating system sees it. Windows ships the app
 * as app.asar (build/electron-builder.win.yml): Electron reads inside it for
 * require, fs, a worker or a utility process, but a program the OS starts
 * (claude.exe, tc-computer.exe, node running the app bridge or vtsls) needs
 * a real file, and the build leaves those beside it in app.asar.unpacked.
 * Any other path, the Mac's and a dev tree's, comes back as it was.
 */
export const unpacked = (path: string): string => path.replace(/([\\/])app\.asar(?=[\\/])/, '$1app.asar.unpacked')
