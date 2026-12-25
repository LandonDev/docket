import { plainDetail, ServersError } from '@shared/servers/words'
import { shLine } from '../files/far'
import type { ServerConnection } from '../parts'

const LIMIT_MS = 30_000
const SAID_MOST = 16_000

/** One script for a server's own `sh`, `args` its `$1`…; answers what it printed. Bounded in time and in words: the server is not trusted to end. */
export async function sayOn(conn: ServerConnection, on: string, script: string, o: { args?: readonly string[]; input?: string; signal?: AbortSignal; ms?: number; lend?: Parameters<ServerConnection['exec']>[0]['lend'] } = {}): Promise<string> {
  const ms = o.ms ?? LIMIT_MS
  const channel = await conn.exec({ command: shLine(script, o.args), signal: o.signal, lend: o.lend })
  let late = false
  const timer = setTimeout(() => ((late = true), channel.close()), ms)
  let out = ''
  channel.stdout.on('data', (d: Buffer) => (out = (out + d.toString('utf8')).slice(-SAID_MOST)))
  channel.stderr.on('data', () => {})
  channel.stdin.on('error', () => {})
  channel.stdin.end(o.input ?? '')
  await channel.ended.finally(() => clearTimeout(timer))
  o.signal?.throwIfAborted()
  if (late) throw new ServersError('timed-out', { on })
  return out
}

/** The last `docket:…` line of a script's words: a login's own greeting may come first. */
export const answerIn = (out: string): string | null => /(?:^|\n)docket:([^\r\n]*)\r?\n?\s*$/.exec(out)?.[1] ?? null
export const failedOn = (on: string, what: string, said: string | null): ServersError => new ServersError('failed', { what: `${what} on ${on}`, detail: plainDetail(said?.replace(/^fail /, '') ?? '') || 'its shell runs no script' })
