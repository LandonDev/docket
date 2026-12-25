import { plainDetail, ServersError } from '@shared/servers/words'
import { posixWord } from '../engine/quote'
import type { ServerConnection } from '../parts'
import { SWAP } from './swap'

/**
 * A login's list of keys on a server (docs/agents/servers.md "2. Keys"): one public line added at the end, or taken
 * out. The script goes to the server on stdin, so no shell there (fish, csh, cmd) reads more than two plain words,
 * and it answers with one line, `docket:<word>`.
 *
 * Adding never rewrites the file and changes no mode of what stands there. Taking a line out, and giving one other
 * limits, writes the list anew (swap.ts), and loses no line that someone else adds meanwhile.
 */
const LINE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) ([A-Za-z0-9+/]+={0,2}) ([A-Za-z0-9._@-]+)$/

/** The only words that go into a script: a line of any other form is refused, not quoted. */
export function partsOf(publicKey: string): { line: string; body: string } {
  const m = LINE.exec(publicKey)
  if (!m) throw new ServersError('bad-request', { detail: 'that is not a public key' })
  return { line: publicKey, body: m[2] }
}
/** What a line may be used for, before the key on it: `from="…",command="…"`. One line, for a second would be a key of its own. */
function withLimits(publicKey: string, limits?: string): { line: string; body: string } {
  const { line, body } = partsOf(publicKey)
  // eslint-disable-next-line no-control-regex
  if (limits !== undefined && !/^[^\u0000-\u001f\u007f]+$/.test(limits)) throw new ServersError('bad-request', { detail: 'those limits are not one line' })
  return { line: limits ? `${limits} ${line}` : line, body }
}
/** A command as a list of keys holds it: only a quote is marked, and a backslash means itself. */
export const quotedLimit = (name: 'from' | 'command', value: string): string => `${name}="${value.replace(/"/g, '\\"')}"`

const SH_HEAD = `LC_ALL=C; export LC_ALL
say() { printf 'docket:%s\\n' "$1"; exit 0; }
case "$(uname -s 2>/dev/null)" in MINGW*|MSYS*|CYGWIN*) say windows ;; esac
[ -n "$HOME" ] && [ -d "$HOME" ] || say 'fail this login has no home folder'
umask 077
d=$HOME/.ssh
f=$d/authorized_keys
listed() { sed '/^[[:space:]]*#/d' "$f" 2>/dev/null | grep -qF -e "$body"; }
`

export const addScript = (publicKey: string, limits?: string): string => {
  const { line, body } = withLimits(publicKey, limits)
  return `line=${posixWord(line)}
body='${body}'
${SH_HEAD}[ -d "$d" ] || mkdir "$d" || say 'fail ~/.ssh could not be made'
listed && say have
new=; [ -e "$f" ] || new=1
nl=; [ -s "$f" ] && [ -n "$(tail -c 1 "$f")" ] && nl='
'
printf '%s%s\\n' "$nl" "$line" >>"$f" || say 'fail ~/.ssh/authorized_keys could not be written'
listed || say 'fail the key did not stay in ~/.ssh/authorized_keys'
[ -n "$new" ] && command -v restorecon >/dev/null 2>&1 && restorecon "$d" "$f" >/dev/null 2>&1
say added
`
}

/** Writes the list anew by `next`; `line` empty: the key's line goes. */
const anew = (body: string, line: string, next: string, done: string): string => `body='${body}'
line=${line ? posixWord(line) : ''}
${SH_HEAD}${SWAP}[ -e "$f" ] || say none
grep -qF -e "$body" "$f" || say none
next() { ${next}; }
swap "$f"
case $? in
  1) say 'fail the list could not be written anew' ;;
  2) say 'fail ~/.ssh/authorized_keys is a link that could not be followed' ;;
  3) say 'fail the list of keys kept changing' ;;
esac
grep -qF -e "$body" "$f" ${line ? '||' : '&&'} say 'fail the key could not be ${line ? 'put back' : 'taken out'}'
say ${done}
`
export const dropScript = (publicKey: string): string => anew(partsOf(publicKey).body, '', 'sed "\\\\|$body|d"', 'dropped')
/** Gives a key that is there other limits, or none. The list never stands without it. */
export const limitScript = (publicKey: string, limits?: string): string => {
  const { line, body } = withLimits(publicKey, limits)
  return anew(body, line, `grep -vF -e "$body"; printf '%s\\n' "$line"`, 'limited')
}

/**
 * Windows keeps the keys of every administrator in one file of its own (sshd_config's `Match Group administrators`),
 * which sshd reads only while no other user may write it. .NET reads and writes the bytes, so no encoding changes.
 */
const PS_HEAD = `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
function Say($m) { [Console]::Out.Write("docket:$m\`n"); exit 0 }
$raw = [Text.Encoding]::GetEncoding(28591)
$who = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
$shared = $who.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$conf = Join-Path $env:ProgramData 'ssh\\sshd_config'
if ($shared -and (Test-Path -LiteralPath $conf)) {
  try { $shared = [bool](Select-String -LiteralPath $conf -Pattern '^\\s*AuthorizedKeysFile\\s+.*administrators_authorized_keys' -Quiet) } catch { }
}
$file = if ($shared) { Join-Path $env:ProgramData 'ssh\\administrators_authorized_keys' } else { Join-Path $env:USERPROFILE '.ssh\\authorized_keys' }
$text = if (Test-Path -LiteralPath $file) { $raw.GetString([IO.File]::ReadAllBytes($file)) } else { $null }
function Listed($t) { @(($t -split "\`r?\`n") | Where-Object { $_ -notmatch '^\\s*#' -and $_.Contains($body) }).Count -gt 0 }
`
const guarded = (head: string, body: string): string => `${head}try {
${PS_HEAD}${body}} catch { [Console]::Out.Write("docket:fail " + ($_.Exception.Message -replace '\\s+', ' ') + "\`n"); exit 0 }
`

export const addScriptWindows = (publicKey: string, limits?: string): string => {
  const { line, body } = withLimits(publicKey, limits)
  return guarded(
    `$line = '${line.replace(/'/g, "''")}'; $body = '${body}'\n`,
    `if ($text -and (Listed $text)) { Say 'have' }
$dir = Split-Path -Parent $file
if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
if ($null -eq $text -and $shared) {
  [IO.File]::WriteAllBytes($file, [byte[]]@())
  & icacls.exe $file /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null
  if ($LASTEXITCODE -ne 0) { Remove-Item -LiteralPath $file; Say 'fail the administrators file could not be closed to other users' }
}
$nl = if ($text -and -not $text.EndsWith("\`n")) { "\`r\`n" } else { '' }
[IO.File]::AppendAllText($file, $nl + $line + "\`r\`n", $raw)
if (-not (Listed $raw.GetString([IO.File]::ReadAllBytes($file)))) { Say 'fail the key did not stay in the file' }
Say 'added'
`
  )
}
export const dropScriptWindows = (publicKey: string): string => {
  const { body } = partsOf(publicKey)
  return guarded(
    `$body = '${body}'\n`,
    `if (-not $text -or -not $text.Contains($body)) { Say 'none' }
$beside = "$file.docket-$PID"
$was = "$file.docket-was-$PID"
try {
  [IO.File]::WriteAllBytes($beside, $raw.GetBytes((@([regex]::Matches($text, "[^\\n]*\\n|[^\\n]+$") | ForEach-Object { $_.Value } | Where-Object { -not $_.Contains($body) }) -join '')))
  [IO.File]::Replace($beside, $file, $was)
  # what someone else wrote since it was read goes back in: the file that was there is the one to go by
  $then = $raw.GetString([IO.File]::ReadAllBytes($was))
  if ($then -cne $text) {
    $more = (@([regex]::Matches($then, "[^\\n]*\\n|[^\\n]+$") | ForEach-Object { $_.Value } | Where-Object { -not $_.Contains($body) }) -join '')
    [IO.File]::WriteAllBytes($beside, $raw.GetBytes($more))
    [IO.File]::Replace($beside, $file, [NullString]::Value)
  }
} finally { Remove-Item -LiteralPath $beside, $was -ErrorAction SilentlyContinue }
Say 'dropped'
`
  )
}
/** Reads the script itself from stdin: a command line of cmd.exe ends at 8,191 letters. */
const POWERSHELL = `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${Buffer.from('& ([scriptblock]::Create([Console]::In.ReadToEnd()))', 'utf16le').toString('base64')}`

const LIMIT_MS = 30_000

async function run(conn: ServerConnection, on: string, command: string, script: string): Promise<{ said: string | null; error: string }> {
  const channel = await conn.exec({ command, signal: AbortSignal.timeout(LIMIT_MS) })
  let late = false
  const timer = setTimeout(() => ((late = true), channel.close()), LIMIT_MS)
  let out = ''
  let err = ''
  // a server that answers without end is cut off, not kept
  channel.stdout.on('data', (d: Buffer) => (out = (out + d.toString('utf8')).slice(-4000)))
  channel.stderr.on('data', (d: Buffer) => (err = (err + d.toString('utf8')).slice(0, 4000)))
  channel.stdin.on('error', () => {})
  channel.stdin.end(script)
  await channel.ended.finally(() => clearTimeout(timer))
  if (late) throw new ServersError('timed-out', { on })
  // a login's own greeting may come first
  return { said: /(?:^|\n)docket:([^\r\n]+)\r?\n?\s*$/.exec(out)?.[1] ?? null, error: plainDetail(err) }
}

async function change<T extends string>(conn: ServerConnection, on: string, sh: string, ps: string, words: readonly T[]): Promise<T> {
  let { said, error } = await run(conn, on, 'sh -s', sh)
  if (ps && (said === null || said === 'windows')) {
    const first = error
    ;({ said, error } = await run(conn, on, POWERSHELL, ps))
    if (said === null) throw new ServersError('failed', { what: `Changing the list of keys on ${on}`, detail: first || error || 'its shell runs no script' })
  }
  said ??= `fail ${error || 'its shell runs no script'}`
  if ((words as readonly string[]).includes(said)) return said as T
  throw new ServersError('failed', { what: `Changing the list of keys on ${on}`, detail: said.replace(/^fail /, '') })
}

/** `have`: the key was in the list already, so nothing was written. */
export const addKey = (conn: ServerConnection, on: string, publicKey: string, limits?: string): Promise<'added' | 'have'> => change(conn, on, addScript(publicKey, limits), addScriptWindows(publicKey, limits), ['added', 'have'])
/** `none`: it was not in the list. */
export const dropKey = (conn: ServerConnection, on: string, publicKey: string): Promise<'dropped' | 'none'> => change(conn, on, dropScript(publicKey), dropScriptWindows(publicKey), ['dropped', 'none'])
/** On a server with a shell of ours alone. */
export const limitKey = (conn: ServerConnection, on: string, publicKey: string, limits?: string): Promise<'limited' | 'none'> => change(conn, on, limitScript(publicKey, limits), '', ['limited', 'none'])
