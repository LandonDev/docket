import { isIP } from 'node:net'
import { ServersError } from '@shared/servers/words'
import { addKey, dropKey, limitKey, partsOf, quotedLimit } from '../keys/authorizedKeys'
import { SWAP } from '../keys/swap'
import type { ServerConnection } from '../parts'
import { answerIn, failedOn, sayOn } from './script'

/**
 * What a lasting link is on its two servers (docs/agents/servers.md "11. Links between servers"). On the first: a key
 * made there, the host keys of the second, and one block of `~/.ssh/config`, so `ssh <alias>` is all it takes. On the
 * second: one line of its list of keys.
 *
 * The block stands at the top, since ssh takes the first word it finds for each setting; `Host *` closes it, so that
 * what stood there before still holds for every host.
 */
export interface FarLink {
  alias: string
  host: string
  port: number
  user: string
}

const HEAD = `say() { printf 'docket:%s\\n' "$1"; exit 0; }
[ -n "$HOME" ] && [ -d "$HOME" ] || say 'fail this login has no home folder'
umask 077
d=$HOME/.ssh; k=$d/docket-$1; f=$d/config
top="# docket $1: made and removed by Docket"; end="# docket $1: end"
`
const MAKE = `${HEAD}for c in ssh ssh-keygen; do command -v $c >/dev/null 2>&1 || say "fail it has no $c"; done
[ -d "$d" ] || mkdir "$d" || say 'fail ~/.ssh could not be made'
[ -e "$k" ] && say taken
[ -e "$f" ] && awk -v a="$1" 'tolower($1) == "host" { for (i = 2; i <= NF; i++) if ($i == a) t = 1 } END { exit !t }' "$f" && say taken
ssh-keygen -q -t ed25519 -N '' -C "$2" -f "$k" </dev/null >/dev/null 2>&1 || say 'fail its ssh-keygen made no key'
say "key $(cat "$k.pub")"
`
/** `$2` host, `$3` port, `$4` user, `$5` its host keys, a line each. */
const CONFIGURE = `${HEAD}${SWAP}printf '%s\\n' "$5" >"$k.known" || say 'fail ~/.ssh could not be written'
q=$(printf '%s' "$k" | sed 's/%/%%/g')
block() {
  printf '%s\\n' "$top" "Host $1" "  HostName $2" "  Port $3" "  User $4" "  IdentityFile \\"$q\\"" '  IdentitiesOnly yes' \\
    "  UserKnownHostsFile \\"$q.known\\"" '  GlobalKnownHostsFile /dev/null' '  StrictHostKeyChecking yes' "  HostKeyAlias docket-$1" '  CheckHostIP no' 'Host *' "$end"
}
[ -e "$f" ] || : >"$f" || say 'fail ~/.ssh/config could not be made'
a1=$1 a2=$2 a3=$3 a4=$4
next() { block "$a1" "$a2" "$a3" "$a4"; cat; }
swap "$f" || say 'fail ~/.ssh/config could not be written'
say ready
`
const KNOWN = `${HEAD}[ -e "$k" ] || say gone
printf '%s\\n' "$2" >"$k.known.new" && mv -f "$k.known.new" "$k.known" || say 'fail ~/.ssh could not be written'
say ready
`
const DROP = `${HEAD}${SWAP}rm -f "$k" "$k.pub" "$k.known" "$k.known.new" || say 'fail its key could not be removed'
if [ -e "$f" ] && grep -qxF -e "$top" "$f" && grep -qxF -e "$end" "$f"; then
  next() { awk -v t="$top" -v e="$end" '$0 == t { skip = 1 } !skip { print } $0 == e { skip = 0 }'; }
  swap "$f" || say 'fail ~/.ssh/config could not be written'
  [ -s "$f" ] || [ -L "$f" ] || rm -f "$f"
fi
[ -e "$k" ] && say 'fail its key could not be removed'
say gone
`
/** ssh finds its settings in the home the system names; a login whose `$HOME` is another place is told where they are. */
const SSH = `set -- "$1"; c=$d/config; h=$(eval "printf %s ~$(id -un)" 2>/dev/null)
over() { if [ "$h" = "$HOME" ]; then ssh "$@"; else ssh -F "$c" "$@"; fi; }
quiet="-o BatchMode=yes -o ConnectTimeout=10 -o ConnectionAttempts=1 -o LogLevel=ERROR"
`
/** Signs in and runs nothing, so it holds for a key that may run one command alone. */
const TRY = `${HEAD}[ -e "$k" ] && [ -e "$f" ] && grep -qxF -e "$top" "$f" || say missing
${SSH}t=$(mktemp -d /tmp/docket.XXXXXX) || say 'fail it has no room in /tmp'
trap 'rm -rf "$t"' EXIT
if over $quiet -M -S "$t/s" -f -N "$1" </dev/null >"$t/said" 2>&1; then
  over -S "$t/s" -O exit "$1" >/dev/null 2>&1
  say in
fi
say "no $(tail -n 1 "$t/said" | tr -d '\\r')"
`
/** Signs in with a line of the second server's that says where it comes from, and does nothing else. */
const ASK_FROM = `${HEAD}${SSH}out=$(over $quiet "$1" true </dev/null 2>&1) || say "no $(printf %s "$out" | tail -n 1)"
say "from $(printf '%s\\n' "$out" | sed -n 's/^docket-from \\([^ ]*\\) .*/\\1/p' | tail -n 1)"
`

const SHUT = 'no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty'
const SAYS_FROM = `${quotedLimit('command', 'echo "docket-from $SSH_CONNECTION"')},${SHUT}`
export const limitsOf = (o: { onlyFrom: string | null; command: string | null }): string | undefined =>
  [o.onlyFrom && quotedLimit('from', o.onlyFrom), o.command && `${quotedLimit('command', o.command)},${SHUT}`].filter(Boolean).join(',') || undefined

/** The first server's end. */
export class NearEnd {
  constructor(
    private readonly conn: ServerConnection,
    private readonly on: string,
    private readonly alias: string,
    private readonly signal?: AbortSignal
  ) {}
  private async say(what: string, script: string, args: readonly string[] = [], wanted: RegExp = /^$/): Promise<string> {
    const said = answerIn(await sayOn(this.conn, this.on, script, { args: [this.alias, ...args], signal: this.signal, ms: 45_000 }))
    if (said === null || !wanted.test(said)) throw failedOn(this.on, what, said)
    return said
  }
  /** Makes the key, and answers its public line. */
  async make(comment: string): Promise<string> {
    const said = await this.say('Making a key', MAKE, [comment], /^(taken|key ssh-ed25519 )/)
    if (said === 'taken') throw new ServersError('exists', {}, `${this.on} has a host or a key called ${this.alias} already. Choose another name.`)
    return partsOf(said.slice(4).trim()).line
  }
  async configure(to: FarLink, known: readonly string[]): Promise<void> {
    await this.say('Writing the SSH settings', CONFIGURE, [to.host, String(to.port), to.user, this.lines(known)], /^ready$/)
  }
  /** What the first knows of the second, brought up to date. */
  async know(known: readonly string[]): Promise<void> {
    await this.say('Writing the SSH settings', KNOWN, [this.lines(known)], /^(ready|gone)$/)
  }
  private lines = (known: readonly string[]): string => known.map((k) => `docket-${this.alias} ${k}`).join('\n')
  /** Null when it signs in; else what ssh said. */
  async attempt(): Promise<string | null> {
    const said = await this.say('Trying the link', TRY, [], /^(in$|missing$|no )/)
    return said === 'in' ? null : said === 'missing' ? 'its key or its SSH settings are gone' : said.slice(3)
  }
  /** The address the second sees it come from, or what ssh said. */
  async from(): Promise<{ address: string } | { said: string }> {
    const said = await this.say('Trying the link', ASK_FROM, [], /^(from|no) /)
    const address = said.slice(5).trim()
    return said.startsWith('from ') && isIP(address) ? { address } : { said: said.startsWith('no ') ? said.slice(3) : 'it did not say where it signs in from' }
  }
  async drop(): Promise<void> {
    await this.say('Removing the key', DROP, [], /^gone$/)
  }
}

export const letIn = (conn: ServerConnection, on: string, publicKey: string, limits?: string): Promise<unknown> => addKey(conn, on, publicKey, limits)
export const letInToAsk = (conn: ServerConnection, on: string, publicKey: string): Promise<unknown> => addKey(conn, on, publicKey, SAYS_FROM)
export const limitTo = async (conn: ServerConnection, on: string, publicKey: string, limits?: string): Promise<void> => {
  if ((await limitKey(conn, on, publicKey, limits)) === 'none') throw failedOn(on, 'Changing the list of keys', 'the line went meanwhile')
}
export const letOut = (conn: ServerConnection, on: string, publicKey: string): Promise<unknown> => dropKey(conn, on, publicKey)

/** What ssh said on the first server, as he would say it. */
export function whyNot(said: string, from: string, to: string, at: { host: string; port: number }): string {
  const where = `${at.host}${at.port === 22 ? '' : `:${at.port}`}`
  if (/host key verification failed|REMOTE HOST IDENTIFICATION|no .*host key is known/i.test(said)) return `What answers ${from} at ${where} is not ${to}: it shows another identity.`
  if (/permission denied|too many authentication/i.test(said)) return `${to} does not take the key of ${from}.`
  if (/could not resolve/i.test(said)) return `${from} finds no server called ${at.host}.`
  if (/refused|timed out|no route|unreachable|connection (closed|reset)/i.test(said)) return `${from} does not reach ${to} at ${where}.`
  return `${from} could not sign in to ${to}: ${said.trim().replace(/\.$/, '') || 'it did not say why'}.`
}
