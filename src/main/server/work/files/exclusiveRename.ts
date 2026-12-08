import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { rename as fsRename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { compileCs, defaultCsc } from '../../procTree'

/**
 * One rename that never replaces, made by the disk in one step: the name moves, or nothing changes. A move with no
 * card must keep the thing itself and leave no moment with two names (docs/agents/work-files.md "Agents"), and Node
 * has no such call, so each platform makes the system's own once, through a tool every such computer has:
 *
 * - Linux: `renameat2(RENAME_NOREPLACE)`, by perl's `syscall` (the number by architecture; another architecture
 *   cannot, and keeps the press).
 * - macOS: `renamex_np(RENAME_EXCL)`, by osascript's JavaScript bridge (`ObjC.bindFunction`).
 * - Windows: `MoveFileExW` with no flags (no replace, no copy), by a few lines of C# compiled once with the csc.exe
 *   every Windows carries, as the job helper is (procTree.ts).
 *
 * Never a look at the name and then a rename: the one call itself refuses a taken name, a folder included, an empty
 * one too (a plain rename would replace that). What it answers is only whether the call said done; the caller reads
 * the disk to say why it did not.
 */

export interface ExclusiveRenameDeps {
  platform?: NodeJS.Platform
  arch?: string
  /** Runs a tool; resolves its exit code and output, rejects when it could not start. */
  run?: (file: string, args: string[]) => Promise<{ code: number; stdout: string }>
  /** The Windows helper's path, compiled when missing. */
  winExe?: () => Promise<string>
}

/** renameat2's number by Node's architecture name; flags 1 is RENAME_NOREPLACE, -100 AT_FDCWD. */
export const RENAMEAT2: Readonly<Record<string, number>> = { x64: 316, arm64: 276 }
export const LINUX_SCRIPT = 'syscall($ARGV[0] + 0, -100, $ARGV[1], -100, $ARGV[2], 1) == 0 ? print("ok") : print(0 + $!)'
/** RENAME_EXCL is 0x4 in <stdio.h>. */
export const MAC_SCRIPT = "ObjC.bindFunction('renamex_np', ['int', ['char *', 'char *', 'unsigned int']]); function run(argv) { return $.renamex_np(argv[0], argv[1], 4) === 0 ? 'ok' : 'no' }"
export const WIN_HELPER_CS = `using System;
using System.Runtime.InteropServices;
static class Rename {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool MoveFileExW(string from, string to, int flags);
  static int Main(string[] args) {
    if (args.Length != 2) return 87;
    if (MoveFileExW(args[0], args[1], 0)) { Console.Write("ok"); return 0; }
    return Math.Max(1, Marshal.GetLastWin32Error());
  }
}
`

const runTool = (file: string, args: string[]): Promise<{ code: number; stdout: string }> =>
  new Promise((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout: 30_000 }, (err, stdout) => {
      const code = (err as { code?: unknown } | null)?.code
      if (err && typeof code !== 'number') return reject(err)
      resolve({ code: typeof code === 'number' ? code : 0, stdout: String(stdout) })
    })
  )

let winExe: Promise<string> | null = null
/** The Windows helper, compiled into the temp dir once per source. */
function windowsHelper(): Promise<string> {
  winExe ??= (async () => {
    const exe = join(tmpdir(), `tempcode-rename-${createHash('sha256').update(WIN_HELPER_CS).digest('hex').slice(0, 12)}.exe`)
    if (existsSync(exe)) return exe
    const part = `${exe}.${process.pid}.tmp.exe`
    try {
      await compileCs(defaultCsc(), WIN_HELPER_CS, part)
      await fsRename(part, exe).catch((e) => {
        // Another instance compiled the same helper first.
        if (!existsSync(exe)) throw e
      })
    } finally {
      await rm(part, { force: true })
    }
    return exe
  })().catch((e) => {
    winExe = null
    throw e
  })
  return winExe
}

/** Whether `from` now bears the name `to`, by the system's own one-step rename that never replaces. False: the call refused, or could not be made here. */
export async function renameExclusive(from: string, to: string, deps: ExclusiveRenameDeps = {}): Promise<boolean> {
  const platform = deps.platform ?? process.platform
  const run = deps.run ?? runTool
  try {
    if (platform === 'linux') {
      const nr = RENAMEAT2[deps.arch ?? process.arch]
      if (!nr) return false
      return (await run('perl', ['-e', LINUX_SCRIPT, String(nr), from, to])).stdout.trim() === 'ok'
    }
    if (platform === 'darwin') return (await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT, from, to])).stdout.trim() === 'ok'
    if (platform === 'win32') {
      // The long-path form (`\\?\C:\…`): MoveFileExW refuses a plain path of 260 characters or more in a helper with no
      // long-path manifest, which Node's own calls never did (Opus R2-O1).
      const out = await run(await (deps.winExe ?? windowsHelper)(), [win32.toNamespacedPath(from), win32.toNamespacedPath(to)])
      return out.code === 0 && out.stdout.trim() === 'ok'
    }
  } catch {
    // The tool is missing or would not start: nothing was renamed by it.
  }
  return false
}
