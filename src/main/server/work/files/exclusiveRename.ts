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
/**
 * His Undo's rename, bound (`renameBound`): the folders opened as directory handles, the return folder's identity read
 * on its handle, the thing's identity and its version (`size:changed:`, as Node's listing says it: verbs.ts
 * `boundThing`) read through the source folder's handle (/proc/self/fd), and renameat2 made relative to those handles at
 * once, never replacing. POSIX renames no thing by its own handle, so what is left is the instant between the thing's
 * check and the rename, inside this one process. A change of capitals alone (`case`) is refused here: renameat2 that
 * never replaces cannot make it, and a plain rename onto the same file changes nothing.
 */
export const LINUX_BOUND_SCRIPT =
  'use Fcntl; use Time::HiRes (); my ($nr, $fd, $fn, $td, $tn, $thing, $into, $version, $case) = @ARGV; ' +
  'if ($case eq "case") { print "case"; exit } ' +
  'sysopen(my $f, $fd, O_RDONLY | O_DIRECTORY) or do { print "gone"; exit }; ' +
  'sysopen(my $t, $td, O_RDONLY | O_DIRECTORY) or do { print "into"; exit }; ' +
  'my @ts = stat($t); if ($into ne "" && "$ts[0]:$ts[1]" ne $into) { print "into"; exit } ' +
  'my $at = "/proc/self/fd/" . fileno($f) . "/" . $fn; my @s = lstat($at); if (!@s) { print "gone"; exit } ' +
  'if ($thing ne "" && "$s[0]:$s[1]" ne $thing) { print "thing"; exit } ' +
  'if ($version ne "") { my @h = Time::HiRes::lstat($at); if (!@h || sprintf("%d:%d:", $h[7], int($h[9] * 1000 + 0.5)) ne $version) { print "thing"; exit } } ' +
  'print(syscall($nr + 0, fileno($f), $fn, fileno($t), $tn, 1) == 0 ? "ok" : 0 + $!)'
/**
 * macOS: the identities and the thing's version read by path in the same process just before renamex_np (no rename by
 * a folder's handle here). A change of capitals alone (`case`) is the same thing under both names on a disk that reads
 * names case-blind: made only when the new spelling names that very thing, by a rename that may replace (none other
 * can change capitals), and done only when the folder then lists the new spelling and not the old.
 */
export const MAC_BOUND_SCRIPT =
  "ObjC.import('Foundation'); ObjC.bindFunction('renamex_np', ['int', ['char *', 'char *', 'unsigned int']]); " +
  "function attrs(p) { var a = $.NSFileManager.defaultManager.attributesOfItemAtPathError($(p), null); return a.isNil() ? null : a } " +
  "function idOf(p) { var a = attrs(p); if (!a) return null; return ObjC.unwrap(a.objectForKey('NSFileSystemNumber')) + ':' + ObjC.unwrap(a.objectForKey('NSFileSystemFileNumber')) } " +
  "function versionOf(p) { var a = attrs(p); if (!a) return null; return ObjC.unwrap(a.objectForKey('NSFileSize')) + ':' + Math.round(a.objectForKey('NSFileModificationDate').timeIntervalSince1970 * 1000) + ':' } " +
  "function dirOf(p) { return p.slice(0, p.lastIndexOf('/')) || '/' } " +
  "function baseOf(p) { return p.slice(p.lastIndexOf('/') + 1).normalize('NFC') } " +
  "function run(argv) { var from = argv[0], to = argv[1], thing = argv[2], into = argv[3], version = argv[4], kase = argv[5] === 'case'; " +
  "if (into && idOf(dirOf(to)) !== into) return 'into'; var got = idOf(from); if (got === null) return 'gone'; if (thing && got !== thing) return 'thing'; " +
  "if (version && versionOf(from) !== version) return 'thing'; " +
  "if (!kase) return $.renamex_np(from, to, 4) === 0 ? 'ok' : 'no'; " +
  "if (idOf(to) !== got) return 'no'; if ($.renamex_np(from, to, 0) !== 0) return 'no'; " +
  "var names = ObjC.deepUnwrap($.NSFileManager.defaultManager.contentsOfDirectoryAtPathError($(dirOf(to)), null)) || []; names = names.map(function (n) { return n.normalize('NFC') }); " +
  "return names.indexOf(baseOf(to)) >= 0 && names.indexOf(baseOf(from)) < 0 ? 'ok' : 'no' }"
export const WIN_HELPER_CS = `using System;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
static class Rename {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool MoveFileExW(string from, string to, int flags);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  struct Info { public uint attrs; public long created, accessed, written; public uint serial, sizeHigh, sizeLow, links, indexHigh, indexLow; }
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetFileInformationByHandle(SafeFileHandle h, out Info info);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetFileInformationByHandle(SafeFileHandle h, int infoClass, IntPtr info, uint size);
  // Node's identity of a thing on Windows: the volume's serial and the file index, as \`dev:ino\` (files/verbs.ts idOf).
  static string IdOf(SafeFileHandle h) {
    Info i;
    if (!GetFileInformationByHandle(h, out i)) return null;
    return i.serial.ToString() + ":" + (((ulong)i.indexHigh << 32) | i.indexLow).ToString();
  }
  static SafeFileHandle Open(string path, uint access, uint share) { return CreateFileW(path, access, share, IntPtr.Zero, 3, 0x02000000 | 0x00200000, IntPtr.Zero); }
  // The thing open on h to the full path to, through that handle, never over anything.
  static bool RenameOn(SafeFileHandle h, string to) {
    var chars = Encoding.Unicode.GetBytes(to);
    var lengthAt = IntPtr.Size * 2;
    var size = Math.Max(lengthAt + 4 + chars.Length + 2, IntPtr.Size * 3 + chars.Length);
    var buf = Marshal.AllocHGlobal(size);
    try {
      for (var i = 0; i < size; i++) Marshal.WriteByte(buf, i, 0);
      Marshal.WriteInt32(buf, lengthAt, chars.Length);
      Marshal.Copy(chars, 0, IntPtr.Add(buf, lengthAt + 4), chars.Length);
      return SetFileInformationByHandle(h, 3, buf, (uint)size);
    } finally { Marshal.FreeHGlobal(buf); }
  }
  // A file's version as Node's listing says it (\`size:changed:\`, the time in whole milliseconds, half up).
  static string VersionOf(SafeFileHandle h) {
    Info i;
    if (!GetFileInformationByHandle(h, out i)) return null;
    var t = i.written - 116444736000000000L;
    var ms = t / 10000 + (t % 10000 >= 5000 ? 1 : 0);
    return ((((ulong)i.sizeHigh) << 32) | i.sizeLow).ToString() + ":" + ms.ToString() + ":";
  }
  // His Undo's rename, bound: the return folder held with no delete sharing and checked on its handle, the thing opened
  // and checked on its own, its identity and its version, and the rename made through that handle (a change of
  // capitals alone too: the same thing under its new spelling).
  static int Bound(string from, string to, string thing, string into, string version) {
    using (var dir = Open(to.Substring(0, to.LastIndexOf('\\\\')), 0x81, 3)) {
      if (dir.IsInvalid || (into != "-" && IdOf(dir) != into)) { Console.Write("into"); return 0; }
      using (var h = Open(from, 0x10000 | 0x80, 7)) {
        if (h.IsInvalid) { var e = Marshal.GetLastWin32Error(); if (e == 2 || e == 3) { Console.Write("gone"); return 0; } return Math.Max(1, e); }
        if (thing != "-" && IdOf(h) != thing) { Console.Write("thing"); return 0; }
        if (version != "-" && VersionOf(h) != version) { Console.Write("thing"); return 0; }
        if (RenameOn(h, to)) { Console.Write("ok"); return 0; }
        return Math.Max(1, Marshal.GetLastWin32Error());
      }
    }
  }
  static int Main(string[] args) {
    if (args.Length == 6 && args[0] == "bound") return Bound(args[1], args[2], args[3], args[4], args[5]);
    if (args.Length == 2 && args[0] == "id") { using (var h = Open(args[1], 0x80, 7)) { if (h.IsInvalid) return 2; Console.Write(IdOf(h)); return 0; } }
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

/** What a bound rename did: renamed; refused for the thing (its identity or version) or the return folder not being the one named; the thing gone; the name taken; a change of capitals this computer cannot make bound; or it could not be made bound here. */
export type BoundOutcome = 'ok' | 'thing' | 'into' | 'gone' | 'taken' | 'case' | 'cannot'
/**
 * What a bound rename holds its thing and return folder to: their identities (`dev:ino`), and the thing's version from
 * the change (`size:changed:`, a file's alone: Sol R7-S1), any absent; `case`: the new name differs from the old by
 * capitals alone, the same thing on this disk (Sol R7-S2).
 */
export type RenameBinding = { thing?: string; into?: string; version?: string; case?: boolean }

/**
 * His Undo's one-step rename, bound to what it names (Sol R6-S2): the process that renames checks the thing's and the
 * return folder's identity and renames at once, never replacing, so a folder swapped in at that name is never the one
 * renamed. Linux holds both folders as handles and renames relative to them (`LINUX_BOUND_SCRIPT`); Windows checks
 * both on handles and renames through the thing's; macOS checks by path in the same process. `cannot`: no such call
 * here, and his Undo keeps the thing where it is.
 */
export async function renameBound(from: string, to: string, bound: RenameBinding, deps: ExclusiveRenameDeps = {}): Promise<BoundOutcome> {
  const platform = deps.platform ?? process.platform
  const run = deps.run ?? runTool
  const said = (out: string): BoundOutcome => {
    const word = out.trim()
    if (word === 'ok' || word === 'thing' || word === 'into' || word === 'gone' || word === 'case') return word
    return word === '17' || word === '39' || word === '183' || word === '80' ? 'taken' : 'cannot'
  }
  try {
    if (platform === 'linux') {
      const nr = RENAMEAT2[deps.arch ?? process.arch]
      if (!nr) return 'cannot'
      const cut = (p: string): [string, string] => [p.slice(0, p.lastIndexOf('/')) || '/', p.slice(p.lastIndexOf('/') + 1)]
      const [fd, fn] = cut(from)
      const [td, tn] = cut(to)
      return said((await run('perl', ['-e', LINUX_BOUND_SCRIPT, String(nr), fd, fn, td, tn, bound.thing ?? '', bound.into ?? '', bound.version ?? '', bound.case ? 'case' : ''])).stdout)
    }
    if (platform === 'darwin') return said((await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_BOUND_SCRIPT, from, to, bound.thing ?? '', bound.into ?? '', bound.version ?? '', bound.case ? 'case' : ''])).stdout)
    if (platform === 'win32') {
      const out = await run(await (deps.winExe ?? windowsHelper)(), ['bound', win32.toNamespacedPath(from), win32.toNamespacedPath(to), bound.thing ?? '-', bound.into ?? '-', bound.version ?? '-'])
      return out.code === 0 ? said(out.stdout) : said(String(out.code))
    }
  } catch {
    // The tool is missing or would not start: nothing was renamed by it.
  }
  return 'cannot'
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
