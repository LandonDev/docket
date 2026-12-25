import type { ServerActor } from '@shared/contract-servers'
import { asServersError, ServersError } from '@shared/servers/words'
import { insideOf } from '../engine/inside'
import { posixWord } from '../engine/quote'
import type { ServiceCtx, StraightWay } from '../parts'
import { whyNot } from './farEnd'
import { LEND_BOTH, serverOf, type lendTo } from './lend'
import { answerIn, failedOn, sayOn } from './script'

/** Whether one server reaches another is asked again after this long. */
const KNOWN_MS = 10 * 60_000

/**
 * The way for one copy straight from one server to another (docs/agents/servers.md "11. Links between servers"): the
 * first signs in to the second with a key lent for that copy. What the first knows of the second is written beside, in
 * a folder that goes at the end, and ssh there takes no other identity: a machine that let anyone in and showed one of
 * its own would be handed the files.
 */
export class Straight {
  /** by the two servers as they stand: a row that moved is asked anew */
  private readonly known = new Map<string, { until: number; why: string | null }>()

  constructor(
    private readonly svc: ServiceCtx,
    private readonly lend: typeof lendTo
  ) {}

  async way(fromId: string, toId: string, by: ServerActor): Promise<StraightWay | { why: string }> {
    const { svc } = this
    const [from, to] = [serverOf(svc, fromId), serverOf(svc, toId)]
    const key = [from, to].flatMap((s) => [s.id, s.host, s.port, s.user, s.via]).join(' ')
    const had = this.known.get(key)
    if (had && had.until > svc.now() && had.why) return { why: had.why }
    const say = (why: string | null): void => void this.known.set(key, { until: svc.now() + KNOWN_MS, why })
    let loan: Awaited<ReturnType<typeof lendTo>> | null = null
    let folder = ''
    const conn = await svc.connect(fromId)
    const done = (): void => {
      loan?.done()
      if (folder) void sayOn(conn, from.name, 'rm -rf -- "$1"', { args: [folder] }).catch(() => {})
    }
    try {
      loan = await this.lend(svc, fromId, [toId], by)
      const keys = [...insideOf(svc).connections.hostKeys(toId).values()].map((k) => `docket ${k.subarray(4, 4 + k.readUInt32BE(0)).toString('latin1')} ${k.toString('base64')}`)
      const said = answerIn(await sayOn(conn, from.name, `umask 077; t=$(mktemp -d /tmp/docket.XXXXXX) && printf '%s\\n' "$1" >"$t/known" && printf 'docket:%s\\n' "$t"`, { args: [keys.join('\n')] }))
      if (!said || !/^\/tmp\/docket\.\w+$/.test(said)) throw failedOn(from.name, 'Writing in /tmp', said)
      folder = said
      const options = ['BatchMode=yes', 'IdentityFile=none', 'StrictHostKeyChecking=yes', 'HostKeyAlias=docket', `UserKnownHostsFile=${folder}/known`, 'GlobalKnownHostsFile=/dev/null', 'CheckHostIP=no', 'PreferredAuthentications=publickey', 'ConnectTimeout=8', 'ServerAliveInterval=15', 'ServerAliveCountMax=4', 'LogLevel=ERROR']
      const ssh = (command: string): string => ['ssh', '-F', '/dev/null', '-a', '-x', '-T', ...options.flatMap((o) => ['-o', o]), '-p', String(to.port), '-l', posixWord(to.user), '--', posixWord(to.host), posixWord(command)].join(' ')
      if (!had || had.until <= svc.now()) {
        const out = await sayOn(conn, from.name, 'out=$(eval "$1" </dev/null 2>&1) && printf "docket:in\\n" || printf "docket:no %s\\n" "$(printf %s "$out" | tail -n 1 | tr -d "\\r")"', { args: [ssh('true')], lend: loan.agent })
        const answer = answerIn(out)
        if (answer !== 'in') throw new ServersError('failed', {}, whyNot(answer?.replace(/^no /, '') ?? '', from.name, to.name, to))
        say(null)
      }
      return { ssh, lend: loan.agent, done }
    } catch (err) {
      done()
      // what he may choose when he lends a key is nothing a copy asks
      const why = asServersError(err).words.replace(LEND_BOTH, '').slice(0, 500)
      say(why)
      return { why }
    }
  }
}
